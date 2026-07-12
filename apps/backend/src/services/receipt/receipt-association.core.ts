/**
 * Pure proposal builder for receipt -> event association (slice 3a, plan D1/D2/D3).
 *
 * Given a receipt's already-fetched data (header totals, line items, the
 * remembered mapping rules, the budget's Flows, and its calculated events), this
 * builds the "proposed association" preview WITHOUT touching the database: it
 * groups real product lines by their mapped Flow, picks each Flow's date-derived
 * open event as the default target (D3), allocates every non-product charge across
 * the mapped buckets via the slice-1 allocator (D2), and surfaces any unmapped
 * real product line in `needsMapping` (D4b: those block confirmation).
 *
 * Terminology (flow rename slices 3.1/5.1): the budget parent is a Flow; the
 * emitted proposal payload carries the Flow keys only (`flowId`/`flowNm` per
 * bucket, top-level `resolvedFlowIds` - slice 5.1 retired the legacy `item*`
 * twins). Receipt LINE items keep their vocabulary - a `ProposalLine` is a
 * receipt line.
 *
 * Honest-while-mapping (D2 + Q-a): the non-product pool is `receipt total - sum of
 * ALL real product lines` (mapped + not), so unmapped product value inflates
 * neither the fees nor the running attributed total. We hand the allocator a total
 * reduced by the not-yet-mapped subtotal, so each bucket's fee share is correct and
 * `attributed` (sum of bucket amounts) reaches the receipt total only once every
 * line is mapped. The allocator already reconciles the rounding remainder to the
 * cent, so the per-event amounts sum exactly.
 *
 * Side-effect-free and dependency-light (only the pure allocator + shared types):
 * the orchestrator reads the DB and hands the data here; this file owns ONLY the
 * grouping + event-selection + shaping so it is exhaustively unit-tested.
 */

import {
  allocateReceiptTotals,
  type AllocationBucket,
} from './allocate-receipt-totals.core';
import type {
  AssociationEventChoice,
  ProposedAssociation,
  ProposedBucket,
  ProposedEvent,
  ProposedLine,
} from '@my-eb-app/shared/schemas/budget-tracker';

/** A receipt line as the builder reads it (subset of ReceiptLineItem). */
export interface ProposalLine {
  id: string;
  prod?: string; // product_canonical (the mapping key); absent on non-product lines
  taxonomyVer: number;
  tot: number; // total_price, cents
  disc: boolean; // is_discount
  nm?: string; // name_normalized, for display
}

/** A remembered mapping rule (subset of ProductBudgetMapping, whose `flowId`
 * wire field names the mapped Flow - the loader passes it through as-is
 * since slice 5.1 renamed the wire key). */
export interface ProposalRule {
  prod: string;
  taxonomyVer: number;
  flowId: string;
}

/** A budget Flow (subset). */
export interface ProposalFlow {
  id: string;
  nm: string;
  trk?: boolean; // track_actuals
}

/**
 * A calculated event as the builder reads it (subset of the FlowEvent the shared
 * `calculateFlowEvents` produces). `item` is the runtime FlowEvent's embedded
 * parent Flow under its legacy property name; only its id is read.
 */
export interface ProposalEvent {
  schId: string;
  pos: number;
  payOn: Date | string;
  dueOn: Date | string;
  sts: string; // 'S' = open/scheduled
  periodStart?: string; // 'YYYY-MM-DD'
  periodEnd?: string; // 'YYYY-MM-DD'
  displayName?: string;
  nm?: string;
  item?: { id?: string };
}

export interface BuildProposalInput {
  receiptId: string;
  /** Receipt date as 'YYYY-MM-DD', or null when the receipt has no parsed date. */
  receiptDateIso: string | null;
  totals: {
    sub: number | null;
    tax: number | null;
    tip: number | null;
    tot: number | null;
  };
  lines: ProposalLine[];
  rules: ProposalRule[];
  flows: ProposalFlow[];
  events: ProposalEvent[];
}

const ruleKey = (taxonomyVer: number, prod: string): string =>
  `${taxonomyVer}:${prod}`;

