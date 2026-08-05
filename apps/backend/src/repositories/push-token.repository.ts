import { BaseRepository, RepositoryOptions } from './base.repository';
import type { PushPlatform } from '@my-eb-app/shared/schemas';

/**
 * One row per device/browser FCM registration (table: fcm_tokens,
 * migration 067). Multi-device per user; the future native Android app
 * registers into the same table with platform = 'android'.
 *
 * The row also carries the DEVICE's push switch (`push_enabled`, migration
 * 117). It lives here rather than on notification_prefs because the settings
 * toggle is labelled "Enable on this device": an account-level flag meant
 * turning push off on one phone stopped it everywhere (defect D-017).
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
    // NOTE: push_enabled is deliberately ABSENT from the DO UPDATE SET list.
    // The client re-posts its token on every app start while OS permission is
    // granted (FCM rotates tokens), so resetting the flag here would silently
    // turn push back on for a device the user switched off (D-017). New rows
    // get the column default, true: registering a token IS enabling push on
    // that device.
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

  /**
   * Turn push on or off for ONE device. Returns false when the token is not
   * this user's (or does not exist), so a caller cannot flip a device it does
   * not own. The row is kept either way: deleting it would let the app-start
   * re-registration bring the device straight back.
   */
  async setEnabled(
    pgUserId: string,
    token: string,
    enabled: boolean,
  ): Promise<boolean> {
    // row-security-ignore: Update filtered by authenticated user_id
    const result = await this.sqlClient`
      UPDATE fcm_tokens
      SET push_enabled = ${enabled}
      WHERE user_id = ${pgUserId} AND token = ${token}
    `;
    return result.count > 0;
  }

  /**
   * Whether push is on for ONE device, or null when the token is not
   * registered to this user. The settings toggle reads this so it shows the
   * state of the device the user is actually holding.
   */
  async isEnabled(pgUserId: string, token: string): Promise<boolean | null> {
    // row-security-ignore: Query filtered by user_id from authorized context
    const [row] = await this.sqlClient<[{ push_enabled: boolean } | undefined]>`
      SELECT push_enabled
      FROM fcm_tokens
      WHERE user_id = ${pgUserId} AND token = ${token}
    `;
    return row ? row.push_enabled : null;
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

  /**
   * Registered tokens for a user that push is ENABLED on (dispatch fan-out).
   *
   * The `push_enabled` filter is the whole point of D-017: a device the user
   * switched off keeps its row, so the token survives the app-start
   * re-registration, but it must never receive a send.
   */
  async findByUserId(pgUserId: string): Promise<PushToken[]> {
    // row-security-ignore: Query filtered by user_id from authorized context
    const rows = await this.sqlClient<FcmTokenRow[]>`
      SELECT token, platform
      FROM fcm_tokens
      WHERE user_id = ${pgUserId} AND push_enabled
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
