/**
 * BuildReviewModal - the Build review flow (receipt-first workflow, D10).
 *
 * Turns the deterministic budget proposal (GET .../receipts/budget-proposal)
 * into confirmed structure: proposed categories as checkable rows with
 * editable monthly amounts and per-row basis disclosure, one explicit
 * paying-account step (pick an existing account or create a manual one; the
 * account is never inferred), then ONE apply call
 * (POST .../receipts/budget-proposal/apply) through `requestOrThrow` with SSE
 * confirmation. Nothing is created without confirmation.
 *
 * Two modes from one payload:
 * - state 'ready': the initial build (proposal.proposals rows).
 * - state 'built': update mode (proposal.update rows: new categories plus
 *   amount revisions; revisions never need the account step).
 *
 * Used from Setup's build card and the Receipts journey card (slices 7/8).
 * The Create Budget dialog's "From Receipts" source never opens it: that
 * source only creates the container (D5). The consumer owns fetching the
 * proposal; this component reviews a consistent snapshot taken when it
 * opens (the server re-verifies everything at apply).
 *
 * Amounts are integer cents end to end (D11): text parses through
 * `NumberUtils.currencyToMinorUnits` and only formatted display strings ever
 * show dollars.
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
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import CurrencyInput from '@/core/components/CurrencyInput';
import { EBCheckbox } from '@/core/components/EBCheckbox';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import FormError from '@/core/components/FormError';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { receiptApiService } from '../services/ReceiptApiService';
import { recordBuildReviewSeen } from '../utils/buildReviewMarkers';
import { describeSpan } from '../utils/spanCopy';
import type { Account } from '@my-eb-app/shared/types/budget-tracker';
import type {
  ApplyProposalCategorySelection,
  ApplyProposalRevisionSelection,
  ApplyReceiptBudgetProposalRequest,
  ApplyReceiptBudgetProposalResult,
  ProposalBasis,
  ReceiptBudgetProposal,
} from '@my-eb-app/shared/schemas/budget-tracker';
import './BuildReviewModal.scss';

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

/** One reviewable row, normalized from either payload mode. */
export type BuildReviewRow =
  | {
      key: string;
      kind: 'category';
      dept: string;
      name: string;
      proposedAmountCents: number;
      basis: ProposalBasis;
    }
  | {
      key: string;
      kind: 'revision';
      flowId: string;
      scheduleId: string;
      name: string;
      currentAmountCents: number;
      proposedAmountCents: number;
      basis: ProposalBasis;
    };

/**
 * Normalize the proposal payload into review rows. 'ready' carries the
 * initial build; 'built' carries the update diff (new categories first,
 * then amount revisions). 'collecting' has nothing to review.
 */
export function rowsFromProposal(
  proposal: ReceiptBudgetProposal,
): BuildReviewRow[] {
  if (proposal.state === 'ready') {
    return proposal.proposals.map((p) => ({
      key: `cat:${p.dept}`,
      kind: 'category',
      dept: p.dept,
      name: p.name,
      proposedAmountCents: p.amountCents,
      basis: p.basis,
    }));
  }
  if (proposal.state === 'built' && proposal.update) {
    return [
      ...proposal.update.newCategories.map(
        (p): BuildReviewRow => ({
          key: `cat:${p.dept}`,
          kind: 'category',
          dept: p.dept,
          name: p.name,
          proposedAmountCents: p.amountCents,
          basis: p.basis,
        }),
      ),
      ...proposal.update.amountRevisions.map(
        (r): BuildReviewRow => ({
          key: `rev:${r.flowId}`,
          kind: 'revision',
          flowId: r.flowId,
          scheduleId: r.scheduleId,
          name: r.categoryName,
          currentAmountCents: r.currentAmountCents,
          proposedAmountCents: r.proposedAmountCents,
          basis: r.basis,
        }),
      ),
    ];
  }
  return [];
}

/**
 * The per-row basis disclosure (D9): every amount says what fed it, and an
 * early estimate says so (same honesty pattern as the savings annualization).
 */
export function describeBasisLine(basis: ProposalBasis): string {
  const receipts = `${basis.receipts} receipt${basis.receipts === 1 ? '' : 's'}`;
  if (basis.method === 'median') {
    return `From ${receipts} across ${basis.months} full month${
      basis.months === 1 ? '' : 's'
    }. The amount is the middle month.`;
  }
  return `Early estimate from ${receipts} across ${describeSpan(basis.spanDays)}.`;
}

/**
 * Parse a currency text field to integer cents, or null when empty/invalid.
 * All validation flows through the shared NumberUtils (no hand-rolled money
 * math, D11).
 */
export function amountCentsFromText(
  text: string,
  currency: string,
): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    if (NumberUtils.validateCurrency(trimmed, currency)) return null;
    return NumberUtils.currencyToMinorUnits(trimmed, currency);
  } catch {
    // An unknown currency code (a malformed payload) must read as "not a
    // valid amount", never crash the validity computation.
    return null;
  }
}

// ---------------------------------------------------------------------------
// Copy (final, app voice; no em dashes, no abbreviations)
// ---------------------------------------------------------------------------

