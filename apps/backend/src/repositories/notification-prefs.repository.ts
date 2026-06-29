import { BaseRepository, RepositoryOptions } from './base.repository';
import type {
  NotificationPrefs,
  UpdateNotificationPrefs,
} from '@my-eb-app/shared/schemas';

/**
 * Per-user notification alert preferences (table: notification_prefs,
 * migration 067). Preferences control ALERTS only (in-app toast, OS push);
 * they never hide rows from the notifications page or the unread badge.
 *
 * A user without a row gets DEFAULT_NOTIFICATION_PREFS: alerts default ON
 * per the channel matrix (push only takes effect once a token is
 * registered), daily digest, past-due off, delivery hour 09:00 local.
 */

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  pushEnabled: false,
  types: {},
  digestFrequency: 'daily',
  digestWeekday: 1,
  includePastDue: false,
  deliveryHour: 9,
};

interface NotificationPrefsRow {
  push_enabled: boolean;
  types: NotificationPrefs['types'];
  digest_frequency: NotificationPrefs['digestFrequency'];
  digest_weekday: number;
  include_past_due: boolean;
  delivery_hour: number;
}

export class NotificationPrefsRepository extends BaseRepository<NotificationPrefs> {
  private toApiFormat(row: NotificationPrefsRow): NotificationPrefs {
    return {
      pushEnabled: row.push_enabled,
      types: row.types ?? {},
      digestFrequency: row.digest_frequency,
      digestWeekday: row.digest_weekday,
      includePastDue: row.include_past_due,
      deliveryHour: row.delivery_hour,
    };
  }

  /** Current prefs, or the defaults when the user has no row. */
  async get(pgUserId: string): Promise<NotificationPrefs> {
    // row-security-ignore: Query filtered by user_id from authorized context
    const [row] = await this.sqlClient<[NotificationPrefsRow | undefined]>`
      SELECT push_enabled, types, digest_frequency, digest_weekday, include_past_due, delivery_hour
      FROM notification_prefs
      WHERE user_id = ${pgUserId}
    `;
    return row ? this.toApiFormat(row) : { ...DEFAULT_NOTIFICATION_PREFS };
  }

  /**
   * Partial update; absent fields keep their current value (or the default
   * when the row is being created). `types` is replaced wholesale when
   * provided: the settings screen always sends the full map.
   */
  async update(
    pgUserId: string,
    updates: UpdateNotificationPrefs,
  ): Promise<NotificationPrefs> {
    const pushEnabled = updates.pushEnabled ?? null;
    const types =
      updates.types !== undefined
        ? this.sqlClient.json(updates.types as never)
        : null;
    const digestFrequency = updates.digestFrequency ?? null;
    const digestWeekday = updates.digestWeekday ?? null;
    const includePastDue = updates.includePastDue ?? null;
    const deliveryHour = updates.deliveryHour ?? null;

    // row-security-ignore: Upsert with explicit user_id from authorized context
    //
    // Every parameter is cast to its column type. Without the cast,
    // COALESCE(${param}, ${param}) has two bare parameters and no type
    // anchor, so Postgres resolves the result to `text` and then rejects
    // assigning it to the typed columns ("column is of type X but expression
    // is of type text", SQLSTATE 42804). The cast also makes a null param a
    // typed NULL so COALESCE falls through to the existing/default value.
    const [row] = await this.sqlClient<[NotificationPrefsRow]>`
      INSERT INTO notification_prefs (user_id, push_enabled, types, digest_frequency, digest_weekday, include_past_due, delivery_hour)
      VALUES (
        ${pgUserId},
        COALESCE(${pushEnabled}::boolean, ${DEFAULT_NOTIFICATION_PREFS.pushEnabled}),
        COALESCE(${types}::jsonb, '{}'::jsonb),
        COALESCE(${digestFrequency}::text, ${DEFAULT_NOTIFICATION_PREFS.digestFrequency}),
        COALESCE(${digestWeekday}::integer, ${DEFAULT_NOTIFICATION_PREFS.digestWeekday}),
        COALESCE(${includePastDue}::boolean, ${DEFAULT_NOTIFICATION_PREFS.includePastDue}),
        COALESCE(${deliveryHour}::integer, ${DEFAULT_NOTIFICATION_PREFS.deliveryHour})
      )
      ON CONFLICT (user_id) DO UPDATE SET
        push_enabled = COALESCE(${pushEnabled}::boolean, notification_prefs.push_enabled),
        types = COALESCE(${types}::jsonb, notification_prefs.types),
        digest_frequency = COALESCE(${digestFrequency}::text, notification_prefs.digest_frequency),
        digest_weekday = COALESCE(${digestWeekday}::integer, notification_prefs.digest_weekday),
        include_past_due = COALESCE(${includePastDue}::boolean, notification_prefs.include_past_due),
        delivery_hour = COALESCE(${deliveryHour}::integer, notification_prefs.delivery_hour),
        updated_at = now()
      RETURNING push_enabled, types, digest_frequency, digest_weekday, include_past_due, delivery_hour
    `;
    return this.toApiFormat(row);
  }

  /**
   * First token registration: create the prefs row with push enabled. If a
   * row already exists this is a no-op, so a routine token re-sync can
   * never flip the master switch back on after the user disabled it.
   */
  async enablePushOnFirstRegistration(pgUserId: string): Promise<void> {
    // row-security-ignore: Insert with explicit user_id from authorized context
    await this.sqlClient`
      INSERT INTO notification_prefs (user_id, push_enabled)
      VALUES (${pgUserId}, true)
      ON CONFLICT (user_id) DO NOTHING
    `;
  }
}

export function createNotificationPrefsRepository(
  options?: RepositoryOptions,
): NotificationPrefsRepository {
  return new NotificationPrefsRepository(options);
}
