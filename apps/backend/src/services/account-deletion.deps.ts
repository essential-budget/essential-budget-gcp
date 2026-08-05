/**
 * Production wiring for `runAccountDeletion`. The service itself stays pure
 * DI; this module is the only place the real repositories and providers are
 * bound, so any future entry point gets the guarded flow by construction
 * (the inactive-accounts cron used it until the owner removed automated
 * account deletion entirely on 2026-07-29, D-020).
 */

import type { RepositoryOptions } from '../repositories/base.repository';
import { createSubscriptionRepository } from '../repositories/subscription.repository';
import { createUserRepository } from '../repositories/user.repository';
import { cancelPaddleSubscription } from '../lib/services/paddle-client';
import { removePlaidConnectionsForUser } from './plaid-teardown.service';
import { AuditLogger } from './audit-logger';
import type { AccountDeletionDeps } from './account-deletion.service';

export interface AccountDeletionContext {
  /** Passed to the repositories (correlation id, firebaseUid for SSE). */
  repositoryOptions: RepositoryOptions;
  /** Request context recorded on the audit entry, when one exists. */
  auditContext?: {
    ipAddress?: string;
    userAgent?: string;
    correlationId?: string;
  };
  /**
   * Audit metadata for the `account_deleted` entry. Include `reason`
   * (e.g. 'self_deletion') and the identity fields worth keeping (email,
   * signup date).
   */
  auditMetadata: Record<string, unknown>;
  log?: (message: string, context?: Record<string, unknown>) => void;
}

export function createAccountDeletionDeps(
  ctx: AccountDeletionContext,
): AccountDeletionDeps {
  const subscriptionRepo = createSubscriptionRepository(ctx.repositoryOptions);
  const userRepository = createUserRepository(ctx.repositoryOptions);

  return {
    findSubscription: (pgUserId) => subscriptionRepo.findByUserId(pgUserId),
    cancelPaddle: (subscriptionId) => cancelPaddleSubscription(subscriptionId),
    removePlaidConnections: (pgUserId) =>
      removePlaidConnectionsForUser(pgUserId, { keepOnRemoteFailure: true }),
    retainConsentRecords: (pgUserId) =>
      userRepository.retainConsentRecords(pgUserId),
    deleteUserData: async (pgUserId) => {
      await userRepository.delete(pgUserId, ctx.auditContext);
      AuditLogger.logAccountDeleted({
        userId: pgUserId,
        ipAddress: ctx.auditContext?.ipAddress,
        userAgent: ctx.auditContext?.userAgent,
        correlationId: ctx.auditContext?.correlationId,
        metadata: ctx.auditMetadata,
      });
    },
    deleteFirebaseUser: async (firebaseUid) => {
      const { deleteUser } = await import('../lib/firebase-admin');
      await deleteUser(firebaseUid);
    },
    log: ctx.log ?? ((message, context) => console.error(message, context)),
  };
}
