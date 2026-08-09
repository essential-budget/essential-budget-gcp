/**
 * BuildReviewModal - the review dialog behind the Receipts tab's Sync flow
 * (v2 AI Sync engine, slice S7; supersedes the deterministic review, whose
 * engine S8 deletes).
 *
 * Reviews one `ReceiptSyncProposal` (from the sync status GET): the AI's
 * placements resolved against the user's real chart, DETERMINISTIC per-flow
 * amounts (E6), the durable routing verdicts (E8), and the update-mode diff
 * for existing flows (S6). Five reviewable sections, all checkbox-gated -
 * NOTHING is applied unconfirmed:
 *
 * - New budget lines (proposed flows): cadence per row, editable amount per
 *   occurrence, where it lives (existing vs new category), which merchants/
 *   products feed it, the amount's basis, and the backdate/History preview
 *   ("2 past months of receipts will be added to History", E5/E7) computed
 *   server side with the apply's own grid.
 * - Additions to existing budget lines (rules routing to existing flows).
 * - Not budgeted (skip verdicts): recorded so a repeat sync never re-asks
 *   (E8) - honest copy, opt-out-able.
 * - Amount updates (revisions, E6) and No longer in your receipts
 *   (cadence-aware obsolete flows, E9): existing structure, re-verified by
 *   the server inside the apply transaction.
 *
 * Then one explicit paying-account step when any flow is created (never
 * inferred), and ONE apply call (POST .../receipts/sync/apply) through
 * `requestOrThrow` with SSE confirmation. Removal rows start UNCHECKED:
 * dropping a planned amount is the one destructive suggestion here.
 *
 * The consumer owns fetching the proposal; this component reviews a
 * consistent snapshot taken when it opens (the server applies only the
 * cached validated build for the echoed residue hash and re-verifies
 * everything else at apply).
 *
 * Amounts are integer cents end to end: text parses through
 * `NumberUtils.currencyToMinorUnits` and only formatted display strings ever
 * show dollars. Reviewing and applying cost NO credits - the AI already ran
 * (the pre-spend confirm disclosed that cost, D7).
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  IonButton,
  IonInput,
  IonItem,
  IonList,
  IonRadio,
  IonRadioGroup,
} from '@ionic/react';
import { checkmarkCircleOutline } from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { HelpAccordion } from '@/core/components/HelpAccordion';
import { Icon } from '@/core/components/Icon';
import FieldLabel from '@/core/components/FieldLabel';
import CurrencyInput from '@/core/components/CurrencyInput';
import { EBCheckbox } from '@/core/components/EBCheckbox';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import FormError from '@/core/components/FormError';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { RECEIPT_SYNC_EST_CREDITS } from '@my-eb-app/shared';
import { receiptApiService } from '../services/ReceiptApiService';
import {
  amountCentsFromText,
  cadenceEveryLabel,
  describeHistoryPreview,
  describeQuietPeriods,
  describeSyncBasis,
} from '../utils/proposalCopy';
import type { Account } from '@my-eb-app/shared/types/budget-tracker';
import type {
  ApplyReceiptSyncProposalRequest,
  ApplyReceiptSyncProposalResult,
  BuildCadence,
  ReceiptSyncProposal,
  SyncFlowBasis,
  SyncFlowHistoryPreview,
} from '@my-eb-app/shared/schemas/budget-tracker';
import './BuildReviewModal.scss';

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

/** One reviewable row, normalized from the proposal payload. */
export type BuildReviewRow =
  | {
      key: string;
      kind: 'flow';
      ref: number;
      name: string;
      cadence: BuildCadence;
      amountBasis: 'fixed' | 'variable';
      amountCents: number;
      basis: SyncFlowBasis;
      history: SyncFlowHistoryPreview;
      /** Existing category id, or null when placed in an appended one. */
      categoryId: string | null;
      newCategoryRef: number | null;
      /** Display names of the merchants/products routed to this flow. */
      sources: string[];
    }
  | {
      key: string;
      kind: 'route';
      ruleKind: 'merchant' | 'product';
      ruleKey: string;
      name: string;
      existingFlowId: string;
    }
  | {
      key: string;
      kind: 'skip';
      ruleKind: 'merchant' | 'product';
      ruleKey: string;
      name: string;
    }
  | {
      key: string;
      kind: 'revision';
      flowId: string;
      scheduleId: string;
      name: string;
      cadence: BuildCadence;
      currentAmountCents: number;
      proposedAmountCents: number;
      basis: SyncFlowBasis;
      amountBasis: 'fixed' | 'variable';
    }
  | {
      key: string;
      kind: 'removal';
      flowId: string;
      scheduleId: string;
      name: string;
      cadence: BuildCadence;
      currentAmountCents: number;
      lastReceiptDate: string;
      quietPeriods: number;
    };

