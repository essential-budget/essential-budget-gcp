/**
 * PlaidService wraps the Plaid API client and handles all Plaid API interactions.
 *
 * Responsibilities:
 * - Initialize Plaid client with credentials
 * - Create link tokens
 * - Exchange public tokens for access tokens
 * - Fetch accounts
 * - Sync transactions (with cursor-based pagination)
 * - Fetch balances
 * - Remove items
 *
 * All methods throw typed errors (see PlaidErrors below)
 */
import {
  PlaidApi,
  PlaidEnvironments,
  Configuration,
  Products,
  CountryCode,
  DepositoryAccountSubtype,
  type PlaidError,
  type Transaction,
} from 'plaid';
import type { PlaidRateLimiter } from './PlaidRateLimiter';
import type { PlaidCounterparty } from './TransactionNormalizer';

// ============================================
// Error Classes
// ============================================

export class PlaidItemLoginRequiredError extends Error {
  readonly code = 'ITEM_LOGIN_REQUIRED';
  readonly statusCode = 409;
  constructor(message: string = 'Item requires re-authentication') {
    super(message);
    this.name = 'PlaidItemLoginRequiredError';
  }
}

export class PlaidRateLimitError extends Error {
  readonly code = 'RATE_LIMIT_EXCEEDED';
  readonly statusCode = 429;
  constructor(message: string = 'Plaid rate limit exceeded') {
    super(message);
    this.name = 'PlaidRateLimitError';
  }
}

export class PlaidInstitutionDownError extends Error {
  readonly code = 'INSTITUTION_DOWN';
  readonly statusCode = 503;
  constructor(message: string = 'Institution temporarily unavailable') {
    super(message);
    this.name = 'PlaidInstitutionDownError';
  }
}

export class PlaidApiError extends Error {
  readonly statusCode = 500;
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PlaidApiError';
  }
}

// ============================================
// Supporting Types
// ============================================

export interface PlaidAccountInfo {
  accountId: string;
  name: string;
  officialName: string | null;
  type: string;
  subtype: string | null;
  mask: string | null;
}

export interface PlaidBalanceInfo {
  accountId: string;
  current: number; // In major units (dollars)
  available: number | null;
  limit: number | null;
  isoCurrencyCode: string | null;
}

export interface PlaidTransactionInfo {
  transactionId: string;
  accountId: string;
  date: string;
  name: string;
  merchantName: string | null;
  amount: number; // In major units (positive = expense)
  isoCurrencyCode: string | null;
  pending: boolean;
  personalFinanceCategory?: {
    primary: string;
    detailed: string;
  };
  /** Plaid counterparties, reduced to {name, type} (migration 156). */
  counterparties: PlaidCounterparty[];
  /** payment_meta.payee: who an outgoing payment went to. */
  paymentPayee: string | null;
  /** payment_meta.payer: who an incoming payment came from. */
  paymentPayer: string | null;
}

/**
 * Map one Plaid SDK transaction to our shape. ONE mapper for both `added` and
 * `modified`, so an identity field cannot be captured on one and dropped on
 * the other. Counterparties keep only `name` and `type`: logos, websites and
 * entity ids are not needed to tell who a payment was with, so they are not
 * stored.
 */
export function mapPlaidTransaction(tx: Transaction): PlaidTransactionInfo {
  return {
    transactionId: tx.transaction_id,
    accountId: tx.account_id,
    date: tx.date,
    name: tx.name,
    merchantName: tx.merchant_name || null,
    amount: tx.amount, // Plaid uses positive = expense
    isoCurrencyCode: tx.iso_currency_code || null,
    pending: tx.pending,
    personalFinanceCategory: tx.personal_finance_category
      ? {
          primary: tx.personal_finance_category.primary,
          detailed: tx.personal_finance_category.detailed,
        }
      : undefined,
    counterparties: (tx.counterparties ?? []).map((c) => ({
      name: c.name,
      type: c.type,
    })),
    // payment_meta is required in the SDK type but has been observed absent
    // on sandbox rows, so it is read defensively.
    paymentPayee: tx.payment_meta?.payee || null,
    paymentPayer: tx.payment_meta?.payer || null,
  };
}

export interface TransactionSyncResult {
  added: PlaidTransactionInfo[];
  modified: PlaidTransactionInfo[];
  removed: Array<{ transactionId: string }>;
  nextCursor: string;
  hasMore: boolean;
}

