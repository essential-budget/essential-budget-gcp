import { z } from 'zod';

/**
 * Receipt sharing settings - receipt Plan 2, Phase A (decisions 7 + 8 + 10).
 *
 * A SINGLE account-level "share my receipts" control (not per-receipt): OFF by
 * default, RETROACTIVE when enabled (it sweeps in all existing receipts plus
 * future scans). This is the opt-in that will feed Plan 2.5's community price
 * pool; the pool itself is deferred, but the consent toggle and the consent
 * record ship now so the decision is captured the moment a user makes it.
 *
 * To stop the toggle from being silently off and forgotten, the user is
 * PROMPTED to make an ACTIVE choice on their first receipt scan (Share / Not
 * now, neither pre-selected). `decided` is false until they make that choice;
 * the mobile app shows the one-time prompt while it is false.
 */

/**
 * Consent terms version stamped on the row when a user makes a sharing
 * decision. Bump when the sharing consent copy materially changes so a future
 * migration / prompt can re-confirm users whose stored version is older.
 */
export const RECEIPT_SHARE_CONSENT_VERSION = 1;

/**
 * The user's self-specified area for community price comparison (Plan 2.5). The
 * user picks the granularity they are comfortable with: a ZIP, a city, or a
 * state (any subset of fields). The comparison resolves at the finest level the
 * data supports and falls back upward. All fields optional; an entirely-empty
 * area means "not set yet" (the app prompts the user to set it).
 */
export const ReceiptShareAreaSchema = z.object({
  country: z.string().length(2).nullable(),
  state: z.string().max(64).nullable(),
  city: z.string().max(120).nullable(),
  postal: z.string().max(12).nullable(),
});
export type ReceiptShareArea = z.infer<typeof ReceiptShareAreaSchema>;

export const EMPTY_RECEIPT_SHARE_AREA: ReceiptShareArea = {
  country: null,
  state: null,
  city: null,
  postal: null,
};

/** True when the user has specified at least one area field (country included,
 * so a country-only area is not treated as "no area" by the community gate). */
export function hasReceiptShareArea(area: ReceiptShareArea): boolean {
  return !!(area.country || area.state || area.city || area.postal);
}

export const ReceiptShareSettingsSchema = z.object({
  /** Whether the user's receipts currently feed the shared pool. */
  enabled: z.boolean(),
  /**
   * Whether the user has made an explicit first-scan choice yet. False until
   * they pick Share or Not now; drives the one-time consent prompt.
   */
  decided: z.boolean(),
  /**
   * ISO timestamp the toggle last transitioned ON (the Plan 2.5 back-catalog
   * snapshot point), or null if never enabled.
   */
  enabledAt: z.string().nullable(),
  /** Consent terms version under which the current state was set. */
  consentVersion: z.number().int(),
  /** The user's self-specified area for community comparison (see above). */
  area: ReceiptShareAreaSchema,
});
export type ReceiptShareSettings = z.infer<typeof ReceiptShareSettingsSchema>;

/**
 * Update payload: the user sets the toggle. ANY call is an explicit user
 * action, so it records the first-scan decision (stamps `decided`) - sending
 * `{ enabled: false }` is exactly how "Not now" is recorded without sharing.
 */
export const UpdateReceiptShareSettingsSchema = z
  .object({
    enabled: z.boolean().optional(),
    /** Replace the saved area. Omitted fields are cleared (full replacement). */
    area: ReceiptShareAreaSchema.optional(),
  })
  .refine((v) => v.enabled !== undefined || v.area !== undefined, {
    message: 'Provide enabled and/or area',
  });
export type UpdateReceiptShareSettings = z.infer<
  typeof UpdateReceiptShareSettingsSchema
>;

/** What a user with no saved row gets: not sharing, not yet prompted, no area. */
export const DEFAULT_RECEIPT_SHARE_SETTINGS: ReceiptShareSettings = {
  enabled: false,
  decided: false,
  enabledAt: null,
  consentVersion: RECEIPT_SHARE_CONSENT_VERSION,
  area: { ...EMPTY_RECEIPT_SHARE_AREA },
};
