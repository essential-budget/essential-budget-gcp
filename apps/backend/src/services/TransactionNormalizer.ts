/**
 * TransactionNormalizer transforms Plaid transactions to the app's internal format.
 *
 * Key transformations:
 * 1. Use merchant_name if available, fallback to name
 * 2. Clean description (remove special chars, collapse whitespace)
 * 3. Convert amount: Plaid (major, positive=expense) -> App (minor, negative=expense)
 * 4. Generate SHA256 content hash for cross-source matching
 *
 * Deduplication strategy:
 * - Plaid source: Deduplicate via plaid_transaction_id (NOT content hash)
 * - Content hash is generated for potential cross-source matching only
 *
 * Identity pass-through (migration 156, R004): the counterparty, payee/payer,
 * merchant and category fields ride along untouched so Compare Budget can
 * tell who a transaction was with. They never feed `description` or `hash`:
 * the hash drives recorded-transaction dedup, so both must stay exactly what
 * they were before the identity fields existed.
 */
import { TransactionHasher } from '@my-eb-app/shared';

// ============================================
// Types
// ============================================

/**
 * One Plaid counterparty, reduced to what identity needs. `type` is Plaid's
 * CounterpartyType (merchant, marketplace, payment_app, financial_institution,
 * payment_terminal, income_source); it is kept as a string so a type Plaid
 * adds later is stored rather than rejected.
 */
export interface PlaidCounterparty {
  name: string;
  type: string;
}

/**
 * Who a transaction was with, as Plaid reported it. Stored on
 * `plaid_synced_transactions` (migration 156) alongside, never instead of,
 * `description`.
 */
export interface PlaidTransactionIdentity {
  merchantName: string | null;
  counterparties: PlaidCounterparty[];
  /** payment_meta.payee: who an outgoing payment went to. */
  paymentPayee: string | null;
  /** payment_meta.payer: who an incoming payment came from. */
  paymentPayer: string | null;
  /** personal_finance_category.primary, e.g. TRANSFER_OUT, LOAN_PAYMENTS. */
  categoryPrimary: string | null;
}

export interface PlaidRawTransaction {
  transaction_id: string;
  account_id: string;
  date: string;
  name: string;
  merchant_name: string | null;
  amount: number;
  iso_currency_code: string | null;
  pending: boolean;
  personal_finance_category?: {
    primary: string;
    detailed?: string;
  };
  counterparties?: PlaidCounterparty[];
  payment_meta?: {
    payee: string | null;
    payer: string | null;
  } | null;
}

export interface NormalizedTransaction extends PlaidTransactionIdentity {
  plaidTransactionId: string;
  date: string;
  description: string;
  amount: number; // Minor units, negative = expense
  hash: string; // SHA256 content hash
}

export interface NormalizedTransactionWithAccount
  extends NormalizedTransaction {
  plaidAccountId: string; // Our database account ID (UUID)
}

// ============================================
// TransactionNormalizer Class
// ============================================

function nonBlank(value: string | null | undefined): string | null {
  return value && value.trim().length > 0 ? value : null;
}

export class TransactionNormalizer {
  /**
   * Normalizes a single Plaid transaction
   */
  static async normalizePlaidTransaction(
    tx: PlaidRawTransaction,
    currencyCode: string = 'USD',
  ): Promise<NormalizedTransaction> {
    // 1. Extract and clean description
    const rawDescription = tx.merchant_name || tx.name;
    const description = this.cleanDescription(rawDescription);

    // 2. Convert amount to minor units and flip sign
    // Plaid: positive = money out (expense), negative = money in (income)
    // App: negative = expense, positive = income
    const decimals = this.getDecimalPlaces(currencyCode);
    const conversionFactor = Math.pow(10, decimals);
    const amountInMinorUnits = Math.round(tx.amount * conversionFactor);
    const normalizedAmount = -amountInMinorUnits; // Flip sign

    // 3. Generate content hash using shared TransactionHasher (16-char truncated SHA-256)
    const hash = await TransactionHasher.hashNormalizedTransaction({
      date: tx.date,
      description,
      amount: normalizedAmount,
    });

    return {
      plaidTransactionId: tx.transaction_id,
      date: tx.date,
      description,
      amount: normalizedAmount,
      hash,
      ...this.extractIdentity(tx),
    };
  }

  /**
   * The identity fields, passed through as Plaid sent them. Blank strings
   * become null so "no payee" has one representation in storage.
   */
  private static extractIdentity(
    tx: PlaidRawTransaction,
  ): PlaidTransactionIdentity {
    return {
      merchantName: nonBlank(tx.merchant_name),
      counterparties: (tx.counterparties ?? []).filter(
        (c) => nonBlank(c.name) !== null,
      ),
      paymentPayee: nonBlank(tx.payment_meta?.payee),
      paymentPayer: nonBlank(tx.payment_meta?.payer),
      categoryPrimary: nonBlank(tx.personal_finance_category?.primary),
    };
  }

  /**
   * Normalizes an array of Plaid transactions, filtering out pending ones
   */
  static async normalizeTransactions(
    transactions: PlaidRawTransaction[],
    currencyCode: string = 'USD',
  ): Promise<NormalizedTransaction[]> {
    const posted = transactions.filter((tx) => !tx.pending);
    return Promise.all(
      posted.map((tx) => this.normalizePlaidTransaction(tx, currencyCode)),
    );
  }

  /**
   * Cleans transaction description
   * - Remove ** markers
   * - Remove #123 store numbers
   * - Collapse multiple spaces
   * - Trim and limit to 200 chars
   */
  private static cleanDescription(raw: string): string {
    return raw
      .replace(/\*\*/g, '') // Remove **
      .replace(/#\d+/g, '') // Remove #123
      .replace(/\s+/g, ' ') // Collapse whitespace
      .trim()
      .substring(0, 200);
  }

  /**
   * Gets decimal places for a currency
   */
  private static getDecimalPlaces(currencyCode: string): number {
    // Zero-decimal currencies
    const zeroDecimalCurrencies = ['JPY', 'KRW', 'VND', 'CLP'];
    return zeroDecimalCurrencies.includes(currencyCode.toUpperCase()) ? 0 : 2;
  }
}
