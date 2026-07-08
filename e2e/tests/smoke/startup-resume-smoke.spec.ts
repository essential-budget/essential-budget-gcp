/**
 * Startup/resume smoke for the mobile home-load stall incident.
 *
 * The first `/api/users/bootstrap` response is deliberately held. The Home
 * shell, budget list, and independent cards must still render after
 * `/api/users/login` succeeds. A hidden -> visible transition must then start
 * fresh startup-lane reads instead of depending on the held bootstrap.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import type { Page, Route } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

function isApiPath(url: string, path: string): boolean {
  return new URL(url).pathname === path;
}

async function setDocumentHidden(page: Page, hidden: boolean) {
  await page.evaluate((nextHidden) => {
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => nextHidden,
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

test.describe('Startup hydration lanes smoke', () => {
  test('home stays usable when bootstrap stalls and resume refreshes fresh lanes', async ({
    authedPage,
  }) => {
    let heldBootstrap: Route | null = null;
    let bootstrapRequests = 0;
    let budgetListRequests = 0;

    authedPage.on('request', (request) => {
      if (
        request.method() === 'GET' &&
        isApiPath(request.url(), '/api/budgets')
      ) {
        budgetListRequests += 1;
      }
    });

    await authedPage.route('**/api/users/bootstrap', async (route) => {
      bootstrapRequests += 1;

      if (!heldBootstrap) {
        heldBootstrap = route;
        return;
      }

      await route.continue();
    });

    try {
      const initialBudgetList = authedPage.waitForResponse(
        (response) =>
          response.request().method() === 'GET' &&
          isApiPath(response.url(), '/api/budgets') &&
          response.ok(),
      );

      await authedPage.goto('/');
      await initialBudgetList;

      await expect.poll(() => bootstrapRequests).toBe(1);
      await expect.poll(() => budgetListRequests).toBeGreaterThanOrEqual(1);

      const homeGrid = authedPage.locator('.home-cards-grid');
      await expect(homeGrid).toBeVisible({ timeout: 15000 });
      await expect(authedPage.getByText('Dashboard').first()).toBeVisible();

      const budgetCard = authedPage
        .locator('.home-card')
        .filter({ hasText: 'Budgets' })
        .first();
      await expect(budgetCard).toBeVisible();
      await expect(budgetCard.getByText('Test Budget')).toBeVisible({
        timeout: 15000,
      });
      await expect(
        authedPage.getByRole('button', { name: 'Go to Budgets' }),
      ).toBeVisible();
      await expect(
        authedPage.getByText('Recent Receipts', { exact: true }),
      ).toBeVisible();
      await expect(
        authedPage.getByText('Notifications', { exact: true }),
      ).toBeVisible();

      await setDocumentHidden(authedPage, true);

      const resumeBootstrap = authedPage.waitForResponse(
        (response) =>
          response.request().method() === 'GET' &&
          isApiPath(response.url(), '/api/users/bootstrap') &&
          response.ok(),
      );

      await setDocumentHidden(authedPage, false);
      await resumeBootstrap;

      await expect.poll(() => bootstrapRequests).toBeGreaterThanOrEqual(2);
      await expect.poll(() => budgetListRequests).toBeGreaterThanOrEqual(2);
      await expect(homeGrid).toBeVisible();
      await expect(budgetCard.getByText('Test Budget')).toBeVisible();
    } finally {
      await heldBootstrap?.abort('aborted').catch(() => undefined);
      await authedPage.unroute('**/api/users/bootstrap').catch(() => undefined);
    }
  });
});
