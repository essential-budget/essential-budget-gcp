/**
 * Compare Budget first occurrences (R004)
 *
 * Lists bank transactions seen exactly once in the analysis window, so the
 * user can decide whether each is a one-off or the first charge of something
 * that will repeat. Plaid only promotes a charge to a recurring stream after
 * it repeats, so without this list a new bill is invisible until its second
 * or third payment.
 *
 * "Seen once" needs an identity per transaction, and the stored `description`
 * is not one: for a person-to-person payment it carries a reference number
 * that differs on every payment. The identity comes from the fields the sync
 * keeps since migration 156 (merchant, counterparties, payee/payer).
 *
 * NOTE: tuning code, like `compare-budget.deterministic.ts` (plan §4.5):
 * one named function per rule, every threshold a named constant, and
 * comments that say WHY a rule exists.
 */

import {
  MAX_FIRST_OCCURRENCES,
  FIRST_OCCURRENCE_WINDOW_DAYS,
  type AnalysisFirstOccurrence,
} from '@my-eb-app/shared';
// Function-level import cycle with compare-budget.deterministic (it calls
// computeFirstOccurrences from its orchestrator): safe, because neither
// module uses the other's bindings at load time, only inside functions.
import {
  normalizeMerchantString,
  meetsMinimumSignalLength,
  findExistingFlowForTransaction,
  type CompareBudgetFlow,
  type PlaidAnalysisStream,
} from './compare-budget.deterministic';
import type { PlaidAnalysisTransaction } from './plaid-budget.helpers';

// ============================================================================
// Constants
// ============================================================================

/**
 * A key seen this many times in the window is a candidate. Exactly one: two
 * sightings is either a repeat Plaid will soon promote to a stream, or a
 * frequent one-off merchant (a grocery store) that is not a bill. Counted
 * across every linked account, covered or not (F2).
 */
export const FIRST_OCCURRENCE_COUNT = 1;

/**
 * Counterparty types, as Plaid's CounterpartyType names them, grouped by the
 * key rule that reads them. Plaid has no "person" type: a person is the
 * payee/payer of a payment made through a payment app or a bank.
 */
const PAYMENT_APP_TYPE = 'payment_app';
/**
 * Rule 1's channel, most specific first. A Zelle payment often lists the
 * sending bank before the app, and keying it by the bank would both split
 * one payee across two keys and make it look like a bank transfer.
 */
const PAYMENT_CHANNEL_PREFERENCE = [PAYMENT_APP_TYPE, 'financial_institution'];
const MERCHANT_COUNTERPARTY_TYPES = new Set([
  'merchant',
  'marketplace',
  'payment_terminal',
]);
const INCOME_SOURCE_TYPE = 'income_source';

/** Plaid personal_finance_category.primary values the exclusions read. */
const LOAN_PAYMENTS_CATEGORY = 'LOAN_PAYMENTS';
const TRANSFER_CATEGORIES = new Set(['TRANSFER_IN', 'TRANSFER_OUT']);

// ============================================================================
// Types
// ============================================================================

/** Which key rule produced an identity; the exclusions read it. */
export type IdentitySource =
  | 'payment_person' // rule 1: payment app/bank + payee or payer
  | 'merchant_name' // rule 2
  | 'merchant_counterparty' // rule 3, merchant/marketplace/terminal
  | 'income_source' // rule 3, income only
  | 'payment_app'; // rule 4: the app alone (F1)

export interface TransactionIdentity {
  /** Normalized grouping key. Payment-to-person keys are `APP|PERSON`. */
  key: string;
  /** The name as Plaid sent it (trimmed), used for the suggested flow name. */
  displayName: string;
  source: IdentitySource;
  /**
   * True when any counterparty on the row is a payment_app, whichever rule
   * produced the key: a Venmo row keyed by merchant_name "Venmo" is still a
   * payment through an app, not a bank transfer or a store refund.
   */
  viaPaymentApp: boolean;
}

// ============================================================================
// Identity key
// ============================================================================

/** Income is money in: stored amounts keep the app's sign (positive = in). */
function isIncome(tx: PlaidAnalysisTransaction): boolean {
  return tx.amount > 0;
}

/** Trimmed name when it clears the 3-character signal floor, else null. */
function usableName(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return meetsMinimumSignalLength(normalizeMerchantString(trimmed))
    ? trimmed
    : null;
}