/**
 * Normalize the proposal into review rows: proposed flows (with the display
 * names of the rules feeding each), rules routing to existing flows, skip
 * verdicts, then the update-mode diff (revisions, then removals).
 */
export function rowsFromSyncProposal(
  proposal: ReceiptSyncProposal,
): BuildReviewRow[] {
  const sourcesByRef = new Map<number, string[]>();
  for (const rule of proposal.rules) {
    if (rule.newFlowRef === null) continue;
    const list = sourcesByRef.get(rule.newFlowRef);
    if (list) list.push(rule.name);
    else sourcesByRef.set(rule.newFlowRef, [rule.name]);
  }
  return [
    ...proposal.flows.map(
      (flow): BuildReviewRow => ({
        key: `flow:${flow.ref}`,
        kind: 'flow',
        ref: flow.ref,
        name: flow.name,
        cadence: flow.cadence,
        amountBasis: flow.amountBasis,
        amountCents: flow.amountCents,
        basis: flow.basis,
        history: flow.history,
        categoryId: flow.categoryId,
        newCategoryRef: flow.newCategoryRef,
        sources: sourcesByRef.get(flow.ref) ?? [],
      }),
    ),
    ...proposal.rules
      .filter((rule) => rule.existingFlowId !== null)
      .map(
        (rule): BuildReviewRow => ({
          key: `route:${rule.kind}:${rule.key}`,
          kind: 'route',
          ruleKind: rule.kind,
          ruleKey: rule.key,
          name: rule.name,
          existingFlowId: rule.existingFlowId!,
        }),
      ),
    ...proposal.rules
      .filter(
        (rule) => rule.existingFlowId === null && rule.newFlowRef === null,
      )
      .map(
        (rule): BuildReviewRow => ({
          key: `skip:${rule.kind}:${rule.key}`,
          kind: 'skip',
          ruleKind: rule.kind,
          ruleKey: rule.key,
          name: rule.name,
        }),
      ),
    ...proposal.update.amountRevisions.map(
      (revision): BuildReviewRow => ({
        key: `rev:${revision.flowId}`,
        kind: 'revision',
        flowId: revision.flowId,
        scheduleId: revision.scheduleId,
        name: revision.flowName,
        cadence: revision.cadence,
        currentAmountCents: revision.currentAmountCents,
        proposedAmountCents: revision.proposedAmountCents,
        basis: revision.basis,
        amountBasis: 'variable',
      }),
    ),
    ...proposal.update.obsoleteFlows.map(
      (obsolete): BuildReviewRow => ({
        key: `del:${obsolete.flowId}`,
        kind: 'removal',
        flowId: obsolete.flowId,
        scheduleId: obsolete.scheduleId,
        name: obsolete.flowName,
        cadence: obsolete.cadence,
        currentAmountCents: obsolete.currentAmountCents,
        lastReceiptDate: obsolete.lastReceiptDate,
        quietPeriods: obsolete.quietPeriods,
      }),
    ),
  ];
}

/** The placement line for a proposed flow ("where will this live?"). */
export function describePlacement(
  row: Extract<BuildReviewRow, { kind: 'flow' }>,
  proposal: ReceiptSyncProposal,
  categoryNameById: ReadonlyMap<string, string>,
): string {
  if (row.categoryId !== null) {
    const name = categoryNameById.get(row.categoryId);
    return name ? `In your ${name} category.` : 'In an existing category.';
  }
  const appended = proposal.newCategories.find(
    (category) => category.ref === row.newCategoryRef,
  );
  if (!appended) return 'In a new category.';
  const parentName =
    appended.parentCategoryId !== null
      ? categoryNameById.get(appended.parentCategoryId)
      : appended.parentRef !== null
        ? proposal.newCategories.find((c) => c.ref === appended.parentRef)?.name
        : undefined;
  return parentName
    ? `New category: ${parentName} > ${appended.name}.`
    : `New category: ${appended.name}.`;
}