export interface PlaidRecurringStreamInfo {
  streamId: string;
  accountId: string; // Plaid's account_id (not our UUID)
  merchantName: string | null;
  description: string;
  frequency: string; // WEEKLY, MONTHLY, etc.
  averageAmountCents: number; // Plaid amount * 100
  lastAmountCents: number; // Plaid amount * 100
  firstDate: string; // YYYY-MM-DD
  lastDate: string; // YYYY-MM-DD
  predictedNextDate: string | null;
  isActive: boolean;
  status: string; // MATURE, EARLY_DETECTION, etc.
  categoryPrimary: string | null;
  categoryDetailed: string | null;
  isoCurrencyCode: string;
  transactionIds: string[];
}

// ============================================
// PlaidService Class
// ============================================

export class PlaidService {
  private client: PlaidApi;
  private rateLimiter: PlaidRateLimiter | null;

  constructor(rateLimiter?: PlaidRateLimiter) {
    this.rateLimiter = rateLimiter ?? null;
    const clientId = process.env.PLAID_CLIENT_ID;
    const secret = process.env.PLAID_SECRET;
    const environment = process.env.PLAID_ENV;

    if (!clientId) {
      throw new Error('PLAID_CLIENT_ID environment variable is not set');
    }

    if (!secret) {
      throw new Error('PLAID_SECRET environment variable is not set');
    }

    if (
      !environment ||
      !['sandbox', 'development', 'production'].includes(environment)
    ) {
      throw new Error(
        'PLAID_ENV must be set to "sandbox", "development", or "production"',
      );
    }

    const plaidEnv =
      environment === 'production'
        ? PlaidEnvironments.production
        : environment === 'development'
          ? PlaidEnvironments.development
          : PlaidEnvironments.sandbox;

    const configuration = new Configuration({
      basePath: plaidEnv,
      baseOptions: {
        headers: {
          'PLAID-CLIENT-ID': clientId,
          'PLAID-SECRET': secret,
        },
      },
    });

    this.client = new PlaidApi(configuration);
  }

  /**
   * Map Plaid error to appropriate error class
   */
  private handlePlaidError(error: unknown): never {
    if (error && typeof error === 'object' && 'response' in error) {
      const plaidError = (error as { response?: { data?: PlaidError } })
        .response?.data;
      const errorCode = plaidError?.error_code;
      const errorMessage = plaidError?.error_message || 'Unknown Plaid error';

      if (errorCode === 'ITEM_LOGIN_REQUIRED') {
        throw new PlaidItemLoginRequiredError(errorMessage);
      }

      if (errorCode === 'RATE_LIMIT_EXCEEDED') {
        throw new PlaidRateLimitError(errorMessage);
      }

      if (
        errorCode === 'INSTITUTION_NOT_RESPONDING' ||
        errorCode === 'INSTITUTION_DOWN'
      ) {
        throw new PlaidInstitutionDownError(errorMessage);
      }

      throw new PlaidApiError(errorCode || 'UNKNOWN_ERROR', errorMessage);
    }

    // Re-throw unexpected errors
    if (error instanceof Error) {
      throw new PlaidApiError('UNKNOWN_ERROR', error.message);
    }

    throw new PlaidApiError('UNKNOWN_ERROR', 'An unexpected error occurred');
  }

  /**
   * Creates a link token for initializing Plaid Link
   * @param userId - The PostgreSQL user ID (used as client_user_id)
   * @param daysRequested - Number of days of transaction history to request (default: 180 = 6 months)
   * @returns Link token and expiration
   */
  async createLinkToken(
    userId: string,
    daysRequested: number = 180,
  ): Promise<{ linkToken: string; expiration: string }> {
    if (this.rateLimiter) {
      await this.rateLimiter.waitForRateLimit('/link/token/create');
    }

    try {
      // Get webhook URL from environment (optional - enables proactive notifications)
      const webhookUrl = process.env.PLAID_WEBHOOK_URL;

      // OAuth redirect URI — required for banks that use OAuth flows in production.
      // Must be registered in the Plaid Dashboard under API > Allowed redirect URIs.
      // Only sent in production; sandbox/development reject unregistered URIs.
      const redirectUri =
        process.env.PLAID_ENV === 'production'
          ? process.env.FRONTEND_URL
          : undefined;

      const response = await this.client.linkTokenCreate({
        user: {
          client_user_id: userId,
        },
        client_name: 'Essential Budget',
        products: [Products.Transactions],
        country_codes: [CountryCode.Us],
        language: 'en',
        // Include webhook URL for proactive notifications (ITEM_LOGIN_REQUIRED, etc.)
        ...(webhookUrl ? { webhook: webhookUrl } : {}),
        // OAuth redirect URI for banks that redirect outside Plaid Link
        ...(redirectUri ? { redirect_uri: redirectUri } : {}),
        // Limit transaction history to requested period
        transactions: {
          days_requested: daysRequested,
        },
        // Only show checking and savings accounts in Plaid Link
        account_filters: {
          depository: {
            account_subtypes: [
              DepositoryAccountSubtype.Checking,
              DepositoryAccountSubtype.Savings,
            ],
          },
        },
      });

      return {
        linkToken: response.data.link_token,
        expiration: response.data.expiration,
      };
    } catch (error) {
      this.handlePlaidError(error);
    }
  }

