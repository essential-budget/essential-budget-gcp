import { z } from 'zod';
import { FlowEventStatusSchema } from './history.schema';

/**
 * FlowEvent Schema - Matches the FlowEvent and FlowEventHeader interfaces from
 * budget-tracker.ts. These are runtime-calculated events, not persisted to the
 * database. A Flow Event is one scheduled occurrence generated from a Flow
 * Schedule.
 */

// FlowEventHeader schema
export const FlowEventHeaderSchema = z.object({
  header: z.literal(true),
  id: z.string(),
  nm: z.string(), // Header title (e.g., "Week of Jan 1")
  inc: z.number(), // Income total
  exp: z.number(), // Expenses total
  diff: z.number(), // Difference between income and expenses
  payOn: z.date().or(z.string().transform((val) => new Date(val))), // exists only to support logic for reordering events
});

/**
 * A flow occurrence is calculated on the fly, not stored.
 */
export const FlowEventSchema = z.object({
  header: z.literal(false),
  id: z.string(),
  index: z.number(),
  // The schedule that generated this event (UUID, required)
  schId: z.uuid(),
  // The schedule-local position of this event instance
  pos: z.number(),
  nm: z.string(),
  displayName: z.string(),
  des: z.string().optional(),
  // Sorts flow events on the same dueOn date
  sort: z.number(),
  // ---------------------------------------------------------------------
  // Amount fields — five values, each with a distinct purpose. Always set
  // by `calculateFlowEvents` (or, for resolved events, by the history
  // merge layer in `chartDataMerger` / `useChartDataWithHistory`).
  // ---------------------------------------------------------------------
  //
  // `amt` — Budgeted amount in minor units. The planned/scheduled amount,
  // with `change.amt` override applied if present. Sign indicates direction
  // (negative for expenses). For events merged from history, equals
  // `history.bgtAmt ?? history.amt` — i.e., the original plan, not the
  // resolved actual.
  amt: z.number(),
  // `effAmt` — Period-aggregation amount, in minor units, signed. The
  // total this event contributes to a "what spending happened in this
  // period" view (cash flow, sunburst, upcoming bills, period header
  // totals, exports).
  //   Unresolved: `max(|amt|, Σ|tx|) × sign(amt)` for tracking events with
  //   transactions (= total expected in the period: actuals so far if
  //   over budget, otherwise the budget); equals `amt` for everything else.
  //   Resolved: `history.amt` — the actuals (sum of resolved transactions
  //   for tracking events with txs, or the budget/paid amount when no txs
  //   were on the resolved event). For resolved events `effAmt === actAmt`.
  // NOT the right value for the real account-balance trajectory — for that
  // use `actAmt`, which differs from `effAmt` for unresolved tracking
  // events with transactions (only the unspent portion still projects).
  effAmt: z.number(),
  // `remAmt` — REMAINING-projection amount, in minor units, signed.
  //   Unresolved: `max(0, |amt| − Σ|tx|) × sign(amt)` for tracking events
  //   with transactions (the unspent portion of the budget, zero if over);
  //   equals `amt` otherwise.
  //   Resolved: `0` — a resolved event has nothing left to project onto
  //   the running balance.
  // Used by `calculateFlowRunningTotals`, the planner Amount cell, and the
  // calendar. Past transactions on a tracking event already moved
  // `account.bal` at insert time; only the unspent portion is still ahead.
  remAmt: z.number(),
  // `actAmt` — ACTUAL balance impact, in minor units, signed.
  //   Unresolved: equals `remAmt` — what the running balance is still
  //   expected to absorb from this event going forward.
  //   Resolved: equals `history.amt` — the amount that actually moved
  //   `account.bal`. For tracking events that's the sum of the resolved
  //   transactions (the resolve flow stores `actualAmount` into
  //   `history.amt`); for non-tracking events that's the paid/effective
  //   amount. NOT bounded by budget on either side: an under-budget
  //   resolved event reads its actual underspend, an over-budget resolved
  //   event reads its actual overspend.
  // Use this for math that has to match the real account-balance
  // trajectory (e.g., `D3AccountBalanceChart`'s `netChange` computation).
  // For "show me overspends visually" use `effAmt` instead.
  actAmt: z.number(),
  // `txTotal` — Sum of `|tx.amount|` over `change.txs`, in minor units,
  // unsigned. Zero for events with no transactions. Powers the planner's
  // progress bar and the "$X spent" tail in the Name cell. NOT populated
  // for resolved events from history (history records don't carry tx
  // detail at this layer); for the resolved actual use `actAmt` instead.
  txTotal: z.number(),
  // S=Scheduled; P=Paid; R=Resolved; D=Deleted
  sts: FlowEventStatusSchema,
  stsFormatted: z.string().optional(),
  dueOn: z.date().or(z.string().transform((val) => new Date(val))),
  // If there was a change to this event, this would be set with the change's payOn
  // otherwise, it is the same as dueOn
  payOn: z.date().or(z.string().transform((val) => new Date(val))),
  // The difference between dueOn and payOn in days
  adj: z.number(),
  // Paid date
  pdOn: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  // Running total of balances per account
  totals: z.array(
    z.object({
      id: z.string(),
      nm: z.string(),
      bal: z.number(),
    }),
  ),
  // The Flow that the event was generated from.
  // Access the account and category through it.
  // FIELD NAME is a stable wire key (`item`): it rides inside the `flowEvent`
  // resolve/delete/history-create request payloads (recorded accepted debt).
  item: z.any(), // Flow type (circular dependency)
  // The Flow's schedule that the event generated from.
  schedule: z.any(), // Schedule type (circular dependency)
  // The persistent change object for this generated event
  // which stores any attributes modified by the user that
  // override the default generated attributes.
  change: z.any().optional(), // FlowEventChange type (circular dependency)
  // Period start and end dates for tracking flows (trk=true)
  // These define the date range that transactions should fall within
  periodStart: z.string().optional(), // ISO date string (YYYY-MM-DD)
  periodEnd: z.string().optional(), // ISO date string (YYYY-MM-DD)
  // True if this event was created from a history record (via chartDataMerger)
  // History-derived events should open HistoryViewModal instead of FlowEventEditModal
  fromHistory: z.boolean().optional(),
  // The database UUID of the history record - used to open HistoryViewModal
  historyId: z.string().optional(),
});

// GridFlowEvent is a union of FlowEvent and FlowEventHeader
export const GridFlowEventSchema = z.union([
  FlowEventSchema,
  FlowEventHeaderSchema,
]);

// Type exports
export type FlowEventHeader = z.infer<typeof FlowEventHeaderSchema>;
export type FlowEvent = z.infer<typeof FlowEventSchema>;
export type GridFlowEvent = z.infer<typeof GridFlowEventSchema>;