/** The sources line: which merchants/products feed a proposed flow. */
export function describeSources(sources: string[]): string | null {
  if (sources.length === 0) return null;
  if (sources.length === 1) return `From ${sources[0]}.`;
  if (sources.length === 2) return `From ${sources[0]} and ${sources[1]}.`;
  return `From ${sources[0]}, ${sources[1]}, and ${sources.length - 2} more.`;
}

// ---------------------------------------------------------------------------
// Copy (final, app voice; no em dashes, no abbreviations)
// ---------------------------------------------------------------------------

const HELP_TITLE = 'How does syncing from receipts work?';

const FLOWS_INFO =
  'The artificial intelligence chose where each line belongs in your ' +
  'budget. The amounts are not from it: each one is calculated from what ' +
  "you actually paid on your receipts, per occurrence of the line's " +
  'own rhythm. Adjust any amount before you continue.';

const ROUTES_INFO =
  'These stores and products belong in budget lines you already have. ' +
  'Confirming adds their receipts, from now on, to those lines.';

const SKIPS_INFO =
  'One-off purchases that are not worth a recurring budget line. ' +
  'Confirming records that choice so a later sync does not ask about them ' +
  'again. Uncheck one if you want it suggested again later.';

const REVISIONS_INFO =
  'Your receipts since the last sync suggest new amounts for these lines. ' +
  'Each update changes only the amount; the schedule, its timing, and its ' +
  'history stay as they are.';

/** Removing a flow is a real delete, so this must not promise more than the
 * canonical delete keeps. `flow.repository.ts` preserves history and event
 * changes via SET NULL, but `fk_tx_active_item` is ON DELETE CASCADE (kept
 * deliberately in migration 071), so the transactions filed with those past
 * events go with the flow and their history rows can no longer be undone.
 * The same wording is on the Deleting a flow section of the flows help page. */
const REMOVALS_INFO =
  'These lines have a planned amount, but their receipts have stopped for ' +
  'at least two of their own periods. Removing one deletes the budget line ' +
  'itself. The category stays, and your history rows stay with the amounts ' +
  'they were resolved at, but the transactions filed with those past events ' +
  'go with the line, so a row keeps its total and loses the detail behind ' +
  'it, and those rows can no longer be undone. A later sync will suggest ' +
  'the line again if you start buying there again.';

const PAYING_ACCOUNT_INFO =
  'Every budget line is paid from one account. Pick an existing account ' +
  'or create a manual one. You can change accounts in Setup at any time.';

const ACCOUNT_NAME_INFO =
  'A name for the manual account these amounts are paid from, for example ' +
  'Everyday Checking.';

const STARTING_BALANCE_INFO =
  'The balance this account holds right now. An estimate is fine; you can ' +
  'correct it in Setup at any time.';

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface BuildReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The budget the proposal belongs to. */
  budgetId: string;
  /** The fetched proposal payload; the consumer owns loading it. */
  proposal: ReceiptSyncProposal;
  /** Called with the apply result after a successful apply, before close. */
  onApplied?: (result: ApplyReceiptSyncProposalResult) => void;
}

interface RowEditState {
  checked: boolean;
  amountText: string;
}

type Step = 'rows' | 'account';

