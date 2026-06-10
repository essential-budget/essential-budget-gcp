import { BaseRepository, RepositoryOptions } from './base.repository';
import type { PushPlatform } from '@my-eb-app/shared/schemas';

/**
 * One row per device/browser FCM registration (table: fcm_tokens,
 * migration 067). Multi-device per user; the future native Android app
 * registers into the same table with platform = 'android'.
 *
 * All operations are user-scoped (pgUserId, never firebaseUid).
 */

export interface PushToken {
  token: string;
  platform: PushPlatform;
}

interface FcmTokenRow {
  token: string;
  platform: PushPlatform;
}

export class PushTokenRepository extends BaseRepository<PushToken> {
  /**
   * Register (or refresh) a device token. Tokens are globally unique; a
   * token re-registered by a different user (e.g. browser profile switched
   * accounts) is reassigned to the new user so pushes never go to a stale
   * account.
   */
  async upsert(
    pgUserId: string,
    token: string,
    platform: PushPlatform,
    userAgent?: string,
  ): Promise<void> {
    // row-security-ignore: Insert with explicit user_id from authorized context
    await this.sqlClient`
      INSERT INTO fcm_tokens (user_id, token, platform, user_agent, last_used_at)
      VALUES (${pgUserId}, ${token}, ${platform}, ${userAgent ?? null}, now())
      ON CONFLICT (token) DO UPDATE SET
        user_id = ${pgUserId},
        platform = ${platform},
        user_agent = ${userAgent ?? null},
        last_used_at = now()
    `;
  }

  /** Delete a token the user explicitly unsubscribed. */
  async deleteByToken(pgUserId: string, token: string): Promise<boolean> {
    // row-security-ignore: Delete filtered by authenticated user_id
    const result = await this.sqlClient`
      DELETE FROM fcm_tokens
      WHERE user_id = ${pgUserId} AND token = ${token}
    `;
    return result.count > 0;
  }

  /** All registered tokens for a user (dispatch fan-out). */
  async findByUserId(pgUserId: string): Promise<PushToken[]> {
    // row-security-ignore: Query filtered by user_id from authorized context
    const rows = await this.sqlClient<FcmTokenRow[]>`
      SELECT token, platform
      FROM fcm_tokens
      WHERE user_id = ${pgUserId}
      ORDER BY created_at
    `;
    return rows.map((row) => ({ token: row.token, platform: row.platform }));
  }

  /**
   * Prune tokens FCM reported as no longer valid
   * (registration-token-not-registered / invalid-registration-token).
   */
  async deleteTokens(pgUserId: string, tokens: string[]): Promise<number> {
    if (tokens.length === 0) return 0;
    // row-security-ignore: Delete filtered by user_id from authorized context
    const result = await this.sqlClient`
      DELETE FROM fcm_tokens
      WHERE user_id = ${pgUserId} AND token = ANY(${tokens})
    `;
    return result.count;
  }

  /** Record a successful send on these tokens. */
  async touchTokens(pgUserId: string, tokens: string[]): Promise<void> {
    if (tokens.length === 0) return;
    // row-security-ignore: Update filtered by user_id from authorized context
    await this.sqlClient`
      UPDATE fcm_tokens
      SET last_used_at = now()
      WHERE user_id = ${pgUserId} AND token = ANY(${tokens})
    `;
  }
}

export function createPushTokenRepository(
  options?: RepositoryOptions,
): PushTokenRepository {
  return new PushTokenRepository(options);
}