/** Any counterparty on the row is a payment app (see `viaPaymentApp`). */
function hasPaymentAppCounterparty(tx: PlaidAnalysisTransaction): boolean {
  return tx.counterparties.some((c) => c.type === PAYMENT_APP_TYPE);
}

/** The usable payment-channel name, a payment app before a bank. */
function paymentChannelName(tx: PlaidAnalysisTransaction): string | null {
  for (const type of PAYMENT_CHANNEL_PREFERENCE) {
    for (const c of tx.counterparties) {
      const name = c.type === type ? usableName(c.name) : null;
      if (name) return name;
    }
  }
  return null;
}

/**
 * Rule 1: a payment made through a payment app or a bank to (or from) a
 * named person. Keyed by app AND person, so a second Zelle to a different
 * person is a different key and does not hide the first.
 */
function personPaymentIdentity(
  tx: PlaidAnalysisTransaction,
): TransactionIdentity | null {
  const channelName = paymentChannelName(tx);
  const person = usableName(isIncome(tx) ? tx.paymentPayer : tx.paymentPayee);
  if (!channelName || !person) return null;
  return {
    key: `${normalizeMerchantString(channelName)}|${normalizeMerchantString(person)}`,
    displayName: person,
    source: 'payment_person',
    viaPaymentApp: hasPaymentAppCounterparty(tx),
  };
}

/** Rule 2: Plaid's cleaned merchant name. */
function merchantNameIdentity(
  tx: PlaidAnalysisTransaction,
): TransactionIdentity | null {
  const merchant = usableName(tx.merchantName);
  if (!merchant) return null;
  return {
    key: normalizeMerchantString(merchant),
    displayName: merchant,
    source: 'merchant_name',
    viaPaymentApp: hasPaymentAppCounterparty(tx),
  };
}

/**
 * Rule 3: the first merchant-like counterparty, or for income the first
 * income source (a payroll provider with no merchant_name, review F-11).
 */
function counterpartyIdentity(
  tx: PlaidAnalysisTransaction,
): TransactionIdentity | null {
  const income = isIncome(tx);
  for (const c of tx.counterparties) {
    const isMerchant = MERCHANT_COUNTERPARTY_TYPES.has(c.type);
    const isIncomeSource = income && c.type === INCOME_SOURCE_TYPE;
    if (!isMerchant && !isIncomeSource) continue;
    const name = usableName(c.name);
    if (!name) continue;
    return {
      key: normalizeMerchantString(name),
      displayName: name,
      source: isMerchant ? 'merchant_counterparty' : 'income_source',
      viaPaymentApp: hasPaymentAppCounterparty(tx),
    };
  }
  return null;
}

/**
 * Rule 4 (F1): a payment app with no named person. Every such payment groups
 * under the app, so the first one appears and a second hides both.
 */
function paymentAppIdentity(
  tx: PlaidAnalysisTransaction,
): TransactionIdentity | null {
  const app = tx.counterparties.find((c) => c.type === PAYMENT_APP_TYPE);
  const name = usableName(app?.name);
  if (!name) return null;
  return {
    key: normalizeMerchantString(name),
    displayName: name,
    source: 'payment_app',
    viaPaymentApp: true,
  };
}

/**
 * The identity a transaction is counted under, or null (rule 5: never a
 * candidate). Raw `description` is never a key: it carries per-payment
 * reference numbers. Rows stored before migration 156 have no identity.
 */
export function identifyTransaction(
  tx: PlaidAnalysisTransaction,
): TransactionIdentity | null {
  if (!tx.identityCaptured) return null;
  return (
    personPaymentIdentity(tx) ??
    merchantNameIdentity(tx) ??
    counterpartyIdentity(tx) ??
    paymentAppIdentity(tx)
  );
}

/**
 * The most specific identity component that appears inside the stored
 * `description` (review F-5). It becomes the candidate's `bnk`, so a flow
 * saved from the candidate is matched to this same payment on the next
 * analysis by the unchanged substring rule. Null when no component appears
 * (the description was cleaned of it), in which case no `bnk` is offered.
 *
 * A person payment (rule 1) may only match on the person. The app or bank
 * name is in every payment through that channel, so as a `bnk` it would make
 * a flow for one payee cover every Zelle, and as hide text a pre-migration
 * Zelle to anyone would hide this payee.
 */
