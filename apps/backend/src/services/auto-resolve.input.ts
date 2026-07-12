/**
 * Auto-resolve input seam.
 *
 * Builds `AutoResolveInput` from the request payload the frontend sends to
 * POST /api/budgets/match-transactions. Extracted from the route handler so
 * the mapping is typed, pure, and unit-testable, and so the receipt pipeline
 * constructs matcher input through this exact same builder instead of
 * growing a second ad-hoc mapping (receipt plan 1, section 4 item 4).
 */

import { z } from 'zod';
import { normalizeFrequency } from '@my-eb-app/shared';
import {
  parseAutoResolveCsvSection,
  type AutoResolveAccount,
  type AutoResolveEvent,
  type AutoResolveInput,
} from './auto-resolve.deterministic';

// ============================================================================
// Request payload schemas (moved from budgets-ai.routes.ts)
// ============================================================================

/**
 * Scheduled flow events as sent from the frontend (wire shape - the payload
 * key is `scheduledItemEvents` and the id field `itemId`). Two shapes arrive
 * in practice: the mapped shape from `usePlannerMode.ts` (itemId/amount/bnk
 * at the top level) and the raw FlowEvent shape (nested under `item`); the
 * builder resolves both, preferring the mapped fields.
 */
export const ScheduledItemEventSchema = z
  .object({
    itemName: z.string().max(200).optional(),
    nm: z.string().max(200).optional(),
    amount: z.number().optional(),
    amt: z.number().optional(),
    date: z.string().max(30).optional(),
    itemId: z.string().max(100).optional(),
    id: z.string().max(100).optional(),
    pos: z.number().optional(),
    trk: z.boolean().optional(),
    bnk: z.string().max(200).optional(),
    frequency: z.string().max(50).optional(),
    periodStart: z.string().max(30).optional(),
    periodEnd: z.string().max(30).optional(),
    item: z
      .object({
        id: z.string().max(100).optional(),
        trk: z.boolean().optional(),
        bnk: z.string().max(200).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough(); // Allow additional fields from raw FlowEvent format

export const AccountSectionSchema = z.object({
  accountId: z.string().max(100).optional(),
  accountName: z.string().min(1).max(200),
  content: z.string().max(500_000), // Transaction CSV — large but bounded
  scheduledItemEvents: z.array(ScheduledItemEventSchema).max(500).default([]),
});

export type ScheduledItemEventPayload = z.infer<
  typeof ScheduledItemEventSchema
>;
export type AccountSectionPayload = z.infer<typeof AccountSectionSchema>;

// ============================================================================
// Builder
// ============================================================================

export interface BuiltAutoResolveInput {
  input: AutoResolveInput;
  /** Transactions parsed from all CSV sections, before duplicate filtering. */
  totalTransactions: number;
  /** Transactions dropped because their hash was already processed. */
  filteredDuplicates: number;
}

/**
 * Map one frontend event payload to the matcher's event shape. Frequency is
 * normalized to the canonical vocabulary here — the route boundary — so the
 * matcher's tolerance table lookup never sees producer strings like
 * 'bi-weekly' or 'every 2 weeks' (plan §4 item 1).
 */
export function buildAutoResolveEvent(
  e: ScheduledItemEventPayload,
): AutoResolveEvent {
  return {
    itemId: e.itemId || e.item?.id || e.id || '',
    pos: e.pos ?? 0,
    trk: !!(e.trk || e.item?.trk),
    amount: e.amount || e.amt || 0,
    date: new Date(e.date || ''),
    bnk: e.bnk || e.item?.bnk || null,
    frequency: normalizeFrequency(e.frequency),
    periodStart: e.periodStart ? new Date(e.periodStart) : undefined,
    periodEnd: e.periodEnd ? new Date(e.periodEnd) : undefined,
    itemName: e.itemName || e.nm || '',
  };
}

/**
 * Build the full matcher input from validated account sections: parse each
 * CSV, drop already-processed transactions, and map events through
 * `buildAutoResolveEvent`. Pure — no I/O, no logging.
 */
export function buildAutoResolveInput(
  sections: AccountSectionPayload[],
  existingHashes: Set<string>,
): BuiltAutoResolveInput {
  const accounts: AutoResolveAccount[] = [];
  let totalTransactions = 0;
  let filteredDuplicates = 0;

  for (const section of sections) {
    const parsedTxs = parseAutoResolveCsvSection(section.content || '');
    totalTransactions += parsedTxs.length;
    const newTxs = parsedTxs.filter((t) => {
      if (existingHashes.has(t.hash)) {
        filteredDuplicates++;
        return false;
      }
      return true;
    });

    accounts.push({
      accountId: section.accountId || '',
      accountName: section.accountName,
      transactions: newTxs,
      events: (section.scheduledItemEvents || []).map(buildAutoResolveEvent),
    });
  }

  return {
    input: { accounts, existingHashes },
    totalTransactions,
    filteredDuplicates,
  };
}
