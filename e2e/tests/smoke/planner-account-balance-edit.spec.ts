/**
 * Planner header balance edit after a resolve (R005a/b).
 *
 * The reported bug: resolve an event, then edit the account balance from the
 * planner's account-balance header, and the save fails with "modified by
 * another user" although nobody else touched it. Resolving bumps the
 * account's version, and the planner opened the editor with the version it
 * had before the resolve (a frozen grid-header callback), so every save was a
 * stale-version PUT and the server rejected it with 409.
 *
 * This walks the real flow on an isolated budget: resolve an event, edit the
 * balance from the header, save, edit and save again straight away, wait,
 * then reopen and save once more. Every account PUT must succeed.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import type { Page } from '@playwright/test';
import {
  createApiClient,
  createBudgetWithData,
  deleteBudget,
} from '../../utils/api-factory';
import {
  clickSaveAndWaitForResponse,
  resolveEvent,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

/** ISO date `offset` days from today, so the events sit in the forecast. */
function dayFromToday(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}

async function editBalanceFromHeader(
  page: Page,
  accountName: string,
  value: string,
): Promise<void> {
  const header = page
    .locator('.account-balance-header-content')
    .filter({ hasText: accountName })
    .first();
  await header.locator('.account-balance').click();

  const modal = page.locator('ion-modal.show-modal').last();
  await waitForModalInteractive(modal);
  await expect(modal).toContainText('Edit Account');

  const balanceInput = modal
    .locator('ion-input input[placeholder*="$"]')
    .first();
  await balanceInput.click();
  await balanceInput.fill(value);

  // Throws on a 4xx/5xx response, with the body, instead of timing out.
  await clickSaveAndWaitForResponse(page, modal, 'account');
  await expect(modal).not.toBeVisible({ timeout: 10000 });
}

test.describe('Planner account balance edit (smoke)', () => {
  test('resolve, then edit the balance from the header repeatedly without a conflict', async ({
    authedPage,
  }) => {
    const prefix = `BalEdit-${Date.now()}`;
    const client = await createApiClient();
    // Two events, so the planner keeps its account columns after one resolves.
    const { budget } = await createBudgetWithData(client, prefix, [
      {
        nm: `${prefix} Rent`,
        category: 'expense',
        sch: [{ amt: 25000, rep: false, on: dayFromToday(2) }],
      },
      {
        nm: `${prefix} Phone`,
        category: 'expense',
        sch: [{ amt: 5000, rep: false, on: dayFromToday(5) }],
      },
    ]);
    const checkingName = `${prefix} Checking`; // opens at $1,000.00

    const accountPutStatuses: number[] = [];
    authedPage.on('response', (response) => {
      const path = new URL(response.url()).pathname;
      if (
        response.request().method() === 'PUT' &&
        /\/api\/budgets\/[^/]+\/accounts\/[^/]+$/.test(path)
      ) {
        accountPutStatuses.push(response.status());
      }
    });

    try {
      await authedPage.goto(`/tracker/budget/${budget.id}/planner/grid`);
      const grid = authedPage.locator('.ag-root-wrapper').first();
      await expect(grid).toBeVisible({ timeout: 15000 });
      await waitForGridToLoad(grid);

      // Resolving the $250 expense moves the balance AND bumps the version.
      await resolveEvent(authedPage, `${prefix} Rent`);
      const header = authedPage
        .locator('.account-balance-header-content')
        .filter({ hasText: checkingName })
        .first();
      await expect(header).toContainText('$750.00', { timeout: 10000 });

      // Save, then edit and save again straight away.
      await editBalanceFromHeader(authedPage, checkingName, '700');
      await expect(header).toContainText('$700.00', { timeout: 10000 });
      await editBalanceFromHeader(authedPage, checkingName, '650');
      await expect(header).toContainText('$650.00', { timeout: 10000 });

      // Let every SSE echo land, then reopen and save once more.
      await authedPage.waitForTimeout(2500);
      await editBalanceFromHeader(authedPage, checkingName, '600');
      await expect(header).toContainText('$600.00', { timeout: 10000 });

      expect(accountPutStatuses).toHaveLength(3);
      for (const status of accountPutStatuses) {
        expect(status).toBeGreaterThanOrEqual(200);
        expect(status).toBeLessThan(300);
      }
    } finally {
      await deleteBudget(client, budget.id);
      await client.dispose();
    }
  });
});
