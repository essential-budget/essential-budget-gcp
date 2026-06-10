import { BaseRepository, RepositoryOptions } from './base.repository';
import type { BlockedUser, BlockReason } from '@my-eb-app/shared/schemas';

/**
 * Database row type for blocked users
 */
interface BlockedUserRow {
  id: string;
  user_id: string;
  blocked_user_id: string;
  blocked_username: string | null;
  blocked_email: string;
  reason: BlockReason | null;
  created_at: Date;
}

/**
 * BlockedUserRepository - Handles user blocking operations
 *
 * Blocked users cannot send budget invites to the user who blocked them.
 */
export class BlockedUserRepository extends BaseRepository<BlockedUser> {
  /**
   * Transform database row to API format
   */
  private toApiFormat(row: BlockedUserRow): BlockedUser {
    return {
      id: row.id,
      blockedUserId: row.blocked_user_id,
      blockedUsername: row.blocked_username,
      blockedEmail: row.blocked_email,
      reason: row.reason,
      createdAt: row.created_at.toISOString(),
    };
  }

  /**
   * Get all users blocked by this user
   */
  async findByUserId(userId: string): Promise<BlockedUser[]> {
    // row-security-ignore: Query filtered by authenticated user_id
    const rows = await this.sqlClient<BlockedUserRow[]>`
      SELECT
        bu.id,
        bu.user_id,
        bu.blocked_user_id,
        u.username as blocked_username,
        u.email as blocked_email,
        bu.reason,
        bu.created_at
      FROM blocked_users bu
      JOIN users u ON u.id = bu.blocked_user_id
      WHERE bu.user_id = ${userId}
      ORDER BY bu.created_at DESC
    `;

    return rows.map((row) => this.toApiFormat(row));
  }

  /**
   * Check if a user is blocked by another user
   *
   * @param userId - The user who might be blocked
   * @param potentialBlockerId - The user who might have blocked them
   * @returns true if potentialBlockerId has blocked userId
   */
  async isBlocked(
    userId: string,
    potentialBlockerId: string,
  ): Promise<boolean> {
    // row-security-ignore: Internal check for blocking status
    const [result] = await this.sqlClient<[{ is_blocked: boolean }]>`
      SELECT fn_is_user_blocked(${userId}::uuid, ${potentialBlockerId}::uuid) as is_blocked
    `;

    return result?.is_blocked ?? false;
  }

  /**
   * Block a user
   *
   * @param userId - The user doing the blocking
   * @param blockedUserId - The user being blocked
   * @param reason - Optional reason for the block
   */
  async block(
    userId: string,
    blockedUserId: string,
    reason?: BlockReason,
  ): Promise<BlockedUser> {
    // Idempotent: re-blocking an already-blocked user is a no-op that returns
    // the existing block record. ON CONFLICT preserves the original reason
    // and created_at; the user wanted them blocked, they remain blocked.
    // This matters for the Decline & block flow where a recipient could
    // re-block on a re-invite from the same inviter.
    // row-security-ignore: Insert with explicit user_id from authenticated context
    const [row] = await this.sqlClient<[BlockedUserRow]>`
      WITH upserted AS (
        INSERT INTO blocked_users (user_id, blocked_user_id, reason)
        VALUES (${userId}, ${blockedUserId}, ${reason ?? null})
        ON CONFLICT (user_id, blocked_user_id) DO UPDATE
          SET reason = blocked_users.reason
        RETURNING id, user_id, blocked_user_id, reason, created_at
      )
      SELECT
        u_ins.id,
        u_ins.user_id,
        u_ins.blocked_user_id,
        u.username as blocked_username,
        u.email as blocked_email,
        u_ins.reason,
        u_ins.created_at
      FROM upserted u_ins
      JOIN users u ON u.id = u_ins.blocked_user_id
    `;

    const blockedUser = this.toApiFormat(row);

    // Emit event
    this.emit('user:blocked', { userId, blockedUserId, reason });

    return blockedUser;
  }

  /**
   * Unblock a user
   *
   * @param userId - The user doing the unblocking
   * @param blockedUserId - The user being unblocked
   * @returns true if a block was removed, false if no block existed
   */
  async unblock(userId: string, blockedUserId: string): Promise<boolean> {
    // row-security-ignore: Delete filtered by authenticated user_id
    const result = await this.sqlClient`
      DELETE FROM blocked_users
      WHERE user_id = ${userId} AND blocked_user_id = ${blockedUserId}
    `;

    if (result.count > 0) {
      this.emit('user:unblocked', { userId, blockedUserId });
    }

    return result.count > 0;
  }

  /**
   * Check if a block exists
   */
  async blockExists(userId: string, blockedUserId: string): Promise<boolean> {
    // row-security-ignore: Query filtered by authenticated user_id
    const [result] = await this.sqlClient<[{ exists: boolean }]>`
      SELECT EXISTS(
        SELECT 1 FROM blocked_users
        WHERE user_id = ${userId} AND blocked_user_id = ${blockedUserId}
      ) as exists
    `;

    return result?.exists ?? false;
  }
}

/**
 * Factory function to create a new BlockedUserRepository instance
 */
export function createBlockedUserRepository(
  options?: RepositoryOptions,
): BlockedUserRepository {
  return new BlockedUserRepository(options);
}
