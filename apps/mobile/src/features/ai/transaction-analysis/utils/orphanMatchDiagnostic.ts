// Diagnostic for "orphan match" — an AI-returned (transaction, event)
// pair where the event can no longer be located in the modal's itemEvents.
// Captures enough context to distinguish the three plausible causes of
// future occurrences:
//   1. event_resolved_then_filtered — pos shows up for the item but not at
//      this position (most likely: a prior batch resolved the event and
//      plannerEvents$ filtered sts='R' out)
//   2. item_not_in_events — the itemId isn't in itemEvents at all (item
//      deleted between AI match and resolve, AI hallucinated an id, or the
//      item was outside the planner's filter scope)
//   3. event_present_but_filter_returned_undefined — itemId+pos both exist
//      but the lookup returned undefined (shouldn't happen; would indicate
//      an equality bug)
//
// Encoded as JSON in the Error.message field because ApiErrorRepository
// only forwards standard Error fields to the backend; the rich context
// would be dropped if passed via the `data` field. The `[orphan-match]`
// prefix makes it grep-able in both the frontend_errors table and
// gcloud logs (the backend's POST /api/errors handler logs it to stdout).

import { ApiErrorRepository } from '@/core/features/error-logging/repositories/ApiErrorRepository';
import type { ItemEvent } from '@my-eb-app/shared/types/budget-tracker';

const PREFIX = '[orphan-match]';

// Lazy-singleton — ApiErrorRepository is stateless, but allocating once
// avoids re-creating it on every diagnostic call.
let repo: ApiErrorRepository | null = null;
function getRepo(): ApiErrorRepository {
  if (!repo) repo = new ApiErrorRepository();
  return repo;
}

export interface OrphanCandidate {
  itemId: string;
  eventPos: number;
  transaction?: {
    hash?: string;
    date?: string;
    amount?: number;
    description?: string;
  };
}

export interface OrphanDiagnosticContext {
  /** Where the orphan was caught — e.g. 'enhance-matches', 'resolver-guard'. */
  source: string;
  /** Resolve batches the user has already completed in this modal session. */
  batchesResolved: number;
}

export type OrphanDiagnosis =
  | 'item_not_in_events'
  | 'pos_missing_for_item'
  | 'event_present_but_filter_returned_undefined';

export interface OrphanDiagnosticPayload {
  src: string;
  batches: number;
  itemId: string;
  eventPos: number;
  txHashPrefix?: string;
  txDate?: string;
  txAmount?: number;
  txDescPrefix?: string;
  itemEventsCount: number;
  eventsForItemCount: number;
  presentPositionsForItem: number[];
  diagnosis: OrphanDiagnosis;
}

/** Build the structured payload without any side effects. Exported for tests. */
export function buildOrphanDiagnostic(
  match: OrphanCandidate,
  itemEvents: ItemEvent[],
  context: OrphanDiagnosticContext,
): OrphanDiagnosticPayload {
  const eventsForItem = itemEvents.filter((e) => e.item?.id === match.itemId);
  const presentPositions = eventsForItem.map((e) => e.pos);

  let diagnosis: OrphanDiagnosis;
  if (eventsForItem.length === 0) {
    diagnosis = 'item_not_in_events';
  } else if (presentPositions.includes(match.eventPos)) {
    // Lookup returned undefined despite a matching itemId+pos being present —
    // would indicate an equality bug (string vs number, etc.). Should never
    // fire in practice; logged so we'd notice if it ever did.
    diagnosis = 'event_present_but_filter_returned_undefined';
  } else {
    diagnosis = 'pos_missing_for_item';
  }

  return {
    src: context.source,
    batches: context.batchesResolved,
    itemId: match.itemId,
    eventPos: match.eventPos,
    txHashPrefix: match.transaction?.hash?.slice(0, 8),
    txDate: match.transaction?.date,
    txAmount: match.transaction?.amount,
    // Truncate to avoid logging full bank memos which can include PII.
    txDescPrefix: match.transaction?.description?.slice(0, 80),
    itemEventsCount: itemEvents.length,
    eventsForItemCount: eventsForItem.length,
    // Cap to keep the message bounded for items with many events.
    presentPositionsForItem: presentPositions.slice(0, 20),
    diagnosis,
  };
}

/**
 * Records an orphan-match diagnostic to backend error logs and dev console.
 * Fire-and-forget — never throws and never blocks the caller.
 */
export function logOrphanMatch(
  match: OrphanCandidate,
  itemEvents: ItemEvent[],
  context: OrphanDiagnosticContext,
): void {
  const payload = buildOrphanDiagnostic(match, itemEvents, context);
  const message = `${PREFIX} ${JSON.stringify(payload)}`;

  console.warn(message);

  try {
    void getRepo().logError(new Error(message), {
      operation: 'orphan-match-detected',
      entity: 'transaction-matching',
    });
  } catch {
    // logError already swallows network failures internally; this catch
    // covers any synchronous throw from the constructor / property access
    // so a diagnostic call can never break the caller.
  }
}
