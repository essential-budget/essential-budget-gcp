/**
 * Receipt -> event itemized association schemas (receipt itemized-association
 * plan, slice 3a). The "proposed association" is the READ-side preview shown when
 * a user opens a scanned receipt: how its product lines would split across budget
 * Flows + events, with every non-product charge (tax, tip, fees, rounding)
 * allocated proportionally as one labeled "Receipt taxes/fees" line per bucket.
 *
 * Terminology (flow rename slices 3.1/5.1): the budget parent is a Flow. The
 * wire speaks Flow keys only (`flowId`/`flowNm`/`flowsTracked`/
 * `resolvedFlowIds`); the legacy `item*` twins from slice 3.1's transition
 * window were removed by slice 5.1 (complete-rename decision L5, no deployed
 * clients). Receipt LINE items keep their industry vocabulary (`ProposedLine`
 * is a receipt line, not a budget parent - its names do not rename).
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
import { SetProductMappingSchema } from './product-mapping.schema';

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

/** One proposal card: a mapped Flow + its chosen event + its lines + fee share. */
export const ProposedBucketSchema = z.object({
  /** The mapped Flow's id. */
  flowId: z.string(),
  /** The mapped Flow's display name. */
  flowNm: z.string(),
  /** Current track_actuals on the Flow. When false, confirming turns it ON (Q-c). */
  trk: z.boolean(),
  /** The date-derived open event, or null when no event covers the receipt date. */
  event: ProposedEventSchema.nullable(),
  /**
   * The Flow's open events the user can re-target this bucket to (D3 "Show more"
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
  /**
   * The receipt's purchase date ('YYYY-MM-DD'), the date the default event
   * selection covers. Carried so the UI can NAME the date when no open event
   * covers it ("No open event covers Jun 15, 2026" instead of a bare "this
   * date"), and tell that apart from a receipt with no date at all. Null when
   * the parse found no date.
   */
  receiptDateIso: z.string().nullable().default(null),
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
  /**
   * True when part of this receipt's postings have been RESOLVED into History.
   * History is immutable, so the split is LOCKED: the UI disables mapping /
   * re-confirm and points the user at undoing the resolved event(s) instead,
   * and the server rejects a confirm with reason 'resolved-postings'. Defaults
   * to false for older payloads and the pure preview builder.
   */
  resolvedPostings: z.boolean().default(false),
  /**
   * The budget Flow ids whose postings from this receipt are filed to History
   * (each receipt posts at most one transaction per Flow, so per Flow this is
   * binary). Drives the per-card "Filed to History" badge so the lock names
   * exactly which parts of the split are frozen. Empty when nothing is filed.
   */
  resolvedFlowIds: z.array(z.string()).default([]),
});
export type ProposedAssociation = z.infer<typeof ProposedAssociationSchema>;

// ---------------------------------------------------------------------------
// Confirm (commit) - slice 3b. Confirming the proposal posts one transaction per
// mapped Flow toward its chosen event, turns tracking ON for every involved Flow
// (D4), and rejects unless every real product line is mapped. The CLIENT sends
// only its per-bucket event overrides; the server recomputes the proposal
// authoritatively (grouping, allocation, amounts) so a client can never inject an
// amount or an event it has no access to. Re-confirming reverses the prior
// postings then reposts (idempotent). Balance movement is slice 3c.
// ---------------------------------------------------------------------------

/**
 * One per-bucket event choice (D3). Re-targets a Flow's bucket away from its
 * date-derived default to another of that Flow's open events. Omit a bucket to
 * accept its default event. The bucket's Flow is identified by `flowId`.
 */
export const AssociationEventChoiceSchema = z.object({
  /** The bucket's Flow id. */
  flowId: z.string(),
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

/**
 * Preview request body (POST proposed-association): the page edit mode's
 * un-saved draft mapping picks, overlaid on the persisted rules so the preview
 * shows the split those drafts WOULD produce once saved. Preview-only: the
 * confirm commit always recomputes from persisted rules. Bounded to the same
 * 50-product batch as the bulk mapping save the drafts eventually flow through.
 */
export const ProposedAssociationPreviewRequestSchema = z.object({
  draft: z.array(SetProductMappingSchema).min(1).max(50),
});
export type ProposedAssociationPreviewRequest = z.infer<
  typeof ProposedAssociationPreviewRequestSchema
>;

/** Why a confirm was rejected (the screen keeps the user mapping until cleared). */
export const ConfirmRejectReasonSchema = z.enum([
  'unmapped', // a real product line still has no mapped Flow (D4b)
  'missing-event', // a bucket has no chosen/open event to post toward (D3/D4)
  // Part of the receipt's postings are filed to History (resolved). History is
  // immutable: a re-confirm would leave the resolved actual in place AND post
  // the receipt again elsewhere (double count). Undo the resolved event(s)
  // first, then re-split.
  'resolved-postings',
]);
export type ConfirmRejectReason = z.infer<typeof ConfirmRejectReasonSchema>;

/** Confirm response: what the commit posted. */
export const ConfirmAssociationResponseSchema = z.object({
  /** Transactions added across all buckets (cents are on each transaction). */
  posted: z.number().int(),
  /** Events that filled (sum reached budgeted) during this commit. */
  resolved: z.number().int(),
  /** Flow ids tracking was turned ON for by this confirm (D4). */
  flowsTracked: z.array(z.string()),
});
export type ConfirmAssociationResponse = z.infer<
  typeof ConfirmAssociationResponseSchema
>;
