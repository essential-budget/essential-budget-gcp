import { z } from 'zod';
import { NotificationTypeSchema } from './notification.schema';

/**
 * Notification alert preferences and push token registration schemas.
 *
 * IMPORTANT SEMANTICS: preferences control ALERTS only (in-app toast on
 * arrival, OS push notification). They never hide rows from the
 * notifications page or the unread badge; page listing is unconditional.
 * Per-type defaults live in constants/notification-channels.ts; an absent
 * key in `types` means "use the type's default".
 */

/** Per-type alert channel toggles. Absent field = type default. */
export const NotificationChannelPrefSchema = z.object({
  /** Toast shown when the notification arrives while the app is open. */
  inApp: z.boolean().optional(),
  /** OS notification via the service worker (requires OS permission). */
  push: z.boolean().optional(),
});

/** Bill-due digest cadence: daily (next 2 days) or weekly (next 7 days). */
export const DigestFrequencySchema = z.enum(['daily', 'weekly']);

export const NotificationPrefsSchema = z.object({
  /** Master push switch; set true on first token registration. */
  pushEnabled: z.boolean(),
  /** Per-type channel toggles, keyed by notification type (sparse map). */
  types: z.partialRecord(NotificationTypeSchema, NotificationChannelPrefSchema),
  /** How often the bill-due digest is sent. */
  digestFrequency: DigestFrequencySchema,
  /** Weekday a weekly digest is sent (0=Sun..6=Sat); ignored when daily. */
  digestWeekday: z.number().int().min(0).max(6),
  /** Opt in to also surface unpaid bills up to 30 days overdue. */
  includePastDue: z.boolean(),
  /** Local hour (0-23) at which the digest is delivered. */
  deliveryHour: z.number().int().min(0).max(23),
});

/** PUT /api/notifications/prefs body: partial update. */
export const UpdateNotificationPrefsSchema = NotificationPrefsSchema.partial();

export const PushPlatformSchema = z.enum(['web', 'android', 'ios']);

/** POST /api/push/tokens body. */
export const RegisterPushTokenSchema = z.object({
  token: z.string().min(1).max(4096),
  platform: PushPlatformSchema,
});

/** DELETE /api/push/tokens body. */
export const DeletePushTokenSchema = z.object({
  token: z.string().min(1).max(4096),
});

/**
 * PUT /api/push/tokens/enabled body: turn push on or off for ONE device
 * (defect D-017). The settings toggle is labelled "Enable on this device", so
 * it writes the token's own switch rather than the account-level master flag,
 * which used to stop push on every device at once.
 */
export const SetPushTokenEnabledSchema = z.object({
  token: z.string().min(1).max(4096),
  enabled: z.boolean(),
});

export type NotificationChannelPref = z.infer<
  typeof NotificationChannelPrefSchema
>;
export type DigestFrequency = z.infer<typeof DigestFrequencySchema>;
export type NotificationPrefs = z.infer<typeof NotificationPrefsSchema>;
export type UpdateNotificationPrefs = z.infer<
  typeof UpdateNotificationPrefsSchema
>;
export type PushPlatform = z.infer<typeof PushPlatformSchema>;
export type RegisterPushToken = z.infer<typeof RegisterPushTokenSchema>;
export type DeletePushToken = z.infer<typeof DeletePushTokenSchema>;
export type SetPushTokenEnabled = z.infer<typeof SetPushTokenEnabledSchema>;