/** A Date/ISO value -> 'YYYY-MM-DD' (matches the posting engine's event-due format). */
function toIsoDate(value: Date | string): string {
  return new Date(value).toISOString().slice(0, 10);
}

/** Shape a calculated event into the API's display/target shape (shared by the
 * default-event pick, the re-target candidates, and the override resolution). */
function toProposedEvent(e: ProposalEvent): ProposedEvent {
  return {
    schId: e.schId,
    pos: e.pos,
    payOn: toIsoDate(e.payOn),
    dueOn: toIsoDate(e.dueOn),
    label: e.displayName ?? e.nm ?? '',
    ...(e.periodStart && { periodStart: e.periodStart }),
    ...(e.periodEnd && { periodEnd: e.periodEnd }),
  };
}

/**
 * Pick the open event that covers the receipt date for one Flow (D3 default).
 * Mirrors the posting engine's selection: status 'S', period bounds present, and
 * the receipt date within [periodStart, periodEnd] (lexicographic 'YYYY-MM-DD'
 * compares chronologically). Returns null when no event covers the date.
 */
function selectDefaultEvent(
  flowId: string,
  receiptDateIso: string | null,
  events: ProposalEvent[],
): ProposedEvent | null {
  if (receiptDateIso === null) return null;
  const open = events.find(
    (e) =>
      e.item?.id === flowId &&
      e.sts === 'S' &&
      !!e.periodStart &&
      !!e.periodEnd &&
      e.periodStart <= receiptDateIso &&
      receiptDateIso <= e.periodEnd,
  );
  if (!open) return null;
  return toProposedEvent(open);
}

/**
 * All of a Flow's open ('S') events as re-target candidates (D3 "Show more"),
 * chronologically sorted (then by position). This is exactly the set the confirm
 * commit accepts as a per-bucket override (`resolveBucketEvent`: same Flow, any
 * open event), so the picker's options never diverge from what the server
 * validates. Period bounds are not required (an override may target an event the
 * receipt date does not fall within).
 */
function selectFlowOpenEvents(
  flowId: string,
  events: ProposalEvent[],
): ProposedEvent[] {
  return events
    .filter((e) => e.item?.id === flowId && e.sts === 'S')
    .map(toProposedEvent)
    .sort((a, b) =>
      a.payOn < b.payOn ? -1 : a.payOn > b.payOn ? 1 : a.pos - b.pos,
    );
}

const toProposedLine = (l: ProposalLine): ProposedLine => ({
  id: l.id,
  ...(l.nm && { nm: l.nm }),
  ...(l.prod && { prod: l.prod }),
  taxonomyVer: l.taxonomyVer,
  tot: l.tot,
});

/**
 * Build the proposed-association preview for one receipt. Pure: no DB, no I/O.
 */
