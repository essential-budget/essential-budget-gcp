import { useCallback, useEffect, useRef } from 'react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { EntityStateStore } from '@/services/api/EntityStateStore';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { isOwnAction } from '@/services/sse/ownActionCorrelations';
import type { BalanceChange } from '@/services/sse/EventTypes';

/**
 * Debounce window (D9): a burst of balance-moving composite events settles for
 * this long before one consolidated toast shows. The toast captures `before`
 * at the FIRST event of the burst and `after` once it settles, per account, so
 * an account touched repeatedly reports its true net (never an intermediate).
 */
const DEBOUNCE_MS = 500;

/** Shape of the composite SSE event we read for the balance toast. */
interface CompositeBalanceEvent {
  budgetId?: string;
  correlationId?: string;
  data?: {
    balanceChanges?: BalanceChange[];
  };
}

/**
 * Shape of the single-account SSE event we read for the balance toast (slice
 * 7b-3): a manual single-transaction edit or a receipt delete/detach/re-confirm
 * attaches `balanceChange` for the one account `entityId`.
 */
interface AccountBalanceEvent {
  entityId?: string;
  budgetId?: string;
  correlationId?: string;
  balanceChange?: { before: number; after: number };
}

/**
 * Global before/after balance toast (D9 / slice 7b-2).
 *
 * Mounted once in the always-present `AppContent`. Listens for the
 * server-authoritative balance signal that slice 7b-1 attaches to composite
 * SSE events (`data.balanceChanges` = per-account `{ before, after }` in minor
 * units) and surfaces ONE consolidated toast per burst:
 *
 * - **Own actions only.** Fires only for the user's own `correlationId` (the
 *   D9 rule), so a co-editor's change on a shared budget never toasts here.
 * - **Server truth, never optimistic.** before/after come straight from the
 *   commit signal; a confirm that moved no balance (empty `balanceChanges`,
 *   e.g. a bank-matched receipt) and a net-zero account both show nothing.
 * - **Consolidated + debounced.** A multi-account split, or several confirms
 *   within {@link DEBOUNCE_MS}, collapse into a single toast listing each
 *   affected account's net `before` -> `after`.
 *
 * Covers D9's three locked sources, which all flow through the composite
 * resolve path: a receipt split across events, manual transaction matching,
 * and Plaid-derived resolution. Slice 7b-3 adds the single-account path
 * (`account` events): a manual single-transaction edit and a receipt
 * delete/detach/re-confirm, which the SAME debounce/own-action/consolidation
 * logic ingests, so a burst spanning both event types still collapses to one
 * toast.
 */
export function useBalanceChangeToast(): void {
  const { present } = useAppToast();

  // The handler is registered once (stable subscription); a ref keeps it
  // pointed at the latest `present` without re-subscribing on every render.
  const presentRef = useRef(present);
  useEffect(() => {
    presentRef.current = present;
  }, [present]);

  // Accumulated net per account across the current burst, and the settle timer.
  const bufferRef = useRef<Map<string, { before: number; after: number }>>(
    new Map(),
  );
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(() => {
    timerRef.current = null;
    const buffer = bufferRef.current;
    bufferRef.current = new Map();
    if (buffer.size === 0) return;

    const store = EntityStateStore.getInstance();
    const currency = store.currentSelectedBudget?.cur ?? 'USD';
    const accounts = store.currentAccounts ?? [];

    const lines: string[] = [];
    for (const [accountId, { before, after }] of buffer) {
      // Net-zero across the burst: nothing changed, so report nothing.
      if (before === after) continue;
      const name = accounts.find((a) => a.id === accountId)?.nm ?? 'Account';
      lines.push(
        `${name}: ${NumberUtils.formatCurrency(
          before,
          currency,
        )} to ${NumberUtils.formatCurrency(after, currency)}`,
      );
    }
    if (lines.length === 0) return;

    presentRef.current({
      message: lines.join('\n'),
      color: 'medium',
      duration: 4000,
    });
  }, []);

  // Shared ingest for BOTH event types: own-action + active-budget gate, then
  // buffer each account's net (earliest before, latest after) and (re)arm the
  // settle timer. One source of truth so composite and account events coalesce
  // into a single toast.
  const ingest = useCallback(
    (
      changes: BalanceChange[],
      correlationId: string | undefined,
      budgetId: string | undefined,
    ): void => {
      // Own action only (D9): a co-editor's change must not toast at us.
      if (!isOwnAction(correlationId)) return;

      // Active budget only - account names + currency come from it. Skip only
      // when both budgets are known and differ (own action on the current
      // budget is the norm).
      const store = EntityStateStore.getInstance();
      if (budgetId && store.budgetId && budgetId !== store.budgetId) return;

      // No balance moved (e.g. a bank-matched receipt, or a field-only edit) ->
      // nothing to buffer.
      if (changes.length === 0) return;

      for (const bc of changes) {
        const existing = bufferRef.current.get(bc.accountId);
        bufferRef.current.set(bc.accountId, {
          // Keep the earliest `before` and the latest `after` for the net.
          before: existing?.before ?? bc.before,
          after: bc.after,
        });
      }

      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, DEBOUNCE_MS);
    },
    [flush],
  );

  useEffect(() => {
    const onComposite = (event: CompositeBalanceEvent): void => {
      ingest(
        event.data?.balanceChanges ?? [],
        event.correlationId,
        event.budgetId,
      );
    };
    // Single-account path (slice 7b-3): wrap the one account's `{ before, after }`
    // (keyed by entityId) into the same buffer. A field-only edit has no
    // balanceChange and ingests nothing.
    const onAccount = (event: AccountBalanceEvent): void => {
      const bc = event.balanceChange;
      const changes: BalanceChange[] =
        bc && event.entityId
          ? [{ accountId: event.entityId, before: bc.before, after: bc.after }]
          : [];
      ingest(changes, event.correlationId, event.budgetId);
    };

    const unsubComposite = dataSyncSSE.subscribe(
      'composite',
      onComposite as (data: unknown) => void,
    );
    const unsubAccount = dataSyncSSE.subscribe(
      'account',
      onAccount as (data: unknown) => void,
    );

    return () => {
      unsubComposite();
      unsubAccount();
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [ingest]);
}
