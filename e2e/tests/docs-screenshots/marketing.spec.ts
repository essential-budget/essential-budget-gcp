import { expect, type Page, type TestInfo } from '@playwright/test';
import {
  marketingCaptureId,
  type MarketingCaptureSize,
  type MarketingFeaturePageName,
  type MarketingFeatureName,
  type MarketingVariant,
} from '../../../packages/doc-screenshots/src/manifest';
import {
  openBuildReview,
  showReceiptsSync,
  stageReadyReceiptsFirstBudget,
} from '../../utils/receipt-first-staging';
import { DOCS_ICON_SET_ID } from '../../../scripts/database/e2e/seed-doc-screenshot-data';
import { test } from '../../fixtures/auth.fixture';
import { captureDocShot } from '../../utils/screenshots';
import {
  clickGridRow,
  waitForAppReady,
  waitForGridToLoad,
} from '../../utils/test-helpers';

async function openSampleBudget(page: Page): Promise<string> {
  await page.goto('/tracker/budgets');
  await waitForAppReady(page);
  const grid = page.locator('[data-testid="budgets-data-grid"]');
  await expect(grid).toBeVisible({ timeout: 15000 });
  await waitForGridToLoad(grid);
  const row = grid
    .locator('.ag-row')
    .filter({ hasText: 'Sample Budget' })
    .first();
  await expect(row).toBeVisible({ timeout: 10000 });
  await clickGridRow(row);
  const open = page.getByRole('button', { name: 'Open Budget', exact: true });
  await expect(open).toBeEnabled();
  await open.click();
  await expect(page).toHaveURL(/\/tracker\/budget\/[^/]+\/planner/);
  const match = page.url().match(/\/tracker\/budget\/([^/]+)/);
  if (!match) throw new Error('Could not resolve the Sample Budget id');
  return match[1];
}

async function setBuiltInVariant(page: Page, dark: boolean): Promise<void> {
  await page.evaluate((value) => {
    localStorage.setItem(
      'CapacitorStorage.budgetAppTheme',
      JSON.stringify(value),
    );
  }, dark);
  await page.reload();
  await waitForAppReady(page);
  if (dark) {
    await expect(page.locator('html')).toHaveClass(/ion-palette-dark/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/ion-palette-dark/);
  }
}

async function captureMarketingPair(
  page: Page,
  testInfo: TestInfo,
  feature: MarketingFeatureName | MarketingFeaturePageName,
  ready: () => Promise<void>,
  previewName?: 'WebPreview' | 'MobilePreview' | 'AndroidPreview',
  /**
   * What to photograph. Defaults to the whole page. A view whose subject is
   * an Ionic overlay MUST name the overlay instead: `captureDocShot` only
   * freezes overlay animation frames when the target itself is inside one,
   * and a page-level target photographs the settled overlay as empty.
   */
  targetOf?: (page: Page) => ReturnType<Page['locator']>,
): Promise<void> {
  const size = testInfo.project.name.replace(
    'marketing-',
    '',
  ) as MarketingCaptureSize;
  const variants: readonly (readonly [boolean, MarketingVariant])[] = [
    [false, 'LightMode'],
    [true, 'DarkMode'],
  ];
  for (const [dark, variant] of variants) {
    await setBuiltInVariant(page, dark);
    await ready();
    await captureDocShot(
      page,
      targetOf ? targetOf(page) : page.locator('body'),
      marketingCaptureId(feature, size, variant),
    );
    if (previewName) {
      await captureDocShot(
        page,
        page.locator('body'),
        marketingCaptureId(previewName, size, variant),
      );
    }
  }
}

async function waitForPlanner(page: Page, view: 'grid' | 'calendar') {
  await waitForAppReady(page);
  const target =
    view === 'grid'
      ? page.locator('.ag-root-wrapper').filter({ visible: true }).first()
      : page
          .locator('.planner-calendar, .fc')
          .filter({ visible: true })
          .first();
  await expect(target).toBeVisible({ timeout: 20000 });
}

