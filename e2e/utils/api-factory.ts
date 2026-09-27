/**
 * E2E API Factory
 *
 * Creates test data through the real backend API (not direct SQL) so that
 * every factory call exercises the same validation, RLS, and repository
 * paths the app uses. Specs use these to build their own isolated data
 * (working agreement: no spec depends on another spec's leftovers).
 *
 * Auth: signs into the Firebase Auth Emulator via REST and sends the
 * resulting ID token as a Bearer token directly to the backend (port 3000).
 */

import { APIRequestContext, expect, request } from '@playwright/test';
import { TEST_USER } from '../fixtures/test-users';
import { E2E_BACKEND_URL } from '../fixtures/test-env';

const BACKEND_URL = E2E_BACKEND_URL;
const FIREBASE_AUTH_EMULATOR_HOST = 'localhost:9099';

export interface ApiClient {
  /** Authenticated Playwright request context targeting the backend. */
  api: APIRequestContext;
  /** Firebase ID token (useful for SSE or custom fetches). */
  idToken: string;
  /** Firebase UID of the signed-in user. */
  firebaseUid: string;
  /** Dispose the underlying request context. */
  dispose: () => Promise<void>;
}

/**
 * Sign into the Firebase Auth Emulator and create an authenticated
 * APIRequestContext for direct backend calls.
 * Defaults to the primary test user.
 */
