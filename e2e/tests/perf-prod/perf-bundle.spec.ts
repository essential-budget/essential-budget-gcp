/**
 * Bundle laziness against the production build (overhaul plan Phase D
 * items 1 and 7; pins F-H1, F-H2, F-H3, F-L3 and the boot waterfall).
 *
 * Runs ONLY under playwright.prod.config.ts (vite build + preview):
 * chunk-level assertions are meaningless against the dev server.
 *
 * Service workers are blocked for the whole file: the PWA precaches every
 * chunk in the background, which would make "chunk was never requested"
 * assertions false for reasons unrelated to the code under test.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { createApiClient } from '../../utils/api-factory';
import { monitorRequests } from '../../utils/network-capture';
import {
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

test.use({ serviceWorkers: 'block' });

const EXCEL_CHUNK = /\/excel\.[\w-]+\.js/;
const AG_GRID_CHUNK = /\/ag-grid\.[\w-]+\.(js|css)/;
const LUCIDE_CHUNK = /\/LucideIconMap\.[\w-]+\.js/;
const ES_MX_CHUNK = /\/es-MX\.[\w-]+\.js/;

test.describe('Bundle laziness (production build)', () => {
  test('boot waterfall: login and bootstrap fire in parallel; no heavy chunks at idle', async ({
    authedPage,
  }) => {
    const requestTimes = new Map<string, number>();
    let loginResponseAt = 0;
    authedPage.on('request', (r) => {
      if (/\/api\/users\/login/.test(r.url()))
        requestTimes.set('login', Date.now());
      if (/\/api\/users\/bootstrap/.test(r.url()))
        requestTimes.set('bootstrap', Date.now());
    });
    authedPage.on('response', (r) => {
      if (/\/api\/users\/login/.test(r.url()) && !loginResponseAt)
        loginResponseAt = Date.now();
    });
    const monitor = monitorRequests(authedPage);

    // Cold authenticated load of the dashboard (the gridless landing page)
    await authedPage.goto('/');
    await expect(authedPage.locator('ion-app')).toBeVisible({ timeout: 30000 });
    await authedPage.waitForResponse(
      (r) => /\/api\/users\/bootstrap/.test(r.url()) && r.ok(),
      { timeout: 20000 },
    );
    await authedPage.waitForTimeout(2000); // settle at idle

    // Both boot calls fired, and bootstrap did NOT wait for login to
    // resolve (the parallel boot waterfall)
    expect(requestTimes.has('login')).toBe(true);
    expect(requestTimes.has('bootstrap')).toBe(true);
    expect(loginResponseAt).toBeGreaterThan(0);
    expect(
      requestTimes.get('bootstrap')! <= loginResponseAt,
      'bootstrap must start before the login response lands (parallel boot)',
    ).toBe(true);

    // Interactive without the heavy lazy chunks (F-H1/F-H2/F-H3 smoke)
    monitor.expectNone(EXCEL_CHUNK, 'excel chunk at idle');
    monitor.expectNone(AG_GRID_CHUNK, 'ag-grid chunk at idle on the dashboard');
    monitor.expectNone(LUCIDE_CHUNK, 'lucide icon-map chunk at idle');

    // Entering the first grid page is what pulls in ag-grid (F-H2)
    await authedPage.goto('/tracker/budgets');
    await expect(
      authedPage.locator('[data-testid="budgets-data-grid"]'),
    ).toBeVisible({ timeout: 15000 });
    monitor.expectSome(AG_GRID_CHUNK, 'ag-grid chunk on the first grid page');
    monitor.dispose();
  });

  test('excel chunk loads on first export only (F-H1)', async ({
    authedPage,
  }) => {
    const monitor = monitorRequests(authedPage);

    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);
    const plannerGrid = authedPage.locator('.ag-root-wrapper').first();
    await expect(plannerGrid).toBeVisible({ timeout: 15000 });
    await waitForGridToLoad(plannerGrid);

    // Nothing excel-ish on the boot path
    monitor.expectNone(EXCEL_CHUNK, 'excel chunk before exporting');

    // Open the export menu and run the Excel export
    await authedPage
      .getByRole('button', { name: 'Export to Excel or CSV' })
      .click();
    const exportMenu = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(exportMenu);

    const downloadPromise = authedPage.waitForEvent('download', {
      timeout: 30000,
    });
    await exportMenu.getByText('Export to Excel', { exact: true }).click();
    await downloadPromise;

    // The export pulled the chunk in
    monitor.expectSome(EXCEL_CHUNK, 'excel chunk after the first export');
    monitor.dispose();
  });

  test('lucide icon map loads only for the icon picker (F-H3)', async ({
    authedPage,
  }) => {
    const monitor = monitorRequests(authedPage);

    // The boot-path invariant (no icon-map chunk at idle) is asserted by
    // the boot-waterfall test on the dashboard. Content pages may load the
    // map legitimately whenever USER data contains an icon outside the
    // curated set, so no expectNone here - this test pins that the icon
    // picker pulls the full map in.
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/categories`);
    await expect(authedPage.locator('.tree-container')).toBeVisible({
      timeout: 15000,
    });

    // The icon picker (inside the category modal) is the non-curated
    // surface that needs the full map
    await authedPage
      .getByRole('button', { name: 'Add Category', exact: true })
      .click();
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await modal.getByRole('button', { name: 'Category Icon' }).click();

    // The picker either renders inline or as another modal; either way the
    // full icon map must come in now
    await expect
      .poll(() => monitor.count(LUCIDE_CHUNK), {
        timeout: 15000,
        message: 'icon-map chunk should load when the icon picker opens',
      })
      .toBeGreaterThan(0);
    monitor.dispose();
  });

  test('es-MX locale chunk loads and Spanish strings render (F-L3)', async ({
    authedPage,
  }) => {
    // Switch the user's locale through the API, then boot the app
    const client = await createApiClient();
    const setLocale = async (locale: string) => {
      const res = await client.api.put('/api/users/profile', {
        data: { loc: locale },
      });
      expect(res.ok(), await res.text()).toBe(true);
    };
    await setLocale('es-MX');

    try {
      const monitor = monitorRequests(authedPage);
      await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);
      const accountsGrid = authedPage.locator(
        '[data-testid="accounts-data-grid"]',
      );
      await expect(accountsGrid).toBeVisible({ timeout: 15000 });

      // The real locale chunk is fetched (F-L3: the dynamic import used to
      // emit NOTHING in production builds and silently fell back to en-US)
      await expect
        .poll(() => monitor.count(ES_MX_CHUNK), {
          timeout: 15000,
          message: 'es-MX translations chunk should load for an es-MX user',
        })
        .toBeGreaterThan(0);

      // And the chunk that loaded actually carries the Spanish strings
      // (F-L3's failure mode was an EMPTY emission: the chunk existed in
      // name only and everything silently fell back to en-US). The only
      // UI surface for these strings is the currency validation error,
      // which the account form never displays inline (Save disables on
      // invalid input before the field is marked touched), so the content
      // check is the strongest render-path assertion available.
      const chunkUrl = monitor.matching(ES_MX_CHUNK)[0].url();
      const chunkRes = await authedPage.request.get(chunkUrl);
      expect(chunkRes.ok()).toBe(true);
      expect(await chunkRes.text()).toContain('no es un n');
      monitor.dispose();
    } finally {
      // Restore the shared user's locale for every other spec
      await setLocale('en-US');
      await client.dispose();
    }
  });
});
