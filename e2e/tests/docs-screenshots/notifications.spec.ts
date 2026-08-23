import { expect, type Page, type Route } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { captureDocShot } from '../../utils/screenshots';
import {
  dismissBudgetEditDialog,
  openNotificationsDialog,
  provokeBudgetRenameError,
} from '../../utils/error-log-staging';
import {
  waitForAppReady,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

/**
 * Notifications documentation screenshots (S13).
 *
 * The invite and Bills Due Soon rows photograph REAL seeded rows (both
 * seeded read so the bell badge stays empty in every other capture, the S10
 * convention). Unread state and a pending app update cannot be seeded
 * without lighting the badge (or the update row) for every user across the
 * whole parallel run, so those frames stage their data with per-page route
 * interception of GET /api/notifications: the live UI renders schema-shaped
 * rows prepended to the page's own real response. Nothing outside these
 * tests sees the staged state.
 *
 * The error log frame stages its one error the same way (per-page route
 * interception, utils/error-log-staging.ts): a budget rename whose PUT is
 * answered with a 400, so the real danger toast is recorded in the live
 * dialog and the budget is never changed.
 */

const STAGED_UNREAD = [
  {
    id: 'aa000000-0000-4000-8000-000000000001',
    type: 'plaid_reauth_required',
    data: {
      itemId: 'aa000000-0000-4000-8000-0000000000aa',
      institutionName: 'Northgate Bank',
      reason: 'login_required',
    },
    readAt: null,
    actionedAt: null,
    responseAction: null,
  },
  {
    id: 'aa000000-0000-4000-8000-000000000002',
    type: 'access_changed',
    data: {
      budgetId: 'aa000000-0000-4000-8000-0000000000bb',
      budgetName: 'Book Club',
      oldPermission: 'view',
      newPermission: 'edit',
      changedByUsername: 'sam-patel',
    },
    readAt: null,
    actionedAt: null,
    responseAction: null,
  },
];

/** Prepend staged unread rows (and optionally a pending app update) to the
 * page's real notifications response. */
async function stageNotifications(
  page: Page,
  options: { appUpdate?: boolean } = {},
): Promise<void> {
  // `*` never crosses a path segment, so this matches the list GET (with or
  // without its currentVersion query) but not /unread-count, /read, /prefs.
  await page.route('**/api/notifications*', async (route: Route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    const response = await route.fetch();
    const body = (await response.json()) as {
      notifications: unknown[];
      unreadCount: number;
    };
    const now = Date.now();
    const staged = STAGED_UNREAD.map((row, index) => ({
      ...row,
      createdAt: new Date(now - (index + 1) * 4 * 60_000).toISOString(),
    }));
    if (options.appUpdate) {
      const url = new URL(route.request().url());
      staged.unshift({
        id: 'aa000000-0000-4000-8000-000000000003',
        type: 'app_update',
        data: {
          currentVersion: url.searchParams.get('currentVersion') ?? '0.0.0',
          newVersion: '99.0.0',
        },
        readAt: null,
        actionedAt: null,
        responseAction: null,
        createdAt: new Date(now - 60_000).toISOString(),
      } as (typeof staged)[number]);
    }
    body.notifications = [...staged, ...body.notifications];
    body.unreadCount += staged.length;
    await route.fulfill({ response, json: body });
  });
}

/** The desktop Notifications page is a two-pane split at >= 60em. */
function isSplitLayout(page: Page): boolean {
  return (page.viewportSize()?.width ?? 0) >= 960;
}

test.describe('Notifications documentation screenshots', () => {
  test('captures the bell badge', async ({ authedPage }) => {
    const page = authedPage as Page;
    await stageNotifications(page);
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const bell = page.getByRole('button', { name: 'Notifications' });
    await expect(bell).toBeVisible();
    await expect(bell.getByText('2', { exact: true })).toBeVisible();
    // Let the budgets grid finish loading so the frame is a settled page,
    // not a spinner.
    await waitForGridToLoad(page.getByTestId('budgets-data-grid'));
    await page.mouse.move(2, 2);
    await captureDocShot(
      page,
      page.locator('ion-header').first(),
      'notifications-badge',
    );
  });

  test('captures the notifications dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await stageNotifications(page);
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Notifications' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(modal.getByText('Unread (2)')).toBeVisible();
    await expect(modal.getByText('Earlier', { exact: true })).toBeVisible();
    await captureDocShot(page, modal, 'notifications-panel');
  });

  test('captures the error log section of the dialog', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    const { modal } = await provokeBudgetRenameError(page, 'Family Budget');
    await dismissBudgetEditDialog(page, modal);
    // The danger toast lingers four seconds and would photograph over the
    // dialog; let it leave before the frame is taken.
    await expect(page.locator('ion-toast').first()).toBeHidden({
      timeout: 10000,
    });
    const dialog = await openNotificationsDialog(page);
    await expect(dialog.getByText('Earlier', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Errors (1)')).toBeVisible();
    await expect(dialog.getByTestId('error-log-item')).toHaveCount(1);
    await captureDocShot(page, dialog, 'notifications-error-log');
  });

  test('captures the notifications page', async ({ authedPage }) => {
    const page = authedPage as Page;
    await stageNotifications(page);
    await page.goto('/user/notifications');
    await waitForAppReady(page);
    await expect(page.getByText('2 unread')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Mark all read' }),
    ).toBeVisible();
    await page.mouse.move(2, 2);
    await captureDocShot(page, page.locator('body'), 'notifications-page');
  });

  test('captures the budget invitation row', async ({ authedPage }) => {
    // The REAL seeded invitation from sam-patel: read but never actioned, so
    // its Accept / Decline / Decline & block buttons render.
    const page = authedPage as Page;
    await page.goto('/user/notifications');
    await waitForAppReady(page);
    if (isSplitLayout(page)) {
      await page
        .locator('.notification-list-item')
        .filter({ hasText: 'Budget Invitation' })
        .click();
      const detail = page.locator('.notification-detail');
      await expect(
        detail.getByRole('button', { name: 'Accept' }),
      ).toBeVisible();
      await captureDocShot(page, detail, 'notifications-invite');
      return;
    }
    const row = page
      .locator('.notification-item')
      .filter({ hasText: 'Budget Invitation' });
    await expect(row.getByRole('button', { name: 'Accept' })).toBeVisible();
    await captureDocShot(page, row, 'notifications-invite');
  });

  test('captures the bills due digest row', async ({ authedPage }) => {
    // The REAL seeded read digest built from the report fixture's bills.
    const page = authedPage as Page;
    await page.goto('/user/notifications');
    await waitForAppReady(page);
    if (isSplitLayout(page)) {
      await page
        .locator('.notification-list-item')
        .filter({ hasText: 'Bills Due Soon' })
        .click();
      const detail = page.locator('.notification-detail');
      await expect(detail.getByText('Electric Bill')).toBeVisible();
      await captureDocShot(page, detail, 'notifications-bills-due');
      return;
    }
    const row = page
      .locator('.notification-item')
      .filter({ hasText: 'Bills Due Soon' });
    // Exact match: the whole row is itself a button whose accessible name
    // ends with the toggle's text.
    await row
      .getByRole('button', { name: 'Show 2 bills', exact: true })
      .click();
    await expect(row.getByText('Electric Bill')).toBeVisible();
    await expect(row.getByText('Hide bills')).toBeVisible();
    await captureDocShot(page, row, 'notifications-bills-due');
  });

  test('captures the app update row', async ({ authedPage }) => {
    const page = authedPage as Page;
    await stageNotifications(page, { appUpdate: true });
    await page.goto('/user/notifications');
    await waitForAppReady(page);
    if (isSplitLayout(page)) {
      await page
        .locator('.notification-list-item')
        .filter({ hasText: 'App Update Available' })
        .click();
      const detail = page.locator('.notification-detail');
      await expect(
        detail.getByRole('button', { name: 'Update Now' }),
      ).toBeVisible();
      await captureDocShot(page, detail, 'notifications-app-update');
      return;
    }
    const row = page
      .locator('.notification-item')
      .filter({ hasText: 'App Update Available' });
    await expect(row.getByRole('button', { name: 'Update Now' })).toBeVisible();
    await captureDocShot(page, row, 'notifications-app-update');
  });
});