export function findMatchText(
  tx: PlaidAnalysisTransaction,
  identity: TransactionIdentity,
): string | null {
  const description = normalizeMerchantString(tx.description);
  const components =
    identity.source === 'payment_person'
      ? [identity.displayName]
      : [
          identity.displayName,
          isIncome(tx) ? tx.paymentPayer : tx.paymentPayee,
          tx.merchantName,
          ...tx.counterparties.map((c) => c.name),
        ];
  for (const component of components) {
    const name = usableName(component);
    if (name && description.includes(normalizeMerchantString(name)))
      return name;
  }
  return null;
}

// ============================================================================
// Exclusion rules (review F-9). Excluded rows still count toward their key.
// ============================================================================

/** Loan and card payoffs are balance moves, not bills to schedule. */
export function isLoanPayment(tx: PlaidAnalysisTransaction): boolean {
  return tx.categoryPrimary === LOAN_PAYMENTS_CATEGORY;
}

/**
 * A transfer is an own-account move unless it went through a payment app:
 * Zelle/Venmo to a person is categorized as a transfer too, and that is
 * exactly the rent or babysitter payment the list exists for. "Through a
 * payment app" is any payment_app counterparty, not the key rule used.
 */
export function isOwnAccountTransfer(
  tx: PlaidAnalysisTransaction,
  identity: TransactionIdentity,
): boolean {
  if (!tx.categoryPrimary || !TRANSFER_CATEGORIES.has(tx.categoryPrimary))
    return false;
  return !identity.viaPaymentApp;
}

/**
 * Money in from a store is a refund, not income to schedule. Money in
 * through a payment app is a person paying the user, even when Plaid named
 * the app as the merchant ("Venmo").
 */
export function isMerchantRefund(
  tx: PlaidAnalysisTransaction,
  identity: TransactionIdentity,
): boolean {
  if (!isIncome(tx) || identity.viaPaymentApp) return false;
  return (
    identity.source === 'merchant_name' ||
    identity.source === 'merchant_counterparty'
  );
}

function isExcluded(
  tx: PlaidAnalysisTransaction,
  identity: TransactionIdentity,
): boolean {
  return (
    isLoanPayment(tx) ||
    isOwnAccountTransfer(tx, identity) ||
    isMerchantRefund(tx, identity)
  );
}

// ============================================================================
// Coverage rules: things that already account for the transaction
// ============================================================================

/** Plaid already put it in a recurring stream (shown as a new flow). */
export function belongsToStream(tx: PlaidAnalysisTransaction): boolean {
  return tx.streamId !== null;
}

/**
 * An active stream in the same account has this identity as its merchant:
 * the charge is already recurring in Plaid's view, even if this one
 * transaction was not stamped with the stream id.
 */
export function matchesActiveStream(
  tx: PlaidAnalysisTransaction,
  identity: TransactionIdentity,
  streams: PlaidAnalysisStream[],
): boolean {
  const displayKey = normalizeMerchantString(identity.displayName);
  return streams.some((s) => {
    if (s.budgetAccountId !== tx.budgetAccountId) return false;
    const merchant = normalizeMerchantString(s.merchantName ?? s.description);
    return merchant === identity.key || merchant === displayKey;
  });
}

/**
 * A keyless row whose description contains the candidate's match text counts
 * toward it (F3), so a payment already seen is not listed as new. Keyless
 * means no identity: a row stored before migration 156, or a captured row
 * with no usable name (rule 5). Either way the description is the only
 * evidence of what it paid.
 */
export function seenBeforeIdentityCapture(
  matchText: string,
  keylessDescriptions: string[],
): boolean {
  const needle = normalizeMerchantString(matchText);
  return keylessDescriptions.some((d) => d.includes(needle));
}

// ============================================================================
// Counting
// ============================================================================

/** One row per Plaid transaction id: a replayed row is one payment. */
export function dedupeByPlaidTransactionId(
  transactions: PlaidAnalysisTransaction[],
): PlaidAnalysisTransaction[] {
  const byId = new Map<string, PlaidAnalysisTransaction>();
  for (const tx of transactions) {
    if (!byId.has(tx.plaidTransactionId)) byId.set(tx.plaidTransactionId, tx);
  }
  return [...byId.values()];
}