export function buildProposedAssociation(
  input: BuildProposalInput,
): ProposedAssociation {
  const { receiptId, receiptDateIso, totals, lines, rules, flows, events } =
    input;

  // Real product lines only: discounts and non-product (no canonical) lines are
  // not user-mappable; their value reconciles through the D2 pool (Q-a).
  const realLines = lines.filter(
    (l): l is ProposalLine & { prod: string } => !l.disc && !!l.prod,
  );

  const ruleByKey = new Map(
    rules.map((r) => [ruleKey(r.taxonomyVer, r.prod), r.flowId]),
  );
  const flowById = new Map(flows.map((f) => [f.id, f]));

  // Group mapped real lines by Flow (preserving line order); collect unmapped.
  const linesByFlow = new Map<string, ProposalLine[]>();
  const order: string[] = []; // first-seen flow order, for stable cards
  const unmapped: ProposalLine[] = [];
  for (const line of realLines) {
    const flowId = ruleByKey.get(ruleKey(line.taxonomyVer, line.prod));
    // A rule pointing at a Flow not in this budget is treated as unmapped.
    if (!flowId || !flowById.has(flowId)) {
      unmapped.push(line);
      continue;
    }
    if (!linesByFlow.has(flowId)) {
      linesByFlow.set(flowId, []);
      order.push(flowId);
    }
    linesByFlow.get(flowId)!.push(line);
  }

  // Honest pool: exclude not-yet-mapped product value so it never inflates fees
  // or the attributed total (see file header). allocatorTotal only matters when a
  // printed total exists; with no total the allocator falls back to tax + tip.
  const unmappedSub = unmapped.reduce((sum, l) => sum + l.tot, 0);
  const allocatorTotal = totals.tot === null ? null : totals.tot - unmappedSub;

  const allocBuckets: AllocationBucket[] = order.map((flowId) => ({
    key: flowId,
    lines: linesByFlow
      .get(flowId)!
      .map((l) => ({ lineId: l.id, totalCents: l.tot })),
  }));

  const allocation = allocateReceiptTotals(allocBuckets, {
    subtotalCents: totals.sub,
    taxCents: totals.tax,
    tipCents: totals.tip,
    totalCents: allocatorTotal,
  });

  const buckets: ProposedBucket[] = allocation.buckets.map((b) => {
    const flow = flowById.get(b.key)!; // present: only mapped+in-budget flows bucketed
    const event = selectDefaultEvent(b.key, receiptDateIso, events);
    return {
      flowId: b.key,
      flowNm: flow.nm,
      trk: flow.trk ?? false,
      event,
      // D3: every open event for this Flow the user can re-target the bucket to.
      events: selectFlowOpenEvents(b.key, events),
      lines: linesByFlow.get(b.key)!.map(toProposedLine),
      prodSub: b.productSubtotalCents,
      fee: { label: b.feeLine.label, amt: b.feeLine.amountCents },
      amt: b.amountCents,
    };
  });

  const needsMapping = unmapped.map(toProposedLine);

  // Confirmable only when nothing is unmapped AND every bucket has a target event
  // (D4: every product must land in a transaction toward a chosen event).
  const canConfirm =
    needsMapping.length === 0 &&
    buckets.length > 0 &&
    buckets.every((b) => b.event !== null);

  return {
    receiptId,
    // The date the default event selection covers, so the UI can name it in
    // the "no open event covers {date}" message (null = the parse found none).
    receiptDateIso,
    buckets,
    needsMapping,
    totals: {
      sub: totals.sub,
      tax: totals.tax,
      tip: totals.tip,
      tot: totals.tot,
      pool: allocation.poolCents,
      attributed: allocation.allocatedTotalCents,
      unmappedSub,
    },
    canConfirm,
    // The pure preview has no DB/posting knowledge, so it is always "not yet
    // associated" and "not filed"; the orchestrator (computeProposedAssociation)
    // overwrites these with the real values read from the DB.
    associated: false,
    resolvedPostings: false,
    resolvedFlowIds: [],
  };
}

// ---------------------------------------------------------------------------
// Confirm commit plan (slice 3b). Turns the proposal + the user's per-bucket
// event choices into the exact set of transactions to post and the Flows to turn
// tracking on for, with the D4 validation that BLOCKS posting (every real product
// line mapped; every bucket has a chosen event). Pure: no DB, no I/O. The service
// feeds these matches to the posting engine.
// ---------------------------------------------------------------------------

/** A per-bucket event re-target the user picked (D3). */
export interface CommitEventOverride {
  flowId: string;
  schId: string;
  pos: number;
}

/**
 * Normalize wire event choices into commit overrides. (Since slice 5.1 the
 * confirm request carries `flowId` only; the legacy `itemId` fallback is gone.)
 */
export function toCommitEventOverrides(
  choices: AssociationEventChoice[],
): CommitEventOverride[] {
  return choices.map((c) => ({ flowId: c.flowId, schId: c.schId, pos: c.pos }));
}

/** One transaction the commit will post: a Flow's allocated total -> its event. */
export interface CommitMatch {
  flowId: string;
  schId: string;
  pos: number;
  dueDate: string; // 'YYYY-MM-DD' (the event pay-on date)
  amountCents: number; // the bucket's allocated amount (product lines + fee share)
}

/** One product line inside a persisted composition (slice 3d / Q-b'). */
export interface CommitCompositionLine {
  lineId: string;
  nm?: string;
  prod?: string;
  amtCents: number;
}

/**
 * The per-line composition snapshot for one posted transaction (slice 3d / Q-b').
 * Self-contained (carries the event + amount) so the commit writes it directly with
 * no zip against `matches`. Persisted keyed by (budget, receipt, flow) so it
 * survives the event resolving to history and an undo.
 */