  /**
   * Creates a link token for updating an existing item (re-authentication)
   * @param accessToken - The decrypted access token for the item
   * @returns Link token and expiration
   */
  async createUpdateLinkToken(
    accessToken: string,
  ): Promise<{ linkToken: string; expiration: string }> {
    if (this.rateLimiter) {
      await this.rateLimiter.waitForRateLimit('/link/token/create');
    }

    try {
      const redirectUri =
        process.env.PLAID_ENV === 'production'
          ? process.env.FRONTEND_URL
          : undefined;

      // Match the initial-Link account filter so update mode's Account Select
      // honors the same supported-type contract: only depository checking and
      // savings. Plaid only allows account_filters in update mode when Account
      // Select is explicitly enabled, so keep update.account_selection_enabled
      // paired with the filter below.
      const response = await this.client.linkTokenCreate({
        user: {
          client_user_id: 'update-mode', // Required but not used in update mode
        },
        client_name: 'Essential Budget',
        country_codes: [CountryCode.Us],
        language: 'en',
        access_token: accessToken,
        update: {
          account_selection_enabled: true,
        },
        account_filters: {
          depository: {
            account_subtypes: [
              DepositoryAccountSubtype.Checking,
              DepositoryAccountSubtype.Savings,
            ],
          },
        },
        ...(redirectUri ? { redirect_uri: redirectUri } : {}),
      });

      return {
        linkToken: response.data.link_token,
        expiration: response.data.expiration,
      };
    } catch (error) {
      this.handlePlaidError(error);
    }
  }

  /**
   * Exchanges a public token for an access token
   * @param publicToken - The public token from Plaid Link
   * @returns Access token and item ID
   */
  async exchangePublicToken(
    publicToken: string,
  ): Promise<{ accessToken: string; itemId: string }> {
    if (this.rateLimiter) {
      await this.rateLimiter.waitForRateLimit('/item/public_token/exchange');
    }

    try {
      const response = await this.client.itemPublicTokenExchange({
        public_token: publicToken,
      });

      return {
        accessToken: response.data.access_token,
        itemId: response.data.item_id,
      };
    } catch (error) {
      this.handlePlaidError(error);
    }
  }

  /**
   * Fetches accounts for an item
   * @param accessToken - The decrypted access token
   * @returns Array of Plaid accounts
   */
  async getAccounts(accessToken: string): Promise<PlaidAccountInfo[]> {
    if (this.rateLimiter) {
      await this.rateLimiter.waitForRateLimit('/accounts/get');
    }

    try {
      const response = await this.client.accountsGet({
        access_token: accessToken,
      });

      return response.data.accounts.map((account) => ({
        accountId: account.account_id,
        name: account.name,
        officialName: account.official_name || null,
        type: account.type,
        subtype: account.subtype || null,
        mask: account.mask || null,
      }));
    } catch (error) {
      this.handlePlaidError(error);
    }
  }