const BuildReviewModal: React.FC<BuildReviewModalProps> = ({
  isOpen,
  onClose,
  budgetId,
  proposal,
  onApplied,
}) => {
  const { budgetTrackerService } = useApp();
  const { requestOrThrow } = useApiRequest();

  const [rows, setRows] = useState<BuildReviewRow[]>([]);
  const [rowStates, setRowStates] = useState<Record<string, RowEditState>>({});
  const [step, setStep] = useState<Step>('rows');
  const [currency, setCurrency] = useState('USD');

  // Display-name maps for placements and route targets. Cosmetic: a failed
  // load falls back to generic copy, never blocks the review.
  const [categoryNames, setCategoryNames] = useState<Map<string, string>>(
    new Map(),
  );
  const [flowNames, setFlowNames] = useState<Map<string, string>>(new Map());

  // Paying-account step. accountChoice: '' (nothing picked yet), 'new', or
  // an existing account id. Nothing is preselected: the account is an
  // explicit choice, never inferred.
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [accountsError, setAccountsError] = useState(false);
  const [accountChoice, setAccountChoice] = useState('');
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountNameTouched, setNewAccountNameTouched] = useState(false);
  const [newAccountBalanceText, setNewAccountBalanceText] = useState('');

  // Stale-response guard: only the latest load may publish (an old response
  // must never clobber a retry's result).
  const accountsSeqRef = useRef(0);

  const loadAccounts = useCallback(async () => {
    const seq = ++accountsSeqRef.current;
    setAccountsError(false);
    setAccounts(null);
    try {
      const list = await budgetTrackerService.getAccounts(budgetId);
      if (seq !== accountsSeqRef.current) return;
      setAccounts(list);
      if (list.length === 0) {
        // With no accounts, creating one is the only path; the user still
        // confirms explicitly by naming it.
        setAccountChoice('new');
      }
    } catch {
      if (seq !== accountsSeqRef.current) return;
      setAccounts(null);
      setAccountsError(true);
    }
  }, [budgetId, budgetTrackerService]);

  const loadNames = useCallback(async () => {
    const seq = accountsSeqRef.current;
    const [categories, flows] = await Promise.all([
      budgetTrackerService.getCategories(budgetId).catch(() => []),
      budgetTrackerService.getFlows(budgetId).catch(() => []),
    ]);
    if (seq !== accountsSeqRef.current) return;
    setCategoryNames(new Map(categories.map((c) => [c.id, c.nm])));
    setFlowNames(new Map(flows.map((f) => [f.id, f.nm])));
  }, [budgetId, budgetTrackerService]);

  // Initialize ONCE per open from a snapshot of the proposal, so a consumer
  // refetch mid-review can never wipe the user's edits. The apply route
  // re-verifies everything server side against current state.
  const openedRef = useRef(false);
  useEffect(() => {
    if (!isOpen) {
      openedRef.current = false;
      return;
    }
    if (openedRef.current) return;
    openedRef.current = true;

    const nextRows = rowsFromSyncProposal(proposal);
    setRows(nextRows);
    setRowStates(
      Object.fromEntries(
        nextRows.map((row) => [
          row.key,
          {
            // Removals are the one destructive suggestion: opt-in, never
            // pre-checked. Everything else starts checked.
            checked: row.kind !== 'removal',
            amountText: NumberUtils.formatCurrency(
              row.kind === 'flow'
                ? row.amountCents
                : row.kind === 'revision'
                  ? row.proposedAmountCents
                  : row.kind === 'removal'
                    ? row.currentAmountCents
                    : 0,
              proposal.cur,
            ),
          },
        ]),
      ),
    );
    setCurrency(proposal.cur);
    setStep('rows');
    setAccountChoice('');
    setNewAccountName('');
    setNewAccountNameTouched(false);
    setNewAccountBalanceText(NumberUtils.formatCurrency(0, proposal.cur));
    void loadAccounts();
    void loadNames();
  }, [isOpen, proposal, loadAccounts, loadNames]);

  // ---- derived validity ---------------------------------------------------

  const centsByKey = useMemo(() => {
    const map: Record<string, number | null> = {};
    for (const row of rows) {
      // Only flow and revision rows carry an editable amount.
      if (row.kind !== 'flow' && row.kind !== 'revision') continue;
      map[row.key] = amountCentsFromText(
        rowStates[row.key]?.amountText ?? '',
        currency,
      );
    }
    return map;
  }, [rows, rowStates, currency]);

  const selectedRows = useMemo(
    () => rows.filter((row) => rowStates[row.key]?.checked),
    [rows, rowStates],
  );
  const needsAccount = selectedRows.some((row) => row.kind === 'flow');
  const amountsValid =
    selectedRows.length > 0 &&
    selectedRows.every((row) => {
      if (row.kind !== 'flow' && row.kind !== 'revision') return true;
      const cents = centsByKey[row.key];
      return cents !== null && cents !== undefined && cents > 0;
    });

  const newBalanceCents = amountCentsFromText(newAccountBalanceText, currency);
  const accountResolved =
    !needsAccount ||
    (accountChoice === 'new'
      ? newAccountName.trim().length > 0 && newBalanceCents !== null
      : accountChoice !== '');

  // ---- handlers -----------------------------------------------------------

  const setRowChecked = (key: string, checked: boolean) => {
    setRowStates((prev) => ({ ...prev, [key]: { ...prev[key], checked } }));
  };

  const setRowAmount = (key: string, amountText: string) => {
    setRowStates((prev) => ({ ...prev, [key]: { ...prev[key], amountText } }));
  };

  const buildRequest = (): ApplyReceiptSyncProposalRequest => {
    const confirmedFlowRefs = new Set(
      selectedRows
        .filter(
          (row): row is Extract<BuildReviewRow, { kind: 'flow' }> =>
            row.kind === 'flow',
        )
        .map((row) => row.ref),
    );
    // A confirmed flow implies the rules that feed it (the server refuses a
    // flow with no rule); a checked route/skip row is its own confirmation.
    const rules: ApplyReceiptSyncProposalRequest['rules'] = [];
    for (const rule of proposal.rules) {
      if (rule.newFlowRef !== null) {
        if (confirmedFlowRefs.has(rule.newFlowRef)) {
          rules.push({ kind: rule.kind, key: rule.key });
        }
        continue;
      }
      const key =
        rule.existingFlowId !== null
          ? `route:${rule.kind}:${rule.key}`
          : `skip:${rule.kind}:${rule.key}`;
      if (rowStates[key]?.checked) {
        rules.push({ kind: rule.kind, key: rule.key });
      }
    }
    return {
      residueHash: proposal.residueHash,
      flows: selectedRows
        .filter(
          (row): row is Extract<BuildReviewRow, { kind: 'flow' }> =>
            row.kind === 'flow',
        )
        .map((row) => ({
          ref: row.ref,
          amountCents: centsByKey[row.key] ?? 0,
        })),
      rules,
      revisions: selectedRows
        .filter(
          (row): row is Extract<BuildReviewRow, { kind: 'revision' }> =>
            row.kind === 'revision',
        )
        .map((row) => ({
          flowId: row.flowId,
          scheduleId: row.scheduleId,
          amountCents: centsByKey[row.key] ?? 0,
        })),
      removals: selectedRows
        .filter(
          (row): row is Extract<BuildReviewRow, { kind: 'removal' }> =>
            row.kind === 'removal',
        )
        .map((row) => ({ flowId: row.flowId, scheduleId: row.scheduleId })),
      ...(needsAccount && {
        account:
          accountChoice === 'new'
            ? {
                kind: 'new' as const,
                nm: newAccountName.trim(),
                balCents: newBalanceCents ?? 0,
              }
            : { kind: 'existing' as const, id: accountChoice },
      }),
    };
  };

  // StandardModalLayout wraps this with its spinner + error toast; errors
  // propagate (no local try/catch, per the modal rules).
  const handleApply = async () => {
    const result = await requestOrThrow(
      (opts) =>
        receiptApiService.applySyncProposal(budgetId, buildRequest(), opts),
      {
        context: 'apply the sync review',
        awaitSSEConfirmation: true,
        showErrorToast: false,
      },
    );
    onApplied?.(result);
    onClose();
  };

  // ---- render -------------------------------------------------------------

  const flowRows = rows.filter((row) => row.kind === 'flow');
  const routeRows = rows.filter((row) => row.kind === 'route');
  const skipRows = rows.filter((row) => row.kind === 'skip');
  const revisionRows = rows.filter((row) => row.kind === 'revision');
  const removalRows = rows.filter((row) => row.kind === 'removal');

  const renderAmountRow = (
    row: Extract<BuildReviewRow, { kind: 'flow' | 'revision' }>,
  ) => {
    const state = rowStates[row.key];
    if (!state) return null;
    const historyLine =
      row.kind === 'flow'
        ? describeHistoryPreview(row.cadence, row.history)
        : null;
    const sourcesLine =
      row.kind === 'flow' ? describeSources(row.sources) : null;
    return (
      <IonItem key={row.key} lines="none" className="build-review__row">
        <EBCheckbox
          slot="start"
          checked={state.checked}
          onIonChange={(e) => setRowChecked(row.key, e.detail.checked)}
          aria-label={`Include ${row.name}`}
          data-testid={`build-row-check-${row.key}`}
        />
        <div className="build-review__row-body">
          <div className="build-review__row-main">
            <span className="build-review__row-name">{row.name}</span>
            <div className="build-review__row-amount">
              <CurrencyInput
                value={state.amountText}
                currency={currency}
                disabled={!state.checked}
                aria-label={`Amount for ${row.name}`}
                data-testid={`build-row-amount-${row.key}`}
                onIonChange={(e) => setRowAmount(row.key, e.detail.value)}
              />
              <span
                className="build-review__row-cadence"
                data-testid={`build-row-cadence-${row.key}`}
              >
                {cadenceEveryLabel(row.cadence)}
              </span>
            </div>
          </div>
          {row.kind === 'flow' && (
            <span className="build-review__row-placement">
              {describePlacement(row, proposal, categoryNames)}
            </span>
          )}
          {sourcesLine && (
            <span className="build-review__row-sources">{sourcesLine}</span>
          )}
          {row.kind === 'revision' && (
            <span className="build-review__row-current">
              Currently{' '}
              {NumberUtils.formatCurrency(row.currentAmountCents, currency)}{' '}
              {cadenceEveryLabel(row.cadence)}.
            </span>
          )}
          <span className="build-review__row-basis">
            {describeSyncBasis(row.cadence, row.amountBasis, row.basis)}
          </span>
          {historyLine && (
            <span
              className="build-review__row-history"
              data-testid={`build-row-history-${row.key}`}
            >
              {historyLine}
            </span>
          )}
        </div>
      </IonItem>
    );
  };

  const renderRouteRow = (row: Extract<BuildReviewRow, { kind: 'route' }>) => {
    const state = rowStates[row.key];
    if (!state) return null;
    const flowName = flowNames.get(row.existingFlowId);
    return (
      <IonItem key={row.key} lines="none" className="build-review__row">
        <EBCheckbox
          slot="start"
          checked={state.checked}
          onIonChange={(e) => setRowChecked(row.key, e.detail.checked)}
          aria-label={`Include ${row.name}`}
          data-testid={`build-row-check-${row.key}`}
        />
        <div className="build-review__row-body">
          <div className="build-review__row-main">
            <span className="build-review__row-name">{row.name}</span>
          </div>
          <span className="build-review__row-basis">
            {flowName
              ? `Adds its receipts to your ${flowName} line.`
              : 'Adds its receipts to an existing budget line.'}
          </span>
        </div>
      </IonItem>
    );
  };

  const renderSkipRow = (row: Extract<BuildReviewRow, { kind: 'skip' }>) => {
    const state = rowStates[row.key];
    if (!state) return null;
    return (
      <IonItem key={row.key} lines="none" className="build-review__row">
        <EBCheckbox
          slot="start"
          checked={state.checked}
          onIonChange={(e) => setRowChecked(row.key, e.detail.checked)}
          aria-label={`Do not budget ${row.name}`}
          data-testid={`build-row-check-${row.key}`}
        />
        <div className="build-review__row-body">
          <div className="build-review__row-main">
            <span className="build-review__row-name">{row.name}</span>
          </div>
          <span className="build-review__row-basis">
            Looks like a one-off. It will not be budgeted or asked about again.
          </span>
        </div>
      </IonItem>
    );
  };

  const renderRemovalRow = (
    row: Extract<BuildReviewRow, { kind: 'removal' }>,
  ) => {
    const state = rowStates[row.key];
    if (!state) return null;
    return (
      <IonItem key={row.key} lines="none" className="build-review__row">
        <EBCheckbox
          slot="start"
          checked={state.checked}
          onIonChange={(e) => setRowChecked(row.key, e.detail.checked)}
          aria-label={`Remove ${row.name}`}
          data-testid={`build-row-check-${row.key}`}
        />
        <div className="build-review__row-body">
          <div className="build-review__row-main">
            <span className="build-review__row-name">{row.name}</span>
            <span
              className="build-review__row-removed-amount"
              data-testid={`build-row-amount-${row.key}`}
            >
              {NumberUtils.formatCurrency(row.currentAmountCents, currency)}{' '}
              {cadenceEveryLabel(row.cadence)}
            </span>
          </div>
          <span className="build-review__row-basis">
            {describeQuietPeriods(
              row.cadence,
              row.quietPeriods,
              row.lastReceiptDate,
            )}
          </span>
        </div>
      </IonItem>
    );
  };

  const rowsStep = (
    <>
      <HelpAccordion title={HELP_TITLE}>
        <p style={{ margin: '0 0 8px 0' }}>
          The app sends the stores and products from your new receipts to an
          artificial intelligence model, which suggests where each belongs in
          your budget. The amounts are never from the model: each one is
          calculated from what you actually paid on your receipts.
        </p>
        <p style={{ margin: '0 0 8px 0' }}>
          Sync whenever you like. Each time, it proposes what is missing,
          updates amounts that have drifted, and points out lines your receipts
          no longer show. You confirm every change; nothing is applied
          unconfirmed.
        </p>
        <p style={{ margin: 0 }}>
          A sync with new receipts uses up to {RECEIPT_SYNC_EST_CREDITS} AI
          credits. Reviewing and applying this proposal costs nothing, and
          syncing again with nothing new is free.
        </p>
      </HelpAccordion>
      {rows.length === 0 ? (
        <div
          className="build-review__uptodate"
          data-testid="build-review-empty"
        >
          <Icon
            ionIcon={checkmarkCircleOutline}
            size="2.5rem"
            color="var(--ion-color-success)"
          />
          <h3>Your budget matches your receipts</h3>
          <p>
            Nothing to change right now. Scan more receipts and sync again
            whenever you like.
          </p>
        </div>
      ) : (
        <>
          <p className="build-review__intro">
            Your receipts propose these changes. Uncheck anything you do not
            want and adjust any amount. Nothing changes until you confirm.
          </p>
          {flowRows.length > 0 && (
            <>
              <FieldLabel label="New Budget Lines" info={FLOWS_INFO} stacked />
              <IonList inset={true} lines="none" className="build-review__list">
                {flowRows.map((row) =>
                  renderAmountRow(
                    row as Extract<BuildReviewRow, { kind: 'flow' }>,
                  ),
                )}
              </IonList>
            </>
          )}
          {routeRows.length > 0 && (
            <>
              <FieldLabel
                label="Adding to Existing Lines"
                info={ROUTES_INFO}
                stacked
              />
              <IonList inset={true} lines="none" className="build-review__list">
                {routeRows.map((row) =>
                  renderRouteRow(
                    row as Extract<BuildReviewRow, { kind: 'route' }>,
                  ),
                )}
              </IonList>
            </>
          )}
          {skipRows.length > 0 && (
            <>
              <FieldLabel label="Not Budgeted" info={SKIPS_INFO} stacked />
              <IonList inset={true} lines="none" className="build-review__list">
                {skipRows.map((row) =>
                  renderSkipRow(
                    row as Extract<BuildReviewRow, { kind: 'skip' }>,
                  ),
                )}
              </IonList>
            </>
          )}
          {revisionRows.length > 0 && (
            <>
              <FieldLabel
                label="Amount Updates"
                info={REVISIONS_INFO}
                stacked
              />
              <IonList inset={true} lines="none" className="build-review__list">
                {revisionRows.map((row) =>
                  renderAmountRow(
                    row as Extract<BuildReviewRow, { kind: 'revision' }>,
                  ),
                )}
              </IonList>
            </>
          )}
          {removalRows.length > 0 && (
            <>
              <FieldLabel
                label="No Longer in Your Receipts"
                info={REMOVALS_INFO}
                stacked
              />
              <IonList inset={true} lines="none" className="build-review__list">
                {removalRows.map((row) =>
                  renderRemovalRow(
                    row as Extract<BuildReviewRow, { kind: 'removal' }>,
                  ),
                )}
              </IonList>
            </>
          )}
        </>
      )}
    </>
  );

  const accountStep = (
    <>
      <FieldLabel
        label="Paying Account"
        required
        info={PAYING_ACCOUNT_INFO}
        stacked
      />
      <p className="build-review__intro">
        Choose the account these amounts are paid from.
      </p>
      {accountsError ? (
        <div className="build-review__note" data-testid="build-accounts-error">
          <p>Your accounts could not be loaded.</p>
          <IonButton
            size="small"
            fill="outline"
            onClick={() => void loadAccounts()}
            data-testid="build-accounts-retry"
          >
            Try Again
          </IonButton>
        </div>
      ) : accounts === null ? (
        <DelayedSpinner />
      ) : (
        <>
          {accounts.length > 0 && (
            <IonList inset={true} lines="none" className="build-review__list">
              <IonRadioGroup
                value={accountChoice}
                onIonChange={(e) => setAccountChoice(e.detail.value)}
              >
                {accounts.map((account) => (
                  <IonItem
                    key={account.id}
                    lines="none"
                    className="build-review__account-row"
                  >
                    <IonRadio
                      value={account.id}
                      labelPlacement="end"
                      justify="start"
                      aria-label={`Pay from ${account.nm}`}
                      data-testid={`build-account-${account.id}`}
                    >
                      <span className="build-review__account-name">
                        {account.nm}
                      </span>
                      <span className="build-review__account-balance">
                        {NumberUtils.formatCurrency(account.bal, currency)}
                      </span>
                    </IonRadio>
                  </IonItem>
                ))}
                <IonItem lines="none" className="build-review__account-row">
                  <IonRadio
                    value="new"
                    labelPlacement="end"
                    justify="start"
                    aria-label="Create a new account"
                    data-testid="build-account-new"
                  >
                    <span className="build-review__account-name">
                      New account
                    </span>
                  </IonRadio>
                </IonItem>
              </IonRadioGroup>
            </IonList>
          )}
          {accountChoice === 'new' && (
            <IonList inset={true} lines="none" className="build-review__list">
              <IonItem lines="none">
                <div className="build-review__field">
                  <FieldLabel
                    label="Account Name"
                    required
                    info={ACCOUNT_NAME_INFO}
                  />
                  <IonInput
                    className="no-underline"
                    value={newAccountName}
                    maxlength={50}
                    placeholder="Enter account name"
                    aria-label="Account name"
                    data-testid="build-account-name"
                    autocorrect="off"
                    autocapitalize="words"
                    onIonInput={(e) => {
                      setNewAccountName(e.detail.value?.slice(0, 50) ?? '');
                      setNewAccountNameTouched(true);
                    }}
                  />
                  <FormError
                    message="Required"
                    show={
                      newAccountNameTouched &&
                      newAccountName.trim().length === 0
                    }
                  />
                </div>
              </IonItem>
              <IonItem lines="none">
                <div className="build-review__field">
                  <FieldLabel
                    label="Starting Balance"
                    required
                    info={STARTING_BALANCE_INFO}
                  />
                  <CurrencyInput
                    value={newAccountBalanceText}
                    currency={currency}
                    aria-label="Starting balance"
                    data-testid="build-account-balance"
                    onIonChange={(e) =>
                      setNewAccountBalanceText(e.detail.value)
                    }
                  />
                </div>
              </IonItem>
            </IonList>
          )}
        </>
      )}
    </>
  );

  const showSave = !needsAccount || step === 'account';

  return (
    <StandardModalLayout
      title={flowRows.length > 0 ? 'Build from Receipts' : 'Sync from Receipts'}
      isOpen={isOpen}
      onClose={onClose}
      className="build-review-modal"
      onSave={handleApply}
      hideSave={!showSave}
      saveDisabled={!amountsValid || !accountResolved}
      onNext={
        needsAccount && step === 'rows' ? () => setStep('account') : undefined
      }
      nextDisabled={!amountsValid}
      onBack={step === 'account' ? () => setStep('rows') : undefined}
    >
      <div className="build-review">
        {step === 'rows' ? rowsStep : accountStep}
      </div>
    </StandardModalLayout>
  );
};

export default BuildReviewModal;
