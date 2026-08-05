import type { NotificationType } from '../schemas/budget-tracker/notification.schema';
import type {
  NotificationChannelPref,
  NotificationPrefs,
} from '../schemas/budget-tracker/notification-prefs.schema';

/**
 * The v1 alert channel matrix (docs/plans/push-notifications-plan.md
 * section 2). Single source of truth for per-type alert defaults, shared by
 * the mobile toast-on-arrival logic and the backend push dispatch service.
 *
 * Semantics:
 * - Page listing and unread badge are unconditional for every type;
 *   channels control alerts only.
 * - A type missing from this map supports NO alert channels in v1
 *   (badge-only, as today). Its prefs are ignored.
 * - `inApp` = toast on SSE arrival; `push` = OS notification (only sent
 *   once the user has granted permission and registered a token).
 */
export interface NotificationChannelDefaults {
  /** Whether the type can show an in-app toast, and its default. */
  inApp: boolean;
  /** Whether the type can send an OS push, and its default. */
  push: boolean;
}

export const NOTIFICATION_CHANNEL_DEFAULTS: Partial<
  Record<NotificationType, NotificationChannelDefaults>
> = {
  bill_due_digest: { inApp: true, push: true },
  plaid_reauth_required: { inApp: true, push: true },
  plaid_consent_expiring: { inApp: true, push: true },
  // Time-boxed and destructive: the user has a limited window to act.
  plaid_removal_scheduled: { inApp: true, push: true },
  budget_invite: { inApp: true, push: true },
  // Good news can wait: toast only, never push.
  plaid_connection_restored: { inApp: true, push: false },
  // Receipt insights (Plan 2 2.0c): opt-in retention pushes, capped to ~2/month
  // in the creator. Default on; a user can mute either channel in prefs.
  receipt_price_low: { inApp: true, push: true },
  receipt_recap_annual: { inApp: true, push: true },
  // Time-boxed and destructive: the account is removed after the notice
  // period unless the user signs in. Push is the only channel that can
  // reach someone who is not opening the app.
  account_removal_notice: { inApp: true, push: true },
};

/** Types that can ever send a push in v1 (derived from the matrix). */
export const PUSH_CAPABLE_TYPES: NotificationType[] = (
  Object.entries(NOTIFICATION_CHANNEL_DEFAULTS) as Array<
    [NotificationType, NotificationChannelDefaults]
  >
)
  .filter(([, defaults]) => defaults.push)
  .map(([type]) => type);

/**
 * Resolve the effective alert channels for a type given the user's stored
 * per-type prefs (may be undefined or sparse). A channel the matrix does not
 * support is always off, regardless of stored prefs.
 */
export function resolveChannelPref(
  type: NotificationType,
  typePrefs?:
    | Partial<Record<string, NotificationChannelPref>>
    | NotificationPrefs['types'],
): NotificationChannelDefaults {
  const defaults = NOTIFICATION_CHANNEL_DEFAULTS[type];
  if (!defaults) {
    return { inApp: false, push: false };
  }
  const stored = typePrefs?.[type];
  return {
    inApp: defaults.inApp && (stored?.inApp ?? true),
    push: defaults.push && (stored?.push ?? true),
  };
}
