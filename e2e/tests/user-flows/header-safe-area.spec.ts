/**
 * Header spacing under a top safe-area inset (R011, the installed iOS PWA).
 *
 * On an iPhone home-screen install the status bar reports a top inset, and
 * the app pads its header by that inset so the logo clears the status bar.
 * The rule that did it matched the first toolbar of EVERY `ion-header`, and
 * six pages (Receipts and a receipt, Shopping Lists and a list, Recipes and a
 * recipe) render a second, page-level header BELOW the app header. Those
 * page toolbars took the inset too, so each showed an empty band the height
 * of the status bar between the two headers.
 *
 * The inset belongs to exactly one element: the app header's own toolbar.
 * Every page here is measured at inset 0 and 62 (an iPhone Pro's status bar),
 * at the default font size and at 1.5x, and must show:
 *   - the app-header toolbar padded by exactly the inset, logo below it;
 *   - the page toolbar with no top padding, the same height at both insets,
 *     and starting where the app header ends (no band between them);
 *   - a StandardModalLayout toolbar untouched by the inset.
 *
 * Falsified 2026-09-25 against the unchanged tree (chromium, inset injected
 * through the CDP env() override): the Receipts toolbar's computed
 * `padding-top` read the injected 62px, which is the milestone's required
 * confirmation of the mechanism. Wrong fixes each fail
 * here: deleting the rule (app toolbar padding 0 at inset 62), scoping with
 * `:first-of-type` or leaving any page header in scope (page toolbar padded),
 * and a hardcoded header height (the height check at both insets / 1.5x).
 */
import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures/auth.fixture';
import { INSIGHTS_BUDGET_ID, TEST_BUDGET_ID } from '../../fixtures/test-users';
import { createApiClient } from '../../utils/api-factory';
import { applySafeAreaTop } from '../../utils/safe-area';
import { rootFontSizePx, seedFontScale } from '../../utils/font-scale';
import {
  waitForAppReady,
  waitForModalInteractive,
} from '../../utils/test-helpers';

/** An iPhone Pro's portrait status-bar inset, in CSS px. */
const INSET = 62;
/** Sub-pixel rounding allowance (the toolbar border is 0.55px). */
const TOLERANCE_PX = 1;

interface HeaderMetrics {
  appToolbarPaddingTop: number;
  appHeaderBottom: number;
  logoTop: number;
  pageToolbarPaddingTop: number;
  pageToolbarTop: number;
  pageToolbarHeight: number;
}

/** Read both headers' geometry for the visible page toolbar `testId`. */
async function measure(page: Page, testId: string): Promise<HeaderMetrics> {
  return page.evaluate((id) => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const one = <T extends Element>(selector: string): T => {
      const el = Array.from(document.querySelectorAll<T>(selector)).find(
        visible,
      );
      if (!el) throw new Error(`no visible element for ${selector}`);
      return el;
    };
    const appHeader = one<HTMLElement>('ion-header.app-header');
    const appToolbar = one<HTMLElement>(
      'ion-header.app-header > .app-header-toolbar',
    );
    const logo = one<HTMLElement>('ion-header.app-header .logo');
    const pageToolbar = one<HTMLElement>(`[data-testid="${id}"]`);
    const pageBox = pageToolbar.getBoundingClientRect();
    return {
      appToolbarPaddingTop: parseFloat(getComputedStyle(appToolbar).paddingTop),
      appHeaderBottom: appHeader.getBoundingClientRect().bottom,
      logoTop: logo.getBoundingClientRect().top,
      pageToolbarPaddingTop: parseFloat(
        getComputedStyle(pageToolbar).paddingTop,
      ),
      pageToolbarTop: pageBox.top,
      pageToolbarHeight: pageBox.height,
    };
  }, testId);
}

/**
 * Measure once the geometry has stopped moving. Ionic animates an entering
 * page (a slide and fade) for a few hundred ms after a route change, and a
 * font-scale change reflows the header, so a single read can land mid-slide
 * and report a gap that is not there. Two identical reads 100ms apart mean
 * layout has settled; geometry that never settles is itself a failure.
 */
async function measureSettled(
  page: Page,
  testId: string,
): Promise<HeaderMetrics> {
  const same = (a: HeaderMetrics, b: HeaderMetrics) =>
    (Object.keys(a) as (keyof HeaderMetrics)[]).every(
      (key) => Math.abs(a[key] - b[key]) < 0.1,
    );
  let previous = await measure(page, testId);
  for (let attempt = 0; attempt < 30; attempt++) {
    await page.waitForTimeout(100);
    const next = await measure(page, testId);
    if (same(previous, next)) return next;
    previous = next;
  }
  throw new Error(`header geometry for ${testId} never settled`);
}

function expectHeadersAt(inset: number, m: HeaderMetrics): void {
  expect(
    m.appToolbarPaddingTop,
    `app-header toolbar is padded by the inset (${inset}px)`,
  ).toBeCloseTo(inset, 0);
  expect(
    m.logoTop,
    `the logo sits below the status bar (${inset}px)`,
  ).toBeGreaterThanOrEqual(inset - TOLERANCE_PX);
  expect(
    m.pageToolbarPaddingTop,
    `the page toolbar takes no inset (${inset}px)`,
  ).toBe(0);
  expect(
    Math.abs(m.pageToolbarTop - m.appHeaderBottom),
    `the page toolbar starts where the app header ends (${inset}px)`,
  ).toBeLessThanOrEqual(TOLERANCE_PX);
}