interface IdentifiedTransaction {
  tx: PlaidAnalysisTransaction;
  identity: TransactionIdentity;
}

/**
 * Group identified rows by key across every account. Covered, excluded and
 * streamed rows are counted too (F2): a covered payment in one account means
 * the same payee in another account is a repeat, not a first occurrence.
 */
function groupByKey(
  identified: IdentifiedTransaction[],
): Map<string, IdentifiedTransaction[]> {
  const groups = new Map<string, IdentifiedTransaction[]>();
  for (const row of identified) {
    const group = groups.get(row.identity.key) ?? [];
    group.push(row);
    groups.set(row.identity.key, group);
  }
  return groups;
}

function toFirstOccurrence(
  { tx, identity }: IdentifiedTransaction,
  matchText: string | null,
): AnalysisFirstOccurrence {
  const typ = isIncome(tx) ? 'I' : 'E';
  const candidate: AnalysisFirstOccurrence = {
    txId: tx.plaidTransactionId,
    nm: identity.displayName.substring(0, 50),
    act: tx.accountName,
    amt: Math.abs(tx.amount),
    typ,
    date: tx.date.toISOString().split('T')[0],
    reason: `Seen once in the last ${FIRST_OCCURRENCE_WINDOW_DAYS} days`,
  };
  if (matchText) candidate.bnk = matchText.substring(0, 100);
  const cat = typ === 'I' ? 'Income' : tx.categoryPrimary;
  if (cat) candidate.cat = cat.substring(0, 50);
  return candidate;
}

/** Newest first; the transaction id breaks date ties so the order is stable. */
function newestFirst(
  a: AnalysisFirstOccurrence,
  b: AnalysisFirstOccurrence,
): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return a.txId < b.txId ? -1 : a.txId > b.txId ? 1 : 0;
}

export interface FirstOccurrenceInput {
  transactions: PlaidAnalysisTransaction[];
  flows: CompareBudgetFlow[];
  streams: PlaidAnalysisStream[];
}

export interface FirstOccurrenceResult {
  firstOccurrences: AnalysisFirstOccurrence[];
  /** Set only when more than MAX_FIRST_OCCURRENCES qualified. */
  firstOccurrencesTruncated?: true;
}

/**
 * The single-occurrence list: dedupe, identify, count per key across every
 * account, then keep the rows whose key was seen exactly once and nothing
 * else already accounts for. Newest first, capped.
 */
export function computeFirstOccurrences(
  input: FirstOccurrenceInput,
): FirstOccurrenceResult {
  const transactions = dedupeByPlaidTransactionId(input.transactions);
  const keylessDescriptions: string[] = [];
  const identified: IdentifiedTransaction[] = [];
  for (const tx of transactions) {
    const identity = identifyTransaction(tx);
    if (identity) identified.push({ tx, identity });
    else keylessDescriptions.push(normalizeMerchantString(tx.description));
  }

  const candidates: AnalysisFirstOccurrence[] = [];
  for (const group of groupByKey(identified).values()) {
    if (group.length !== FIRST_OCCURRENCE_COUNT) continue;
    const row = group[0];
    const matchText = findMatchText(row.tx, row.identity);
    if (!isCandidate(row, matchText, input, keylessDescriptions)) continue;
    candidates.push(toFirstOccurrence(row, matchText));
  }

  candidates.sort(newestFirst);
  if (candidates.length <= MAX_FIRST_OCCURRENCES)
    return { firstOccurrences: candidates };
  return {
    firstOccurrences: candidates.slice(0, MAX_FIRST_OCCURRENCES),
    firstOccurrencesTruncated: true,
  };
}

/** Every rule a once-seen row must pass to be listed. */
function isCandidate(
  { tx, identity }: IdentifiedTransaction,
  matchText: string | null,
  input: FirstOccurrenceInput,
  keylessDescriptions: string[],
): boolean {
  if (tx.amount === 0) return false;
  if (belongsToStream(tx)) return false;
  if (isExcluded(tx, identity)) return false;
  if (matchesActiveStream(tx, identity, input.streams)) return false;
  if (findExistingFlowForTransaction(tx, input.flows)) return false;
  // For a person payment both are the person (findMatchText), never the app.
  const hideText = matchText ?? identity.displayName;
  return !seenBeforeIdentityCapture(hideText, keylessDescriptions);
}