  /**
   * Fetches institution info for an item, including the optional logo.
   *
   * `/institutions/get_by_id` is not part of Plaid's billable products; the
   * `include_optional_metadata` flag toggles whether `logo`, `primary_color`,
   * and `url` are included in the response and does not change billing.
   *
   * @param accessToken - The decrypted access token
   * @returns Institution ID, name, and base64 PNG logo (null if Plaid has no logo)
   */
  async getInstitution(accessToken: string): Promise<{
    institutionId: string | null;
    institutionName: string | null;
    institutionLogo: string | null;
  }> {
    if (this.rateLimiter) {
      await this.rateLimiter.waitForRateLimit('/accounts/get');
    }

    try {
      const itemResponse = await this.client.itemGet({
        access_token: accessToken,
      });

      const institutionId = itemResponse.data.item.institution_id;

      if (!institutionId) {
        return {
          institutionId: null,
          institutionName: null,
          institutionLogo: null,
        };
      }

      const institutionResponse = await this.client.institutionsGetById({
        institution_id: institutionId,
        country_codes: [CountryCode.Us],
        options: { include_optional_metadata: true },
      });

      const institution = institutionResponse.data.institution;

      return {
        institutionId,
        institutionName: institution.name,
        institutionLogo: institution.logo ?? null,
      };
    } catch (error) {
      // Institution info is optional, don't fail the whole operation
      console.error('[PlaidService] Failed to get institution info:', error);
      return {
        institutionId: null,
        institutionName: null,
        institutionLogo: null,
      };
    }
  }

  /**
   * Fetches institution metadata by ID without needing an access token.
   * Used by the lazy-backfill path on /api/plaid/accounts to fill in
   * the logo for items that were connected before logo support shipped.
   *
   * Returns null if the lookup fails so the caller can simply skip persisting.
   */
  async getInstitutionMetadataById(institutionId: string): Promise<{
    institutionLogo: string | null;
  } | null> {
    if (this.rateLimiter) {
      await this.rateLimiter.waitForRateLimit('/institutions/get_by_id');
    }

    try {
      const response = await this.client.institutionsGetById({
        institution_id: institutionId,
        country_codes: [CountryCode.Us],
        options: { include_optional_metadata: true },
      });

      return {
        institutionLogo: response.data.institution.logo ?? null,
      };
    } catch (error) {
      console.error(
        `[PlaidService] Failed to fetch metadata for institution ${institutionId}:`,
        error,
      );
      return null;
    }
  }

  /**
   * Syncs transactions using cursor-based pagination
   * @param accessToken - The decrypted access token
   * @param cursor - The cursor from previous sync (null for initial sync)
   * @param _daysRequested - Days of history for initial sync (not used, Plaid determines)
   * @returns Added, modified, removed transactions and next cursor
   */
  async syncTransactions(
    accessToken: string,
    cursor: string | null,
    _daysRequested: number = 90,
  ): Promise<TransactionSyncResult> {
    // Plaid's /transactions/sync docs require restarting pagination from the
    // first cursor of the current sync attempt if the response contains
    // TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION (an underlying mutation
    // invalidated the in-progress page set). Wrap the pagination loop in a
    // bounded retry so high-churn items recover automatically; bail to a
    // typed PlaidApiError if we exhaust the budget.
    const MAX_PAGINATION_RETRIES = 3;
    const startCursor = cursor || '';

    for (let attempt = 0; attempt <= MAX_PAGINATION_RETRIES; attempt++) {
      try {
        const allAdded: PlaidTransactionInfo[] = [];
        const allModified: PlaidTransactionInfo[] = [];
        const allRemoved: Array<{ transactionId: string }> = [];
        let nextCursor = startCursor;
        let hasMore = true;

        while (hasMore) {
          if (this.rateLimiter) {
            await this.rateLimiter.waitForRateLimit('/transactions/sync');
          }

          const response = await this.client.transactionsSync({
            access_token: accessToken,
            cursor: nextCursor || undefined,
          });

          allAdded.push(...response.data.added.map(mapPlaidTransaction));
          allModified.push(...response.data.modified.map(mapPlaidTransaction));

          // Map removed transactions
          for (const tx of response.data.removed) {
            if (tx.transaction_id) {
              allRemoved.push({ transactionId: tx.transaction_id });
            }
          }

          nextCursor = response.data.next_cursor;
          hasMore = response.data.has_more;
        }

        return {
          added: allAdded,
          modified: allModified,
          removed: allRemoved,
          nextCursor,
          hasMore: false, // We've paginated through everything
        };
      } catch (error) {
        const errorCode =
          error && typeof error === 'object' && 'response' in error
            ? (error as { response?: { data?: { error_code?: string } } })
                .response?.data?.error_code
            : undefined;

        if (
          errorCode === 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' &&
          attempt < MAX_PAGINATION_RETRIES
        ) {
          console.warn(
            `[PlaidService] TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION on attempt ${attempt + 1}; restarting from initial cursor`,
          );
          continue;
        }

        // Either a different error, or we have exhausted retries.
        this.handlePlaidError(error);
      }
    }

    // Unreachable: handlePlaidError always throws. TypeScript can't infer that
    // through the loop, so re-throw a typed error to satisfy the return type.
    throw new PlaidApiError(
      'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION',
      'Plaid /transactions/sync repeatedly returned TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION; pagination retries exhausted',
    );
  }

