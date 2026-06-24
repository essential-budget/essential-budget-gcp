/**
 * Receipts list at scale, plus the sort/filter flow (Plan 1 7.4). The other
 * receipt specs seed 1-10 rows, so they never show the list under realistic
 * volume. This spec opens a budget seeded with ~80 historical receipts
 * (seed-e2e-data.ts: LARGE_LIST_BUDGET_ID; 10 merchants x 8, all unattached,
 * none itemized, none needing review) and asserts a dense list renders, that
 * infinite scroll loads past the first page (and composes with a filter), then
 * exercises the Filter and sort sheet end to end: a no-match filter shows the
 * filtered empty state, Clear all restores the list, and a merchant filter
 * narrows it. The server runs the sort/filter + paging; the UI renders pages.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import type { Page } from '@playwright/test';
import { LARGE_LIST_BUDGET_ID } from '../../fixtures/test-users';
import { parkCursor } from '../../utils/test-helpers';

// The hook fetches RECEIPT_LIST_PAGE_SIZE (50) rows per page; the budget holds
// ~80, so a second page is reachable only by scrolling.
const FIRST_PAGE_SIZE = 50;

/** Open the Filter and sort panel. EBToolbar also renders a hidden measurement
 * copy of each item, so the toolbar button must be scoped to the visible one. */
async function openFilterPanel(page: Page): Promise<void> {
  await page.locator('[data-testid="open-receipts-filter"]:visible').click();
  await expect(page.getByTestId('filter-apply')).toBeVisible();
}

/** Scroll the receipts list's own IonContent to the bottom, arming the
 * IonInfiniteScroll that lives in it (the app shell has other ion-content
 * elements, so scope to the one that holds the list). */
async function scrollReceiptsToBottom(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const list = document.querySelector('[data-testid="receipts-list"]');
    const content = (list?.closest('ion-content') ??
      document.querySelector('ion-content')) as
      | (HTMLElement & { getScrollElement?: () => Promise<HTMLElement> })
      | null;
    const el = await content?.getScrollElement?.();
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'auto' });
  });
}

test.describe('Receipts list at scale', () => {
  test('renders a large seeded receipt list', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${LARGE_LIST_BUDGET_ID}/receipts`);

    const rows = authedPage.locator('[data-testid="receipt-row"]:visible');
    await expect(rows.first()).toBeVisible({ timeout: 20000 });

    // The first page (50 rows) renders densely, filling the viewport rather
    // than showing a stub; the rest are reachable by scrolling (next test).
    expect(await rows.count()).toBeGreaterThanOrEqual(25);

    // Idle the pointer so the auto screenshot has no stray hover highlight.
    await parkCursor(authedPage);
  });

  test('scrolling loads past the first page (infinite scroll)', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${LARGE_LIST_BUDGET_ID}/receipts`);
    const rows = authedPage.locator('[data-testid="receipt-row"]:visible');
    await expect(rows.first()).toBeVisible({ timeout: 20000 });

    // Only the first page is loaded up front (~80 seeded, page size 50).
    const firstPage = await rows.count();
    expect(firstPage).toBeLessThanOrEqual(FIRST_PAGE_SIZE);
    expect(firstPage).toBeGreaterThanOrEqual(25);

    // Scrolling to the bottom arms IonInfiniteScroll, which appends the next
    // page; every seeded row becomes reachable past the first page.
    await expect
      .poll(
        async () => {
          await scrollReceiptsToBottom(authedPage);
          return rows.count();
        },
        { timeout: 15000, intervals: [400, 600, 800] },
      )
      .toBeGreaterThan(FIRST_PAGE_SIZE);
  });

  test('infinite scroll composes with a filter', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${LARGE_LIST_BUDGET_ID}/receipts`);
    const rows = authedPage.locator('[data-testid="receipt-row"]:visible');
    await expect(rows.first()).toBeVisible({ timeout: 20000 });

    // Every seeded receipt is un-itemized, so this filter keeps the full ~80
    // (two pages) while running server-side - paging must still work under it.
    await openFilterPanel(authedPage);
    await authedPage.getByTestId('filter-not-itemized').click();
    await authedPage.getByTestId('filter-apply').click();

    await expect(rows.first()).toBeVisible({ timeout: 10000 });
    expect(await rows.count()).toBeLessThanOrEqual(FIRST_PAGE_SIZE);

    await expect
      .poll(
        async () => {
          await scrollReceiptsToBottom(authedPage);
          return rows.count();
        },
        { timeout: 15000, intervals: [400, 600, 800] },
      )
      .toBeGreaterThan(FIRST_PAGE_SIZE);
  });

  test('filtering to a state with no matches shows the empty state, and Clear all restores the list', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${LARGE_LIST_BUDGET_ID}/receipts`);
    const rows = authedPage.locator('[data-testid="receipt-row"]:visible');
    await expect(rows.first()).toBeVisible({ timeout: 20000 });
    const unfiltered = await rows.count();
    expect(unfiltered).toBeGreaterThanOrEqual(25);

    // None of the seeded receipts need review, so this filter returns nothing.
    await openFilterPanel(authedPage);
    await authedPage.getByTestId('filter-needs-review').click();
    await authedPage.getByTestId('filter-apply').click();

    await expect(
      authedPage.getByText('No receipts match these filters'),
    ).toBeVisible({ timeout: 10000 });

    // Clear all returns to the full list.
    await openFilterPanel(authedPage);
    await expect(authedPage.getByTestId('filter-clear')).toBeVisible();
    await authedPage.getByTestId('filter-clear').click();
    await expect(rows.first()).toBeVisible({ timeout: 10000 });
    expect(await rows.count()).toBeGreaterThanOrEqual(25);
  });

  test('filtering by merchant narrows the list to that merchant', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${LARGE_LIST_BUDGET_ID}/receipts`);
    const rows = authedPage.locator('[data-testid="receipt-row"]:visible');
    await expect(rows.first()).toBeVisible({ timeout: 20000 });

    await openFilterPanel(authedPage);
    // The merchant field is an Ionic input; type into its inner control.
    await authedPage
      .getByTestId('filter-merchant')
      .locator('input')
      .fill('Walmart');
    await authedPage.getByTestId('filter-apply').click();

    // Applying the filter kicks off a server-side refetch; the previous
    // unfiltered page (50 rows) lingers in the DOM until it resolves, so poll
    // until the list has settled to the narrowed subset rather than counting
    // the stale page. Each merchant is seeded ~8 times, far below the
    // unfiltered ~80.
    await expect
      .poll(async () => rows.count(), {
        timeout: 10000,
        message: 'merchant filter should narrow the list to the Walmart subset',
      })
      .toBeLessThan(25);
    expect(await rows.count()).toBeGreaterThanOrEqual(1);
    await expect(rows.first()).toContainText('Walmart');
  });
});