export async function createApiClient(
  email: string = TEST_USER.EMAIL,
  password: string = TEST_USER.PASSWORD,
  baseURL: string = BACKEND_URL,
): Promise<ApiClient> {
  const signInUrl = `http://${FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`;
  const response = await fetch(signInUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  if (!response.ok) {
    throw new Error(
      `Emulator sign-in failed for ${email}: ${await response.text()}`,
    );
  }
  const { idToken, localId } = await response.json();

  const api = await request.newContext({
    baseURL,
    extraHTTPHeaders: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
  });

  return {
    api,
    idToken,
    firebaseUid: localId,
    dispose: () => api.dispose(),
  };
}

/** Assert a factory response succeeded and return its JSON body. */
async function jsonOrThrow<T = Record<string, unknown>>(
  res: Awaited<ReturnType<APIRequestContext['post']>>,
  what: string,
): Promise<T> {
  if (!res.ok()) {
    throw new Error(
      `Factory ${what} failed (${res.status()}): ${await res.text()}`,
    );
  }
  return res.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Entity factories (thin wrappers over the create endpoints)
// ---------------------------------------------------------------------------

export interface CreatedEntity {
  id: string;
  [key: string]: unknown;
}

/**
 * Give the signed-in user a profile handle.
 *
 * A handle is a precondition for the public-budget, published-list, and
 * `/user/profile` surfaces, so several specs set one up front. It lives on
 * `PUT /api/users/profile/me` as `un`; the standalone `PUT /api/users/username`
 * route was deleted in #563, and the three specs still calling it silently took
 * a 404 (the suite does not run in CI, so nothing caught it).
 *
 * 409 is accepted: it means another user holds the handle, and every caller
 * only needs SOME handle, not this exact one.
 */
export async function setUsername(
  client: ApiClient,
  username: string,
): Promise<void> {
  const res = await client.api.put('/api/users/profile/me', {
    data: { un: username },
  });
  expect(
    [200, 409],
    `setUsername(${username}) -> ${res.status()}: ${await res.text()}`,
  ).toContain(res.status());
}

export async function createBudget(
  client: ApiClient,
  name: string,
): Promise<CreatedEntity> {
  const res = await client.api.post('/api/budgets', { data: { nm: name } });
  return jsonOrThrow(res, `createBudget(${name})`);
}

export async function createAccount(
  client: ApiClient,
  budgetId: string,
  account: {
    nm: string;
    bal?: number;
    sort?: number;
    typ?: 'checking' | 'savings';
    des?: string;
  },
): Promise<CreatedEntity> {
  const res = await client.api.post(`/api/budgets/${budgetId}/accounts`, {
    data: { bal: 0, sort: 100, ...account },
  });
  return jsonOrThrow(res, `createAccount(${account.nm})`);
}

export async function createCategory(
  client: ApiClient,
  budgetId: string,
  category: {
    nm: string;
    typ: 'I' | 'E' | 'T';
    par?: string;
    sort?: number;
    des?: string;
  },
): Promise<CreatedEntity> {
  const res = await client.api.post(`/api/budgets/${budgetId}/categories`, {
    data: category,
  });
  return jsonOrThrow(res, `createCategory(${category.nm})`);
}

/** Schedule shape accepted by the items create endpoint (ScheduleBaseSchema). */
export interface FactorySchedule {
  amt: number; // minor units (cents), non-negative; sign comes from category type
  rep?: boolean;
  weekly?: boolean;
  evy?: number;
  on?: string; // ISO date for one-time schedules
  dts?: number[]; // monthly on-dates (1-31, 32 = last day)
  dys?: number[]; // weekdays 1=Sunday
  beg?: string;
  hasEnd?: boolean;
  end?: string;
}

export async function createItem(
  client: ApiClient,
  budgetId: string,
  item: {
    nm: string;
    act: string; // account id
    cat: string; // category id
    xfr?: string; // transfer destination account id (T items)
    sch?: FactorySchedule[];
    auto?: boolean;
    rng?: boolean; // Due Over a Date Range
    sort?: number;
    des?: string;
  },
): Promise<CreatedEntity> {
  const res = await client.api.post(`/api/budgets/${budgetId}/flows`, {
    data: item,
  });
  return jsonOrThrow(res, `createItem(${item.nm})`);
}

// ---------------------------------------------------------------------------
// Composite factory
// ---------------------------------------------------------------------------

export interface BudgetWithData {
  budget: CreatedEntity;
  accounts: { checking: CreatedEntity; savings: CreatedEntity };
  categories: {
    income: CreatedEntity;
    expense: CreatedEntity;
    transfer: CreatedEntity;
  };
  items: CreatedEntity[];
}

/**
 * Create a fully usable budget through the API: two accounts, one category
 * of each type, and (optionally) items with schedules.
 *
 * @param prefix Unique test-scoped prefix for all entity names (spec
 *   independence: pass something like `MySpec-${Date.now()}`).
 * @param items Optional item definitions; `account`/`category` select from
 *   the created fixtures.
 */
export async function createBudgetWithData(
  client: ApiClient,
  prefix: string,
  items: Array<{
    nm: string;
    account?: 'checking' | 'savings';
    category?: 'income' | 'expense' | 'transfer';
    xfrAccount?: 'checking' | 'savings';
    sch?: FactorySchedule[];
    rng?: boolean; // Due Over a Date Range
  }> = [],
): Promise<BudgetWithData> {
  const budget = await createBudget(client, `${prefix} Budget`);
  const budgetId = budget.id;

  const checking = await createAccount(client, budgetId, {
    nm: `${prefix} Checking`,
    bal: 100000, // $1,000.00
    sort: 100,
    typ: 'checking',
  });
  const savings = await createAccount(client, budgetId, {
    nm: `${prefix} Savings`,
    bal: 500000, // $5,000.00
    sort: 101,
    typ: 'savings',
  });

  const income = await createCategory(client, budgetId, {
    nm: `${prefix} Income`,
    typ: 'I',
    sort: 100,
  });
  const expense = await createCategory(client, budgetId, {
    nm: `${prefix} Expenses`,
    typ: 'E',
    sort: 101,
  });
  const transfer = await createCategory(client, budgetId, {
    nm: `${prefix} Transfers`,
    typ: 'T',
    sort: 102,
  });

  const accountByKey = { checking, savings };
  const categoryByKey = { income, expense, transfer };

  const createdItems: CreatedEntity[] = [];
  for (const def of items) {
    const category = categoryByKey[def.category ?? 'expense'];
    const created = await createItem(client, budgetId, {
      nm: def.nm,
      act: accountByKey[def.account ?? 'checking'].id,
      cat: category.id,
      ...(def.xfrAccount ? { xfr: accountByKey[def.xfrAccount].id } : {}),
      ...(def.sch ? { sch: def.sch } : {}),
      ...(def.rng ? { rng: true } : {}),
    });
    createdItems.push(created);
  }

  return {
    budget,
    accounts: { checking, savings },
    categories: { income, expense, transfer },
    items: createdItems,
  };
}

/**
 * Resolve (or delete, status 'D') an event of a one-time-schedule item
 * through the API, creating a history entry. Mirrors the slim resolve
 * payload (C-M4). The item must have been created with a single one-time
 * schedule (pos 1).
 */
export async function resolveEventViaApi(
  client: ApiClient,
  budgetId: string,
  item: CreatedEntity,
  status: 'R' | 'D' = 'R',
): Promise<void> {
  const sch = (item.sch as Array<{ id: string; amt: number; on: string }>)[0];
  const endpoint = status === 'R' ? 'resolve-event' : 'delete-event';
  const res = await client.api.post(
    `/api/budgets/${budgetId}/flows/${item.id}/${endpoint}`,
    {
      data: {
        flowEvent: {
          schId: sch.id,
          pos: 1,
          dueOn: sch.on,
          payOn: sch.on,
          amt: sch.amt,
          schedule: { amt: sch.amt },
          item: {
            id: item.id,
            nm: item.nm,
            act: item.act,
            cat: item.cat,
          },
        },
        ...(status === 'R' ? { status } : {}),
      },
    },
  );
  await jsonOrThrow(res, `resolveEventViaApi(${item.nm}, ${status})`);
}

/**
 * Delete a budget through the API (cleanup helper for specs that want to
 * leave no residue; the DB reset between runs is the real safety net).
 */
export async function deleteBudget(
  client: ApiClient,
  budgetId: string,
): Promise<void> {
  const res = await client.api.delete(`/api/budgets/${budgetId}`);
  expect(res.ok(), `deleteBudget(${budgetId}) -> ${res.status()}`).toBe(true);
}