  /**
   * Fetches real-time account balances
   * @param accessToken - The decrypted access token
   * @returns Array of account balances
   */
  async getBalances(accessToken: string): Promise<PlaidBalanceInfo[]> {
    if (this.rateLimiter) {
      await this.rateLimiter.waitForRateLimit('/accounts/balance/get');
    }

    try {
      const response = await this.client.accountsBalanceGet({
        access_token: accessToken,
      });

      return response.data.accounts.map((account) => ({
        accountId: account.account_id,
        current: account.balances.current ?? 0,
        available: account.balances.available,
        limit: account.balances.limit,
        isoCurrencyCode: account.balances.iso_currency_code || null,
      }));
    } catch (error) {
      this.handlePlaidError(error);
    }
  }

  /**
   * Removes an item (invalidates access token on Plaid's side)
   * @param accessToken - The decrypted access token
   */
  async removeItem(accessToken: string): Promise<void> {
    if (this.rateLimiter) {
      await this.rateLimiter.waitForRateLimit('/item/remove');
    }

    try {
      await this.client.itemRemove({
        access_token: accessToken,
      });
    } catch (error) {
      this.handlePlaidError(error);
    }
  }

  /**
   * Fetches recurring transaction streams (subscriptions/bills) from Plaid
   * @param accessToken - The decrypted access token
   * @returns Inflow streams (income), outflow streams (subscriptions), and update datetime
   */
  async getRecurringTransactions(accessToken: string): Promise<{
    inflowStreams: PlaidRecurringStreamInfo[];
    outflowStreams: PlaidRecurringStreamInfo[];
    updatedDatetime: string;
  }> {
    if (this.rateLimiter) {
      await this.rateLimiter.waitForRateLimit('/transactions/recurring/get');
    }

    try {
      const response = await this.client.transactionsRecurringGet({
        access_token: accessToken,
      });

      const mapStream = (stream: {
        stream_id: string;
        account_id: string;
        merchant_name?: string | null;
        description: string;
        frequency: string;
        average_amount: {
          amount?: number | null;
          iso_currency_code?: string | null;
        };
        last_amount: {
          amount?: number | null;
          iso_currency_code?: string | null;
        };
        first_date: string;
        last_date: string;
        predicted_next_date?: string | null;
        is_active: boolean;
        status: string;
        personal_finance_category?: {
          primary: string;
          detailed: string;
        } | null;
        transaction_ids: string[];
      }): PlaidRecurringStreamInfo => ({
        streamId: stream.stream_id,
        accountId: stream.account_id,
        merchantName: stream.merchant_name ?? null,
        description: stream.description,
        frequency: stream.frequency,
        // Convert dollars to cents (Plaid returns dollars)
        averageAmountCents: Math.round(
          (stream.average_amount.amount ?? 0) * 100,
        ),
        lastAmountCents: Math.round((stream.last_amount.amount ?? 0) * 100),
        firstDate: stream.first_date,
        lastDate: stream.last_date,
        predictedNextDate: stream.predicted_next_date ?? null,
        isActive: stream.is_active,
        status: stream.status,
        categoryPrimary: stream.personal_finance_category?.primary ?? null,
        categoryDetailed: stream.personal_finance_category?.detailed ?? null,
        isoCurrencyCode: stream.average_amount.iso_currency_code ?? 'USD',
        transactionIds: stream.transaction_ids ?? [],
      });

      return {
        inflowStreams: response.data.inflow_streams.map(mapStream),
        outflowStreams: response.data.outflow_streams.map(mapStream),
        updatedDatetime: response.data.updated_datetime,
      };
    } catch (error) {
      this.handlePlaidError(error);
    }
  }
}

// Singleton instance (lazy-initialized)
let _plaidService: PlaidService | null = null;

/**
 * Get Plaid service singleton
 * Throws if Plaid env vars are not configured
 */
export function getPlaidService(): PlaidService {
  if (!_plaidService) {
    _plaidService = new PlaidService();
  }
  return _plaidService;
}