export interface CommitLineComposition {
  flowId: string;
  schId: string;
  pos: number;
  amountCents: number; // == the bucket's posted transaction total
  prodSubtotalCents: number;
  fee: { label: string; amtCents: number };
  productLines: CommitCompositionLine[];
}

/** The validated plan, or an invalid result carrying the blocking reason. */
export interface CommitPlan {
  valid: boolean;
  /** Set only when invalid; mirrors ConfirmRejectReason. */
  reason?: 'unmapped' | 'missing-event' | 'empty';
  matches: CommitMatch[];
  /** Involved Flows whose tracking is OFF and must be turned ON at commit (D4). */
  flowsToTrack: string[];
  /** Per-transaction per-line composition to persist at commit (slice 3d). */
  compositions: CommitLineComposition[];
}

const INVALID = (reason: CommitPlan['reason']): CommitPlan => ({
  valid: false,
  reason,
  matches: [],
  flowsToTrack: [],
  compositions: [],
});

/**
 * Resolve a bucket's target event: the user's override (validated against that
 * Flow's open events) when present, else the date-derived default. Returns null
 * when no usable event exists, which blocks the confirm (D4: every product must
 * land in a transaction toward a chosen event).
 */
function resolveBucketEvent(
  flowId: string,
  defaultEvent: ProposedEvent | null,
  override: CommitEventOverride | undefined,
  events: ProposalEvent[],
): ProposedEvent | null {
  if (!override) return defaultEvent;
  // An override must point at one of THIS Flow's open ('S') events - never another
  // Flow's, and never a non-open one. A bad override falls through to null (the
  // confirm is rejected) rather than silently using the default.
  const picked = events.find(
    (e) =>
      e.item?.id === flowId &&
      e.schId === override.schId &&
      e.pos === override.pos &&
      e.sts === 'S',
  );
  if (!picked) return null;
  return toProposedEvent(picked);
}

/**
 * Build the validated commit plan for a confirm. Reuses the proposal builder for
 * grouping + allocation, then applies the user's event overrides and the D4
 * gates. Pure: no DB, no I/O.
 */
export function buildCommitPlan(
  input: BuildProposalInput,
  overrides: CommitEventOverride[] = [],
): CommitPlan {
  const proposal = buildProposedAssociation(input);

  // D4b: a real product line with no mapped Flow can never post. Block first so
  // the caller surfaces the Needs-mapping section rather than a generic error.
  if (proposal.needsMapping.length > 0) return INVALID('unmapped');
  if (proposal.buckets.length === 0) return INVALID('empty');

  const overrideByFlow = new Map(overrides.map((o) => [o.flowId, o]));
  const matches: CommitMatch[] = [];
  const flowsToTrack: string[] = [];
  const compositions: CommitLineComposition[] = [];

  for (const bucket of proposal.buckets) {
    const flowId = bucket.flowId;
    const event = resolveBucketEvent(
      flowId,
      bucket.event,
      overrideByFlow.get(flowId),
      input.events,
    );
    if (!event) return INVALID('missing-event');
    matches.push({
      flowId,
      schId: event.schId,
      pos: event.pos,
      dueDate: event.payOn,
      amountCents: bucket.amt,
    });
    // Slice 3d (Q-b'): snapshot the per-line composition for this posted
    // transaction so "which products composed this event's spend" survives the
    // event resolving to history.
    compositions.push({
      flowId,
      schId: event.schId,
      pos: event.pos,
      amountCents: bucket.amt,
      prodSubtotalCents: bucket.prodSub,
      fee: { label: bucket.fee.label, amtCents: bucket.fee.amt },
      productLines: bucket.lines.map((l) => ({
        lineId: l.id,
        ...(l.nm !== undefined && { nm: l.nm }),
        ...(l.prod !== undefined && { prod: l.prod }),
        amtCents: l.tot,
      })),
    });
    // D4a: confirming turns tracking ON for every involved Flow not already on.
    if (!bucket.trk) flowsToTrack.push(flowId);
  }

  return { valid: true, matches, flowsToTrack, compositions };
}
