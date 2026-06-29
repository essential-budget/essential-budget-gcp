/**
 * SSE confirmation-timer behavior (overhaul plan Phase D item 2, pins C-H1).
 *
 * C-H1 moved the confirmation countdown to AFTER the mutation's HTTP
 * response: the confirming SSE event cannot exist before the backend
 * commits, so the HTTP round trip must not eat into the 2s window. Before
 * the fix, any save slower than ~2s triggered a spurious SSE teardown,
 * reconnect, and full bootstrap refetch.
 *
 * Test 1 delays the save RESPONSE by 3.5s (the server has already
 * committed and emitted SSE): the confirmation arrives while the request
 * is still in flight, and NO reconnect and NO bootstrap refetch may occur.
 *
 * Test 2 strips the X-Correlation-ID header from the save request, so the
 * SSE event can never match the pending mutation: exactly ONE reconnect
 * must fire, and only after the post-response window (~2s), followed by
 * the designed bootstrap refetch recovery.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  createApiClient,
  createAccount,
  CreatedEntity,
} from '../../utils/api-factory';
import { monitorRequests } from '../../utils/network-capture';
import {
  clickGridRow,
  clickSaveButton,
  scrollGridUntilRowVisible,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';
import type { Page } from '@playwright/test';

const SSE_STREAM = /\/api\/sse\/stream/;
const BOOTSTRAP = /\/api\/budgets\/[^/]+\/bootstrap/;
const ACCOUNT_PUT = /\/api\/budgets\/[^/]+\/accounts\/[^/]+$/;

/** Create an isolated account and open the budget's accounts page. */
async function setUpAccountFixture(
  page: Page,
  prefix: string,
): Promise<{ account: CreatedEntity; accountName: string }> {
  const client = await createApiClient();
  const accountName = `${prefix} Acct`;
  const account = await createAccount(client, TEST_BUDGET_ID, {
    nm: accountName,
    bal: 50000,
    sort: 300 + Math.floor(Math.random() * 10000),
  });
  await client.dispose();

  await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);
  const accountsGrid = page.locator('[data-testid="accounts-data-grid"]');
  await expect(accountsGrid).toBeVisible({ timeout: 10000 });
  await waitForGridToLoad(accountsGrid);
  return { account, accountName };
}

/** Select the account row and rename it through the edit modal. */
async function renameAccountViaUi(
  page: Page,
  accountName: string,
  newName: string,
): Promise<void> {
  const accountsGrid = page.locator('[data-testid="accounts-data-grid"]');
  const row = await scrollGridUntilRowVisible(accountsGrid, accountName);
  await clickGridRow(row);

  const editButton = page.getByRole('button', {
    name: 'Edit Account',
    exact: true,
  });
  await expect(editButton).toBeEnabled({ timeout: 5000 });
  await editButton.click();

  const modal = page.locator('ion-modal.show-modal').last();
  await waitForModalInteractive(modal);
  const nameInput = modal.locator(
    'ion-input[placeholder="Enter account name"] input',
  );
  await nameInput.clear();
  await nameInput.fill(newName);
  await clickSaveButton(modal);
}

test.describe('SSE confirmation timer (C-H1)', () => {
  test('a slow save response does not trigger a reconnect or bootstrap refetch', async ({
    authedPage,
  }) => {
    const prefix = `SseSlow${Date.now()}`;
    const { accountName } = await setUpAccountFixture(authedPage, prefix);

    // Delay only the RESPONSE: the server commits (and emits SSE) on time,
    // the client just sees a 3.5s round trip
    await authedPage.route(ACCOUNT_PUT, async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      const response = await route.fetch();
      await new Promise((r) => setTimeout(r, 3500));
      await route.fulfill({ response });
    });

    // Start watching AFTER initial load so only new stream/bootstrap
    // requests count
    const monitor = monitorRequests(authedPage);

    const newName = `${prefix} Renamed`;
    const putDone = authedPage.waitForResponse(
      (r) =>
        ACCOUNT_PUT.test(r.url().split('?')[0]) &&
        r.request().method() === 'PUT' &&
        r.ok(),
      { timeout: 20000 },
    );
    await renameAccountViaUi(authedPage, accountName, newName);
    await putDone;

    // The save confirms (modal closed, rename visible)
    await expect(authedPage.locator('ion-modal.show-modal')).toHaveCount(0, {
      timeout: 10000,
    });
    const accountsGrid = authedPage.locator(
      '[data-testid="accounts-data-grid"]',
    );
    await scrollGridUntilRowVisible(accountsGrid, newName);

    // Give the (absent) timeout window time to fire, then assert silence:
    // the SSE confirmation arrived during the in-flight request, so no
    // reconnect and no bootstrap refetch may have happened
    await authedPage.waitForTimeout(4000);
    monitor.expectNone(SSE_STREAM, 'SSE reconnect after slow save');
    monitor.expectNone(BOOTSTRAP, 'bootstrap refetch after slow save');
    monitor.dispose();
  });

  test('a missed SSE confirmation triggers exactly one reconnect, only after the post-response window', async ({
    authedPage,
  }) => {
    const prefix = `SseMiss${Date.now()}`;
    const { accountName } = await setUpAccountFixture(authedPage, prefix);

    // Strip the correlation ID so the SSE event can never match the
    // pending mutation: from the tracker's perspective the confirmation
    // is dropped
    await authedPage.route(ACCOUNT_PUT, async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      const headers = { ...route.request().headers() };
      delete headers['x-correlation-id'];
      const response = await route.fetch({ headers });
      await route.fulfill({ response });
    });

    const streamRequestTimes: number[] = [];
    authedPage.on('request', (r) => {
      if (SSE_STREAM.test(r.url())) streamRequestTimes.push(Date.now());
    });

    const newName = `${prefix} Renamed`;
    const putDone = authedPage.waitForResponse(
      (r) =>
        ACCOUNT_PUT.test(r.url().split('?')[0]) &&
        r.request().method() === 'PUT' &&
        r.ok(),
      { timeout: 20000 },
    );
    const monitor = monitorRequests(authedPage);
    await renameAccountViaUi(authedPage, accountName, newName);
    await putDone;
    const responseAt = Date.now();

    // The 2s confirmation window arms at the response; wait past it plus
    // slack for the reconnect + recovery refetch to happen
    await authedPage.waitForTimeout(6000);

    // Exactly one reconnect, and not before the window elapsed
    expect(
      streamRequestTimes.length,
      `expected exactly 1 SSE reconnect, saw ${streamRequestTimes.length}`,
    ).toBe(1);
    const delta = streamRequestTimes[0] - responseAt;
    expect(
      delta,
      `reconnect fired ${delta}ms after the response; the 2s window must arm at the response, not at request start`,
    ).toBeGreaterThanOrEqual(1500);

    // The designed recovery refetch followed
    monitor.expectSome(
      BOOTSTRAP,
      'bootstrap refetch after missed confirmation',
    );
    monitor.dispose();

    // And the rename itself persisted
    const accountsGrid = authedPage.locator(
      '[data-testid="accounts-data-grid"]',
    );
    await scrollGridUntilRowVisible(accountsGrid, newName);
  });
});