async function waitForReport(
  page: Page,
  title: string,
  chartSelector: string,
): Promise<void> {
  await waitForAppReady(page);
  await expect(
    page.getByText(/^Loading history/).filter({ visible: true }),
  ).toHaveCount(0, { timeout: 20000 });
  await expect(
    page.getByText(title, { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible({ timeout: 20000 });
  await expect(
    page
      .locator(`.chart-full-container ${chartSelector}`)
      .filter({ visible: true })
      .first(),
  ).toBeVisible({ timeout: 20000 });
}

async function scrollSankeyToEvents(page: Page): Promise<void> {
  const svg = page
    .locator('.chart-full-container svg')
    .filter({ visible: true })
    .first();
  await expect(svg).toBeVisible();
  await svg.evaluate((node) => {
    const container = node.parentElement;
    if (!container) throw new Error('Sankey scroll container was not found');
    container.scrollLeft = container.scrollWidth;
  });
  await expect
    .poll(() =>
      svg.evaluate((node) => {
        const container = node.parentElement;
        if (!container) return false;
        const maxScroll = container.scrollWidth - container.clientWidth;
        return container.scrollLeft >= maxScroll - 1;
      }),
    )
    .toBe(true);
}

async function scrollUpcomingBillsToUrgencyMix(page: Page): Promise<void> {
  const svg = page
    .locator('.chart-full-container svg')
    .filter({ has: page.locator('rect.bar'), visible: true })
    .first();
  await expect.poll(() => svg.locator('rect.bar').count()).toBeGreaterThan(3);
  await svg.locator('..').dispatchEvent('wheel', {
    bubbles: true,
    cancelable: true,
    clientX: 400,
    clientY: 300,
    ctrlKey: true,
    deltaY: 40,
  });
  await expect
    .poll(() =>
      svg.evaluate((node) => new DOMMatrix(getComputedStyle(node).transform).a),
    )
    .toBeLessThan(0.9);
  const visibleColorCount = await svg.evaluate((node) => {
    const container = node.parentElement;
    if (!container) throw new Error('Bar chart scroll container was not found');
    const scale = new DOMMatrix(getComputedStyle(node).transform).a;
    const bars = Array.from(node.querySelectorAll<SVGRectElement>('rect.bar'))
      .map((bar) => ({
        color: getComputedStyle(bar).fill,
        x: Number(bar.getAttribute('x') || 0) * scale,
        width: Number(bar.getAttribute('width') || 0) * scale,
      }))
      .sort((a, b) => a.x - b.x);
    let best = { colorCount: 0, left: 0 };
    for (const bar of bars) {
      const left = Math.max(0, bar.x - container.clientWidth * 0.1);
      const right = left + container.clientWidth;
      const colors = new Set(
        bars
          .filter((candidate) => candidate.x >= left)
          .filter((candidate) => candidate.x + candidate.width <= right)
          .map((candidate) => candidate.color),
      );
      if (colors.size > best.colorCount) {
        best = { colorCount: colors.size, left };
      }
    }
    container.scrollLeft = best.left;
    return best.colorCount;
  });
  expect(visibleColorCount).toBeGreaterThanOrEqual(4);
}

test.describe('Marketing screenshots', () => {
  test('captures PlannerGrid', async ({ authedPage }, testInfo) => {
    const page = authedPage as Page;
    const budgetId = await openSampleBudget(page);
    await page.goto(`/tracker/budget/${budgetId}/planner/grid`);
    await captureMarketingPair(
      page,
      testInfo,
      'PlannerGrid',
      () => waitForPlanner(page, 'grid'),
      testInfo.project.name === 'marketing-desktop' ? 'WebPreview' : undefined,
    );
  });

  test('captures CalendarView', async ({ authedPage }, testInfo) => {
    const page = authedPage as Page;
    const budgetId = await openSampleBudget(page);
    await page.goto(`/tracker/budget/${budgetId}/planner/calendar`);
    await captureMarketingPair(page, testInfo, 'CalendarView', () =>
      waitForPlanner(page, 'calendar'),
    );
  });

  const reports: readonly [MarketingFeatureName, string, string, string][] = [
    ['PieChart', 'category', 'All Expenses by Category', 'svg path'],
    ['BarChart', 'unresolved-expenses', 'Unresolved Expenses', 'svg'],
    [
      'CashFlow',
      'cashflow-bars',
      'Cash Flow Bar Chart',
      'svg.cash-flow-chart-svg',
    ],
    ['AccountBalances', 'account-balance', 'Account Balances', 'svg path'],
    ['FlowDiagram', 'cashflow-sankey', 'Cash Flow Diagram', 'svg path'],
  ];

  for (const [feature, chartId, title, chartSelector] of reports) {
    test(`captures ${feature}`, async ({ authedPage }, testInfo) => {
      const page = authedPage as Page;
      const budgetId = await openSampleBudget(page);
      await page.goto(`/tracker/budget/${budgetId}/reports/charts/${chartId}`);
      if (feature === 'BarChart') {
        await page.evaluate(() => {
          localStorage.setItem('CapacitorStorage.charts-period-type', 'yearly');
        });
      }
      const mobilePreview =
        testInfo.project.name === 'marketing-mobile' && feature === 'CashFlow'
          ? 'AndroidPreview'
          : testInfo.project.name === 'marketing-mobile' &&
              feature === 'AccountBalances'
            ? 'MobilePreview'
            : undefined;
      await captureMarketingPair(
        page,
        testInfo,
        feature,
        async () => {
          await waitForReport(page, title, chartSelector);
          if (feature === 'BarChart') {
            await scrollUpcomingBillsToUrgencyMix(page);
          }
          if (feature === 'FlowDiagram') await scrollSankeyToEvents(page);
        },
        mobilePreview,
      );
    });
  }

  test('captures Icons', async ({ authedPage }, testInfo) => {
    const page = authedPage as Page;
    await page.goto(`/icon-sets/${DOCS_ICON_SET_ID}`);
    await captureMarketingPair(page, testInfo, 'Icons', async () => {
      await waitForAppReady(page);
      await expect(
        page.getByText('Family Icons', { exact: true }).first(),
      ).toBeVisible({
        timeout: 20000,
      });
      await expect(page.getByRole('grid')).toBeVisible();
      await expect(page.getByText('Armchair', { exact: true })).toBeVisible();
    });
  });

  /**
   * Feature-page captures for eb-app /features/receipt-based-budgeting.
   * Unlike every other marketing view, these cannot use the Sample Budget:
   * the proposal cards only render in a receipts-first budget holding
   * enough parsed receipts, so the shared staging helper builds one through
   * the real fork + upload + parse pipeline (the same fixture the docs
   * captures use). Tablet is skipped: the feature page pairs one phone and
   * one desktop image, matching the Learn screenshot pairs.
   */
  // Home-page carousel slide (marketingFeatureNames), so unlike the feature
  // page pair below this one MUST also capture at tablet: the carousel's
  // <picture> has a tablet <source>, and a missing -Tablet.jpg 404s between
  // 769px and 1024px. The Build review is the slide because it is the view
  // that only this feature has; the Receipts list alone reads as any receipt
  // app.
  test('captures ReceiptBudgeting', async ({ browser }, testInfo) => {
    test.setTimeout(360_000);
    const context = await browser.newContext({
      viewport: testInfo.project.use.viewport,
    });
    const fixture = await stageReadyReceiptsFirstBudget(context);
    try {
      const { page, budgetId } = fixture;
      await captureMarketingPair(
        page,
        testInfo,
        'ReceiptBudgeting',
        async () => {
          await showReceiptsSync(page, budgetId);
          await openBuildReview(page);
        },
        undefined,
        (target) => target.locator('ion-modal.show-modal').last(),
      );
    } finally {
      await fixture.dispose();
      await context.close();
    }
  });

  test('captures the Receipt-Based Budgeting feature views', async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name === 'marketing-tablet',
      'The feature page uses phone + desktop pairs only.',
    );
    test.setTimeout(360_000);
    const context = await browser.newContext({
      viewport: testInfo.project.use.viewport,
    });
    const fixture = await stageReadyReceiptsFirstBudget(context);
    try {
      const { page, budgetId } = fixture;
      await captureMarketingPair(page, testInfo, 'ReceiptBudgetReady', () =>
        showReceiptsSync(page, budgetId),
      );
      await captureMarketingPair(
        page,
        testInfo,
        'ReceiptBudgetReview',
        async () => {
          await showReceiptsSync(page, budgetId);
          await openBuildReview(page);
        },
        undefined,
        (target) => target.locator('ion-modal.show-modal').last(),
      );
    } finally {
      await fixture.dispose();
      await context.close();
    }
  });
});
