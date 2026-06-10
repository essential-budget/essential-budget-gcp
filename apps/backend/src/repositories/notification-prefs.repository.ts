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
 * registered), digest lead 3 days, delivery hour 09:00 local.
 */

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  pushEnabled: false,
  types: {},
  billLeadDays: 3,
  deliveryHour: 9,
};

interface NotificationPrefsRow {
  push_enabled: boolean;
  types: NotificationPrefs['types'];
  bill_lead_days: number;
  delivery_hour: number;
}

export class NotificationPrefsRepository extends BaseRepository<NotificationPrefs> {
  private toApiFormat(row: NotificationPrefsRow): NotificationPrefs {
    return {
      pushEnabled: row.push_enabled,
      types: row.types ?? {},
      billLeadDays: row.bill_lead_days,
      deliveryHour: row.delivery_hour,
    };
  }

  /** Current prefs, or the defaults when the user has no row. */
  async get(pgUserId: string): Promise<NotificationPrefs> {
    // row-security-ignore: Query filtered by user_id from authorized context
    const [row] = await this.sqlClient<[NotificationPrefsRow | undefined]>`
      SELECT push_enabled, types, bill_lead_days, delivery_hour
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
    const billLeadDays = updates.billLeadDays ?? null;
    const deliveryHour = updates.deliveryHour ?? null;

    // row-security-ignore: Upsert with explicit user_id from authorized context
    const [row] = await this.sqlClient<[NotificationPrefsRow]>`
      INSERT INTO notification_prefs (user_id, push_enabled, types, bill_lead_days, delivery_hour)
      VALUES (
        ${pgUserId},
        COALESCE(${pushEnabled}, ${DEFAULT_NOTIFICATION_PREFS.pushEnabled}),
        COALESCE(${types}::jsonb, '{}'::jsonb),
        COALESCE(${billLeadDays}, ${DEFAULT_NOTIFICATION_PREFS.billLeadDays}),
        COALESCE(${deliveryHour}, ${DEFAULT_NOTIFICATION_PREFS.deliveryHour})
      )
      ON CONFLICT (user_id) DO UPDATE SET
        push_enabled = COALESCE(${pushEnabled}, notification_prefs.push_enabled),
        types = COALESCE(${types}::jsonb, notification_prefs.types),
        bill_lead_days = COALESCE(${billLeadDays}, notification_prefs.bill_lead_days),
        delivery_hour = COALESCE(${deliveryHour}, notification_prefs.delivery_hour),
        updated_at = now()
      RETURNING push_enabled, types, bill_lead_days, delivery_hour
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