interface PageCase {
  name: string;
  toolbar: string;
  /** Navigate to the page; returns a cleanup for anything it created. */
  open: (page: Page) => Promise<(() => Promise<void>) | void>;
}

const receiptsUrl = `/tracker/budget/${INSIGHTS_BUDGET_ID}/receipts`;

const PAGES: PageCase[] = [
  {
    name: 'Receipts',
    toolbar: 'receipts-toolbar',
    open: async (page) => {
      await page.goto(receiptsUrl);
    },
  },
  {
    name: 'a receipt',
    toolbar: 'receipt-detail-toolbar',
    open: async (page) => {
      await page.goto(receiptsUrl);
      await waitForAppReady(page);
      // Rows open through their explicit chevron ("Open <store>").
      await page
        .getByRole('button', { name: /^Open / })
        .filter({ visible: true })
        .first()
        .click();
    },
  },
  {
    name: 'Shopping Lists',
    toolbar: 'shopping-lists-toolbar',
    open: async (page) => {
      await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/shopping-lists`);
    },
  },
  {
    name: 'a shopping list',
    toolbar: 'shopping-detail-toolbar',
    open: async (page) => {
      const client = await createApiClient();
      const res = await client.api.post(
        `/api/budgets/${TEST_BUDGET_ID}/shopping-lists`,
        { data: { nm: `Safe Area List ${Date.now()}` } },
      );
      expect(res.ok()).toBe(true);
      const { id } = (await res.json()) as { id: string };
      await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/shopping-lists/${id}`);
      return async () => {
        await client.api.delete(
          `/api/budgets/${TEST_BUDGET_ID}/shopping-lists/${id}`,
        );
        await client.dispose();
      };
    },
  },
  {
    name: 'Recipes',
    toolbar: 'recipes-toolbar',
    open: async (page) => {
      await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/recipes`);
    },
  },
  {
    name: 'a recipe',
    toolbar: 'recipe-detail-toolbar',
    open: async (page) => {
      const client = await createApiClient();
      const res = await client.api.post(
        `/api/budgets/${TEST_BUDGET_ID}/recipes`,
        { data: { title: `Safe Area Recipe ${Date.now()}` } },
      );
      expect(res.ok()).toBe(true);
      const { id } = (await res.json()) as { id: string };
      await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/recipes/${id}`);
      return async () => {
        await client.api.delete(`/api/budgets/${TEST_BUDGET_ID}/recipes/${id}`);
        await client.dispose();
      };
    },
  },
];

for (const scale of [1, 1.5]) {
  test.describe(`Header safe area at font scale ${scale}`, () => {
    for (const pageCase of PAGES) {
      test(`${pageCase.name}: only the app header takes the inset`, async ({
        authedPage,
      }, testInfo) => {
        const page = authedPage;
        if (scale !== 1) await seedFontScale(page.context(), scale);
        const cleanup = await pageCase.open(page);
        try {
          await waitForAppReady(page);
          await expect(
            page
              .locator(`[data-testid="${pageCase.toolbar}"]`)
              .filter({ visible: true })
              .first(),
          ).toBeVisible({ timeout: 20000 });
          // The seeded scale must actually be live, or the 1.5x pass would
          // silently repeat the 1x one.
          expect(await rootFontSizePx(page)).toBeCloseTo(16 * scale, 1);

          await applySafeAreaTop(page, 0);
          const atZero = await measureSettled(page, pageCase.toolbar);
          const mechanism = await applySafeAreaTop(page, INSET);
          const atInset = await measureSettled(page, pageCase.toolbar);
          testInfo.annotations.push({
            type: 'safe-area',
            description: `inset injected via ${mechanism}`,
          });

          expectHeadersAt(0, atZero);
          expectHeadersAt(INSET, atInset);
          expect(
            Math.abs(atInset.pageToolbarHeight - atZero.pageToolbarHeight),
            'the page toolbar is the same height with and without the inset',
          ).toBeLessThanOrEqual(TOLERANCE_PX);
        } finally {
          if (cleanup) await cleanup();
        }
      });
    }
  });
}

test('a StandardModalLayout toolbar is untouched by the inset', async ({
  authedPage,
}) => {
  const page = authedPage;
  await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/recipes`);
  await waitForAppReady(page);
  await page.getByRole('button', { name: 'New recipe' }).click();
  // StandardModalLayout puts its class on the ion-modal host itself.
  const modal = page
    .locator('ion-modal.standard-modal-layout.show-modal')
    .last();
  await waitForModalInteractive(modal);
  const toolbar = modal.locator('.eb-toolbar').first();
  await expect(toolbar).toBeVisible();

  const read = () =>
    toolbar.evaluate((el) => ({
      paddingTop: parseFloat(getComputedStyle(el).paddingTop),
      height: el.getBoundingClientRect().height,
    }));
  await applySafeAreaTop(page, 0);
  const atZero = await read();
  await applySafeAreaTop(page, INSET);
  const atInset = await read();

  // Ionic positions modals for the safe area itself; a header rule reaching
  // the modal toolbar would double it (the NOTE beside the rule in main.scss).
  expect(atInset.paddingTop, 'modal toolbar padding is unchanged').toBe(
    atZero.paddingTop,
  );
  expect(atInset.paddingTop).toBeLessThan(INSET);
  expect(Math.abs(atInset.height - atZero.height)).toBeLessThanOrEqual(
    TOLERANCE_PX,
  );
});
