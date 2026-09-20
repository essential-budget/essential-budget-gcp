/**
 * Plaid API Routes
 *
 * Main router that mounts sub-routers for Plaid integration:
 * - Core routes (this file): create-link-token, exchange-token, accounts
 * - Sync routes (plaid-sync.routes.ts): transactions, balances
 * - Manage routes (plaid-manage.routes.ts): account linking, re-auth, recurring, disconnect
 *
 * All routes are mounted at /api/plaid/* via index.ts.
 */
import { Hono } from 'hono';
import { jsonValidator } from '../utils/validation-helpers';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { ExchangeTokenRequestSchema } from '@my-eb-app/shared/schemas';
import {
  atPlaidAccountLimit,
  wouldExceedPlaidAccountLimit,
} from '@my-eb-app/shared';
import { PlaidService, PlaidApiError } from '../services/PlaidService';
import { createPlaidRepository } from '../repositories/plaid.repository';
import { transaction } from '../db/config';
import { getPlaidRateLimiter } from '../services/PlaidRateLimiter';
import {
  selectInstitutionsToBackfill,
  backfillInstitutions,
} from '../services/PlaidInstitutionBackfill';
import { requirePremium, requireAuth } from '../middleware/auth';
import type { AuthenticatedUser } from '../middleware/auth';
import {
  publishPlaidEvent,
  createPlaidItemUpdatedEvent,
} from '../services/PlaidEventPublisher';
import { plaidAccountLimitException } from '../utils/plaid-account-limit';
import type { DecodedIdToken } from 'firebase-admin/auth';
import syncRoutes from './plaid-sync.routes';
import manageRoutes from './plaid-manage.routes';

// Type-safe Hono app for premium routes
type PremiumVariables = {
  user: AuthenticatedUser;
  pgUserId: string;
};

// Type-safe for auth-only routes (no premium check)
type AuthVariables = {
  user: DecodedIdToken;
  pgUserId: string;
};

const app = new Hono<{ Variables: PremiumVariables | AuthVariables }>();

// Schema for create-link-token request
const CreateLinkTokenRequestSchema = z.object({
  /** Number of months of transaction history to fetch (3, 6, or 12). Default: 6 */
  transactionMonths: z
    .union([z.literal(3), z.literal(6), z.literal(12)])
    .optional()
    .default(6),
});

// ============================================
// POST /api/plaid/create-link-token
// ============================================
// Creates a Plaid Link token for bank connection
// Premium: REQUIRED (new connections need premium)
app.post(
  '/create-link-token',
  requirePremium,
  jsonValidator(CreateLinkTokenRequestSchema),
  async (c) => {
    const pgUserId = c.get('pgUserId')!;
    const { transactionMonths } = c.req.valid('json');

    const plaidRepo = createPlaidRepository();
    const existingCount = await plaidRepo.countAccountsByUserId(pgUserId);
    if (atPlaidAccountLimit(existingCount)) {
      throw plaidAccountLimitException();
    }

    // Convert months to days (approximate: 30 days per month)
    const daysRequested = transactionMonths * 30;

    try {
      const rateLimiter = getPlaidRateLimiter();
      const plaidService = new PlaidService(rateLimiter);
      const { linkToken, expiration } = await plaidService.createLinkToken(
        pgUserId,
        daysRequested,
      );

      return c.json({
        linkToken,
        expiration,
      });
    } catch (error) {
      console.error('[Plaid] Failed to create link token:', error);

      if (error instanceof PlaidApiError) {
        throw new HTTPException(500, {
          message: 'Failed to initialize bank connection',
        });
      }

      throw error;
    }
  },
);

// ============================================
// POST /api/plaid/exchange-token
// ============================================
// Exchanges public token for access token after Plaid Link success
// Premium: REQUIRED (new connections need premium)
app.post(
  '/exchange-token',
  requirePremium,
  jsonValidator(ExchangeTokenRequestSchema),
  async (c) => {
    const pgUserId = c.get('pgUserId')!;
    const user = c.get('user');
    const { publicToken } = c.req.valid('json');

    try {
      const rateLimiter = getPlaidRateLimiter();
      const plaidService = new PlaidService(rateLimiter);

      // 1. Exchange public token for access token (Plaid API call - outside transaction)
      const { accessToken, itemId: plaidItemId } =
        await plaidService.exchangePublicToken(publicToken);

      // 2. Fetch institution info, including logo (Plaid API call - outside transaction)
      const { institutionId, institutionName, institutionLogo } =
        await plaidService.getInstitution(accessToken);

      // 3. Fetch accounts from Plaid (Plaid API call - outside transaction)
      const plaidAccounts = await plaidService.getAccounts(accessToken);

      const plaidRepoForCount = createPlaidRepository();
      const existingCount =
        await plaidRepoForCount.countAccountsByUserId(pgUserId);
      if (wouldExceedPlaidAccountLimit(existingCount, plaidAccounts.length)) {
        try {
          await plaidService.removeItem(accessToken);
        } catch (removeError) {
          console.error(
            '[Plaid] Failed to remove over-cap Item after token exchange',
            removeError,
          );
        }
        throw plaidAccountLimitException();
      }

      // 4. Store item, accounts, and institution metadata in database atomically
      const { item, accounts } = await transaction(async (txClient) => {
        const plaidRepo = createPlaidRepository(txClient);

        // Cache institution metadata (logo etc.) keyed by institution_id so
        // every user that connects through the same bank shares one row.
        if (institutionId) {
          await plaidRepo.upsertInstitution({
            institutionId,
            name: institutionName,
            logo: institutionLogo,
            primaryColor: null,
            url: null,
          });
        }

        // Store item (access token will be encrypted)
        const newItem = await plaidRepo.createItem(
          pgUserId,
          accessToken,
          plaidItemId,
          institutionId,
          institutionName,
        );

        // Store accounts
        const newAccounts = await plaidRepo.createAccounts(
          pgUserId,
          newItem.id,
          plaidAccounts.map((a) => ({
            accountId: a.accountId,
            name: a.name,
            officialName: a.officialName,
            type: a.type,
            subtype: a.subtype,
            mask: a.mask,
          })),
        );

        return { item: newItem, accounts: newAccounts };
      });

      // 5. Publish SSE event so other devices refresh link state (non-critical)
      try {
        const event = createPlaidItemUpdatedEvent(
          user.uid,
          item.id,
          item.status,
        );
        await publishPlaidEvent(event);
      } catch (sseError) {
        console.warn('[Plaid] Failed to publish SSE event:', sseError);
      }

      // 6. Return response
      return c.json({
        itemId: item.id,
        plaidItemId: item.item_id,
        institutionName: item.institution_name,
        accounts: accounts.map((a) => ({
          id: a.id,
          plaidAccountId: a.account_id,
          name: a.name,
          officialName: a.official_name,
          type: a.type,
          subtype: a.subtype,
          mask: a.mask,
        })),
      });
    } catch (error) {
      console.error('[Plaid] Failed to exchange token:', error);

      if (error instanceof PlaidApiError) {
        if (error.code === 'INVALID_PUBLIC_TOKEN') {
          throw new HTTPException(400, {
            message: 'Invalid or expired connection token',
          });
        }
        throw new HTTPException(500, {
          message: 'Failed to complete bank connection',
        });
      }

      throw error;
    }
  },
);

