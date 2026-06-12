/**
 * Cross-instance SSE delivery (overhaul plan Phase C item 11).
 *
 * Runs ONLY under playwright.multi.config.ts, which boots a second backend
 * process on :3001 sharing the primary's PostgreSQL and Redis. The browser
 * client's SSE stream connects (via the Vite proxy) to :3000; the mutation
 * is issued directly to :3001. Delivery proves the Redis backplane fans
 * events out across two distinct OS processes - the thing a single-instance
 * test cannot show.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  createApiClient,
  createAccount,
} from '../../utils/api-factory';
import {
  scrollGridUntilRowVisible,
  waitForGridToLoad,
} from '../../utils/test-helpers';

const SECOND_INSTANCE = 'http://localhost:3001';

test.describe('Cross-instance SSE (Redis backplane)', () => {
  test('a mutation on instance B delivers to a client subscribed on instance A', async ({
    authedPage,
  }) => {
    const prefix = `XInst${Date.now()}`;

    // Seed an account on the SECOND instance directly
    const client = await createApiClient(
      undefined,
      undefined,
      SECOND_INSTANCE
    );
    const account = await createAccount(client, TEST_BUDGET_ID, {
      nm: `${prefix} Acct`,
      bal: 10000,
      sort: 3000 + Math.floor(Math.random() * 10000),
    });

    // The browser client's SSE stream connects (through the proxy) to the
    // PRIMARY instance (:3000)
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);
    const accountsGrid = authedPage.locator(
      '[data-testid="accounts-data-grid"]'
    );
    await expect(accountsGrid).toBeVisible({ timeout: 15000 });
    await waitForGridToLoad(accountsGrid);
    await scrollGridUntilRowVisible(accountsGrid, `${prefix} Acct`);
    await authedPage.waitForResponse(
      (r) => r.url().includes('/api/sse/stream') && r.ok(),
      { timeout: 20000 }
    ).catch(() => {
      // The stream may already be open from the initial load; the rename
      // assertion below is the real proof
    });

    // Rename the account on the SECOND instance (:3001), a different
    // process from the one serving the browser's SSE stream
    const renamed = `${prefix} Renamed`;
    const putRes = await client.api.put(
      `/api/budgets/${TEST_BUDGET_ID}/accounts/${account.id}`,
      { data: { nm: renamed } }
    );
    expect(putRes.ok(), await putRes.text()).toBe(true);
    await client.dispose();

    // The browser (subscribed on :3000) receives the rename made on :3001
    await scrollGridUntilRowVisible(accountsGrid, renamed, 30000);
  });
});