const AMOUNTS_INFO =
  'Each amount is calculated from the receipts you have scanned, added up ' +
  'by department and scaled to a month. It is a starting point: adjust any ' +
  'amount before you continue. No artificial intelligence is involved.';

const REVISIONS_INFO =
  'Your receipts since the last build suggest new monthly amounts for ' +
  'these categories. Each update changes only the amount; the schedule, ' +
  'its timing, and its history stay as they are.';

const PAYING_ACCOUNT_INFO =
  'Every monthly amount is paid from one account. Pick an existing account ' +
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
  /** The budget the proposal belongs to (receipts never move, D1). */
  budgetId: string;
  /** The fetched proposal payload; the consumer owns loading it. */
  proposal: ReceiptBudgetProposal;
  /** Called with the apply result after a successful apply, before close. */
  onApplied?: (result: ApplyReceiptBudgetProposalResult) => void;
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
  const [isUpdateMode, setIsUpdateMode] = useState(false);
  const [currency, setCurrency] = useState('USD');

  // Paying-account step (D10). accountChoice: '' (nothing picked yet),
  // 'new', or an existing account id. Nothing is preselected: the account
  // is an explicit choice, never inferred.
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

    // D6 last-reviewed marker: opening the review (from ANY surface) is the
    // "last build/review" moment Setup's change badge measures against.
    recordBuildReviewSeen(budgetId, proposal.progress.receipts);

    const nextRows = rowsFromProposal(proposal);
    setRows(nextRows);
    setRowStates(
      Object.fromEntries(
        nextRows.map((row) => [
          row.key,
          {
            checked: true,
            amountText: NumberUtils.formatCurrency(
              row.proposedAmountCents,
              proposal.cur,
            ),
          },
        ]),
      ),
    );
    setIsUpdateMode(proposal.state === 'built');
    setCurrency(proposal.cur);
    setStep('rows');
    setAccountChoice('');
    setNewAccountName('');
    setNewAccountNameTouched(false);
    setNewAccountBalanceText(NumberUtils.formatCurrency(0, proposal.cur));
    void loadAccounts();
  }, [isOpen, proposal, loadAccounts]);

  // ---- derived validity ---------------------------------------------------

  const centsByKey = useMemo(() => {
    const map: Record<string, number | null> = {};
    for (const row of rows) {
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
  const needsAccount = selectedRows.some((row) => row.kind === 'category');
  const amountsValid =
    selectedRows.length > 0 &&
    selectedRows.every((row) => {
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

  const buildRequest = (): ApplyReceiptBudgetProposalRequest => {
    const selections = selectedRows.map(
      (
        row,
      ): ApplyProposalCategorySelection | ApplyProposalRevisionSelection => {
        const amountCents = centsByKey[row.key] ?? 0;
        return row.kind === 'category'
          ? { kind: 'category', dept: row.dept, amountCents }
          : {
              kind: 'revision',
              flowId: row.flowId,
              scheduleId: row.scheduleId,
              amountCents,
            };
      },
    );
    return {
      selections,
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
        receiptApiService.applyBudgetProposal(budgetId, buildRequest(), opts),
      {
        context: isUpdateMode
          ? 'update the budget from receipts'
          : 'build the budget from receipts',
        awaitSSEConfirmation: true,
        showErrorToast: false,
      },
    );
    onApplied?.(result);
    onClose();
  };

  // ---- render -------------------------------------------------------------

  const categoryRows = rows.filter((row) => row.kind === 'category');
  const revisionRows = rows.filter((row) => row.kind === 'revision');

  const renderRow = (row: BuildReviewRow) => {
    const state = rowStates[row.key];
    if (!state) return null;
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
                aria-label={`Monthly amount for ${row.name}`}
                data-testid={`build-row-amount-${row.key}`}
                onIonChange={(e) => setRowAmount(row.key, e.detail.value)}
              />
            </div>
          </div>
          {row.kind === 'revision' && (
            <span className="build-review__row-current">
              Currently{' '}
              {NumberUtils.formatCurrency(row.currentAmountCents, currency)}{' '}
              each month.
            </span>
          )}
          <span className="build-review__row-basis">
            {describeBasisLine(row.basis)}
          </span>
        </div>
      </IonItem>
    );
  };

  const rowsStep = (
    <>
      <p className="build-review__intro">
        {isUpdateMode
          ? 'Your receipts suggest these updates to your budget. Uncheck anything you do not want. Nothing changes until you confirm.'
          : 'Your receipts propose this monthly budget. Uncheck anything you do not want and adjust any amount. Nothing is created until you confirm.'}
      </p>
      {rows.length === 0 ? (
        <p className="build-review__note" data-testid="build-review-empty">
          Nothing to review right now. Keep scanning receipts and check back.
        </p>
      ) : (
        <>
          {categoryRows.length > 0 && (
            <>
              <FieldLabel
                label={isUpdateMode ? 'New Categories' : 'Proposed Categories'}
                info={AMOUNTS_INFO}
                stacked
              />
              <IonList inset={true} lines="none" className="build-review__list">
                {categoryRows.map(renderRow)}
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
                {revisionRows.map(renderRow)}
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
        Choose the account these monthly amounts are paid from.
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
      title={isUpdateMode ? 'Update from Receipts' : 'Build from Receipts'}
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