// ============================================
// GET /api/plaid/accounts
// ============================================
// Gets all connected Plaid accounts for the user
// Premium: NOT REQUIRED. Adding a bank is premium (create-link-token,
// exchange-token), and so is every pull (/transactions, /transactions/stored,
// /balances). Listing is not: reconnecting and disconnecting are deliberately
// open to any signed-in user ("users must be able to fix connections", see
// plaid-manage.routes.ts), and this is the only route that reaches them. With
// it gated, a lapsed subscriber's connections were paused AND invisible, so
// they could not disconnect the bank they were no longer using. The query is
// scoped to the caller's own items, so a user who never linked a bank gets an
// empty list.
app.get('/accounts', requireAuth, async (c) => {
  const pgUserId = c.get('pgUserId')!;

  try {
    const plaidRepo = createPlaidRepository();

    // Get all items for user
    const items = await plaidRepo.getItemsByUserId(pgUserId);

    // Look up cached institution metadata (logo, etc.) for every distinct
    // institution_id referenced by this user's items. The cache is shared
    // across all users that connect through the same bank.
    const distinctInstitutionIds = Array.from(
      new Set(
        items.map((i) => i.institution_id).filter((id): id is string => !!id),
      ),
    );
    const cached = await plaidRepo.getInstitutionsByIds(distinctInstitutionIds);

    // Lazy backfill: any institution we have NOT cached yet (or whose
    // negative-cache marker has aged out of its 1-hour TTL) gets fetched
    // from Plaid here. Bounded concurrency (3 simultaneous Plaid calls)
    // and a per-request cap (5 institutions) prevent unbounded fan-out
    // when a user has many un-cached items, and the negative-cache
    // marker prevents a Plaid outage from forcing a re-fetch on every
    // subsequent request. See `services/PlaidInstitutionBackfill.ts`.
    const idsToBackfill = selectInstitutionsToBackfill(
      distinctInstitutionIds,
      cached,
    );
    if (idsToBackfill.length > 0) {
      const rateLimiter = getPlaidRateLimiter();
      const plaidService = new PlaidService(rateLimiter);
      await backfillInstitutions(
        idsToBackfill,
        cached,
        plaidService,
        plaidRepo,
      );
    }

    // Get accounts for each item
    const itemsWithAccounts = await Promise.all(
      items.map(async (item) => {
        const accounts = await plaidRepo.getAccountsByItemId(pgUserId, item.id);
        const institution = item.institution_id
          ? cached.get(item.institution_id)
          : undefined;
        const logo = institution?.logo;
        // Surface the logo only when we have a non-empty base64 string.
        // Empty string ("we tried, none available") becomes null here.
        const institutionLogo = logo && logo.length > 0 ? logo : null;

        return {
          id: item.id,
          plaidItemId: item.item_id,
          institutionId: item.institution_id,
          institutionName: item.institution_name,
          institutionLogo,
          status: item.status,
          createdAt: item.created_at.toISOString(),
          updatedAt: item.updated_at.toISOString(),
          accounts: accounts.map((a) => ({
            id: a.id,
            plaidAccountId: a.account_id,
            name: a.name,
            officialName: a.official_name,
            type: a.type,
            subtype: a.subtype,
            mask: a.mask,
            budgetAccountId: a.budget_account_id,
            lastFetchedBalance: a.last_fetched_balance,
            lastFetchedAt: a.last_fetched_at?.toISOString() ?? null,
          })),
        };
      }),
    );

    return c.json({
      items: itemsWithAccounts,
    });
  } catch (error) {
    console.error('[Plaid] Failed to get accounts:', error);
    throw new HTTPException(500, {
      message: 'Failed to retrieve connected accounts',
    });
  }
});

// NOTE: POST /api/plaid/create-budget was removed.
// Budget creation from Plaid now uses the unified POST /api/budgets/create-with-ai.

// NOTE: GET /api/plaid/recurring/suggestions was removed.
// Budget analysis now uses POST /api/budgets/:budgetId/analyze.

// Mount sub-routers
app.route('/', syncRoutes);
app.route('/', manageRoutes);

export default app;
