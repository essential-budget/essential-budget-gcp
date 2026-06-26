/**
 * Receipt -> event itemized association schemas (receipt itemized-association
 * plan, slice 3a). The "proposed association" is the READ-side preview shown when
 * a user opens a scanned receipt: how its product lines would split across budget
 * Items + events, with every non-product charge (tax, tip, fees, rounding)
 * allocated proportionally as one labeled "Receipt taxes/fees" line per bucket.
 *
 * Scanning still posts NOTHING (plan D1); this is a preview the user confirms in a
 * separate step (slice 3b owns the confirm request + the commit). The preview is
 * honest while products are still being mapped: each unmapped real product line is
 * surfaced in `needsMapping`, its value is NOT yet attributed to any bucket, and
 * `attributed` (the running attributed total) reaches the receipt total only once
 * everything is mapped. `canConfirm` is false until every real product line is
 * mapped AND every bucket has a chosen event.
 *
 * Money convention: all amounts are integer cents (transactions.amount is
 * unsigned; sign is derived from category type elsewhere). Dates are 'YYYY-MM-DD'.
 */

import { z } from 'zod';

/** One product (or unmapped) line as the preview surfaces it. */
export const ProposedLineSchema = z.object({
  id: z.string(), // receipt_line_items.id (stable key for re-mapping)
  nm: z.string().optional(), // name_normalized, for display
  prod: z.string().optional(), // product_canonical (the mapping key)
  taxonomyVer: z.number().int(),
  tot: z.number().int(), // total_price, cents
});
export type ProposedLine = z.infer<typeof ProposedLineSchema>;

/** The event a bucket would post toward (the date-derived default, or a user pick). */
export const ProposedEventSchema = z.object({
  schId: z.string(),
  pos: z.number().int(),
  payOn: z.string(), // 'YYYY-MM-DD'
  dueOn: z.string(), // 'YYYY-MM-DD'
  label: z.string(), // event display name
  periodStart: z.string().optional(), // 'YYYY-MM-DD'
  periodEnd: z.string().optional(), // 'YYYY-MM-DD'
});
export type ProposedEvent = z.infer<typeof ProposedEventSchema>;

/** One proposal card: a mapped Item + its chosen event + its lines + fee share. */
export const ProposedBucketSchema = z.object({
  itemId: z.string(),
  itemNm: z.string(),
  /** Current track_actuals on the Item. When false, confirming turns it ON (Q-c). */
  trk: z.boolean(),
  /** The date-derived open event, or null when no event covers the receipt date. */
  event: ProposedEventSchema.nullable(),
  /**
   * The Item's open events the user can re-target this bucket to (D3 "Show more"
   * candidates), chronologically sorted. The picker shows the date-matched
   * `event` by default and reveals the rest on "Show more". These are exactly the
   * events the confirm commit will accept as a per-bucket override, so the picker
   * options never diverge from what the server validates.
   */
  events: z.array(ProposedEventSchema),
  lines: z.array(ProposedLineSchema),
  /** Sum of this bucket's product line totals, cents. */
  prodSub: z.number().int(),
  /** The single synthetic "Receipt taxes/fees" line for this bucket. */
  fee: z.object({ label: z.string(), amt: z.number().int() }),
  /** The would-be event transaction amount = prodSub + fee.amt, cents. */
  amt: z.number().int(),
});
export type ProposedBucket = z.infer<typeof ProposedBucketSchema>;

/** Receipt-level money the split reconciles to. */
export const ProposedTotalsSchema = z.object({
  sub: z.number().int().nullable(), // printed subtotal
  tax: z.number().int().nullable(),
  tip: z.number().int().nullable(),
  tot: z.number().int().nullable(), // printed grand total
  /** The non-product pool distributed across mapped buckets, cents. */
  pool: z.number().int(),
  /** Running attributed total = sum of bucket amounts (reaches tot when fully mapped). */
  attributed: z.number().int(),
  /** Product value not yet attributed because its lines are unmapped, cents. */
  unmappedSub: z.number().int(),
});
export type ProposedTotals = z.infer<typeof ProposedTotalsSchema>;

/** The full proposed-association preview for one receipt. */
export const ProposedAssociationSchema = z.object({
  receiptId: z.string(),
  buckets: z.array(ProposedBucketSchema),
  needsMapping: z.array(ProposedLineSchema),
  totals: ProposedTotalsSchema,
  /** True only when every real product line is mapped AND every bucket has an event. */
  canConfirm: z.boolean(),
  /**
   * True when this receipt ALREADY has posted event transactions (its split was
   * confirmed and not since reversed). The UI shows a settled "Added to budget"
   * state instead of re-inviting a confirm, while still letting the user re-confirm
   * (reverse + repost) after they change the split. Defaults to false so an older
   * payload (or the pure preview builder, which has no posting knowledge) reads as
   * not-yet-associated; the orchestrator sets the real value from the DB.
   */
  associated: z.boolean().default(false),
});
export type ProposedAssociation = z.infer<typeof ProposedAssociationSchema>;

// ---------------------------------------------------------------------------
// Confirm (commit) - slice 3b. Confirming the proposal posts one transaction per
// mapped Item toward its chosen event, turns tracking ON for every involved Item
// (D4), and rejects unless every real product line is mapped. The CLIENT sends
// only its per-bucket event overrides; the server recomputes the proposal
// authoritatively (grouping, allocation, amounts) so a client can never inject an
// amount or an event it has no access to. Re-confirming reverses the prior
// postings then reposts (idempotent). Balance movement is slice 3c.
// ---------------------------------------------------------------------------

/**
 * One per-bucket event choice (D3). Re-targets an Item's bucket away from its
 * date-derived default to another of that Item's open events. Omit a bucket to
 * accept its default event.
 */
export const AssociationEventChoiceSchema = z.object({
  itemId: z.string(),
  schId: z.string(),
  pos: z.number().int(),
});
export type AssociationEventChoice = z.infer<
  typeof AssociationEventChoiceSchema
>;

/** Confirm request body: optional per-bucket event overrides. */
export const ConfirmAssociationRequestSchema = z.object({
  events: z.array(AssociationEventChoiceSchema).optional(),
});
export type ConfirmAssociationRequest = z.infer<
  typeof ConfirmAssociationRequestSchema
>;

/** Why a confirm was rejected (the screen keeps the user mapping until cleared). */
export const ConfirmRejectReasonSchema = z.enum([
  'unmapped', // a real product line still has no mapped Item (D4b)
  'missing-event', // a bucket has no chosen/open event to post toward (D3/D4)
]);
export type ConfirmRejectReason = z.infer<typeof ConfirmRejectReasonSchema>;

/** Confirm response: what the commit posted. */
export const ConfirmAssociationResponseSchema = z.object({
  /** Transactions added across all buckets (cents are on each transaction). */
  posted: z.number().int(),
  /** Events that filled (sum reached budgeted) during this commit. */
  resolved: z.number().int(),
  /** Item ids tracking was turned ON for by this confirm (D4). */
  itemsTracked: z.array(z.string()),
});
export type ConfirmAssociationResponse = z.infer<
  typeof ConfirmAssociationResponseSchema
>;
