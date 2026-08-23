/**
 * The bottom tab bar and the END of every scrolling surface (audit P1-2).
 *
 * The audit read four captures as "content sliced by the tab bar". Each shows
 * a scroll container whose visible edge sits exactly at the tab bar's top,
 * photographed at whatever scroll position the test left it in, and a still
 * cannot tell that apart from content that is genuinely unreachable under
 * the bar. These checks settle it by measurement: scroll each surface to its
 * end and require its last painted element to finish at or above the tab
 * bar's top edge.
 *
 * They also pin the fix the plan forbids. A blanket `padding-bottom` on
 * `ion-content` would "clear" every list while double-padding the surfaces
 * that already end exactly where they should: the receipt detail is one (its
 * reading column pads its own bottom), and that check reads the inset off the
 * page's ion-content directly so a page-wide one fails it.
 *
 * Falsified 2026-08-22 on the chromium project against both wrong states:
 * with the tab bar made to overlay the content (absolute, bottom 0) the
 * planner grid and the 80-row receipts list fail (the drawer and footer checks only see that state when
 * their content is long enough to reach the bar, so those two carry the
 * detection weight); with a blanket 4rem inset under ion-content the detail
 * page's padding check fails at 64px. Measured on the unmodified code, every
 * check passes on both the phone and the desktop project: the audit's
 * captures were scroll position, not content under the bar (run-state D14).
 */
import { test, expect } from '../../fixtures/auth.fixture';
import type { Locator, Page } from '@playwright/test';
import {
  COMMUNITY_BUDGET_ID,
  INSIGHTS_BUDGET_ID,
  LARGE_LIST_BUDGET_ID,
  TEST_BUDGET_ID,
} from '../../fixtures/test-users';
import {
  scrollIonContentToEnd,
  waitForAppReady,
} from '../../utils/test-helpers';
import { captureIfEnabled } from '../../utils/screenshots';

const chartRoute = (budgetId: string, chartName: string) =>
  `/tracker/budget/${budgetId}/reports/charts/${chartName}`;

/** A sub-pixel rounding allowance; anything past it is content under the bar. */
const TOLERANCE_PX = 1;

/** Top edge of the visible bottom tab bar, in CSS pixels. */
async function tabBarTop(page: Page): Promise<number> {
  const bar = page
    .locator('ion-tab-bar.tabs-bar')
    .filter({ visible: true })
    .first();
  await expect(bar).toBeVisible({ timeout: 15000 });
  const box = await bar.boundingBox();
  if (!box) throw new Error('the tab bar has no box');
  return box.y;
}

/**
 * Scroll a container to its TRUE end. One `scrollTop = scrollHeight` is not
 * enough for the grid: AG Grid measures row heights lazily, so the first jump
 * lands short and the next render grows `scrollHeight` again. Done when the
 * viewport reaches the extent AND two consecutive reads agree, within a
 * deadline, so a slow render under parallel load waits rather than fails.
 */
async function scrollToEnd(container: Locator, timeout = 15000): Promise<void> {
  await expect(container).toBeVisible({ timeout });
  const deadline = Date.now() + timeout;
  let last = '';
  let stable = 0;
  while (Date.now() < deadline && stable < 2) {
    const now = await container.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      el.dispatchEvent(new Event('scroll', { bubbles: true }));
      const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      return `${atEnd}:${el.scrollTop}/${el.scrollHeight}`;
    });
    await container.page().waitForTimeout(150);
    stable = now === last && now.startsWith('true') ? stable + 1 : 0;
    last = now;
  }
}

/** The `padding-bottom` ion-content applies to its scroller, in CSS pixels. */
async function ionContentBottomPadding(content: Locator): Promise<number> {
  return content.evaluate(async (el) => {
    const scroller = await (el as HTMLIonContentElement).getScrollElement();
    return parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
  });
}

/** Bottom edge of the lowest painted element matching `selector` inside `container`. */
async function lowestBottom(
  container: Locator,
  selector: string,
): Promise<number> {
  return container.evaluate((el, sel) => {
    let bottom = -Infinity;
    for (const node of Array.from(el.querySelectorAll<HTMLElement>(sel))) {
      const r = node.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) bottom = Math.max(bottom, r.bottom);
    }
    return bottom;
  }, selector);
}

async function expectDrawerEndClearsTabBar(page: Page): Promise<void> {
  const drawer = page
    .locator('[data-testid="chart-legend-scroll"]')
    .filter({ visible: true })
    .first();
  await scrollToEnd(drawer);
  const barTop = await tabBarTop(page);
  // Every leaf element: the last row, the footnote's last line, whatever the
  // legend ends with.
  const end = await lowestBottom(drawer, '*');
  expect(end, 'the legend drawer ends above the tab bar').toBeLessThanOrEqual(
    barTop + TOLERANCE_PX,
  );
}

test.describe('Tab bar inset', () => {
  test('the reports legend drawer ends above the tab bar', async ({
    authedPage,
  }) => {
    await authedPage.goto(chartRoute(TEST_BUDGET_ID, 'account-balance'));
    await waitForAppReady(authedPage);
    await expectDrawerEndClearsTabBar(authedPage);
  });

  test('the community area-prices footnote ends above the tab bar', async ({
    authedPage,
  }) => {
    await authedPage.goto(chartRoute(COMMUNITY_BUDGET_ID, 'receipt-area'));
    await waitForAppReady(authedPage);
    await expectDrawerEndClearsTabBar(authedPage);
  });

  test('the community stores footnote ends above the tab bar', async ({
    authedPage,
  }) => {
    await authedPage.goto(chartRoute(COMMUNITY_BUDGET_ID, 'receipt-stores'));
    await waitForAppReady(authedPage);
    await expectDrawerEndClearsTabBar(authedPage);
  });

  test('the last history grid row ends above the tab bar', async ({
    authedPage,
  }) => {
    // The audit's fourth capture was the History page (its spec navigates
    // to /history), not the planner; both grids are measured.
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/history`);
    await waitForAppReady(authedPage);
    const viewport = authedPage
      .locator('.ag-body-viewport')
      .filter({ visible: true })
      .first();
    await scrollToEnd(viewport);
    const barTop = await tabBarTop(authedPage);
    const lastRowBottom = await lowestBottom(viewport, '.ag-row');
    expect(
      lastRowBottom,
      'the last history row ends above the tab bar',
    ).toBeLessThanOrEqual(barTop + TOLERANCE_PX);
  });

  test('the last planner grid row ends above the tab bar', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);
    await waitForAppReady(authedPage);
    const viewport = authedPage
      .locator('.ag-body-viewport')
      .filter({ visible: true })
      .first();
    await scrollToEnd(viewport);
    const barTop = await tabBarTop(authedPage);
    const lastRowBottom = await lowestBottom(viewport, '.ag-row');
    expect(
      lastRowBottom,
      'the last grid row ends above the tab bar',
    ).toBeLessThanOrEqual(barTop + TOLERANCE_PX);
  });

  test('the receipt detail total line sits below its cards, ends above the tab bar, and its page carries no tab-bar inset', async ({
    authedPage,
  }, testInfo) => {
    // The page pads its own bottom (the reading column's padding), so the last
    // content already ends clear of the bar. A page-wide inset on top of that
    // would lift it further; this bounds the gap so that wrong fix fails here.
    // (The footer was a sticky bar with its own safe-area padding until slice
    // 2.2 put it in the column's flow below the cards; the bound holds either
    // way.)
    await authedPage.goto(`/tracker/budget/${INSIGHTS_BUDGET_ID}/receipts`);
    await waitForAppReady(authedPage);
    // Rows open through their explicit chevron ("Open <store>"); the row body
    // is reserved for swipe gestures.
    await authedPage
      .getByRole('button', { name: /^Open / })
      .filter({ visible: true })
      .first()
      .click();
    const footer = authedPage
      .locator('[data-testid="association-footer"]')
      .filter({ visible: true })
      .first();
    await expect(footer).toBeVisible({ timeout: 20000 });
    const content = await scrollIonContentToEnd(authedPage);
    const barTop = await tabBarTop(authedPage);
    const box = await footer.boundingBox();
    if (!box) throw new Error('the footer has no box');
    expect(
      box.y + box.height,
      'the footer ends above the tab bar',
    ).toBeLessThanOrEqual(barTop + TOLERANCE_PX);
    // The forbidden fix, asserted directly: a tab-bar-sized inset under this
    // page's ion-content would stack on the column's own bottom padding.
    // Ordinary page padding is a few pixels; the tab bar is 4rem.
    expect(
      await ionContentBottomPadding(content),
      'no tab-bar inset under the receipt detail content',
    ).toBeLessThanOrEqual(16);

    // Slice 2.2 (audit P1-4, confirmed on a device): the "Added to Budget"
    // line was a sticky footer that rose into view over the receipt's own
    // fields and the Receipt Line Items heading while the page scrolled. It
    // is the last thing in the column now and scrolls with it.
    expect(
      await footer.evaluate((el) => getComputedStyle(el).position),
      'the total line is not pinned',
    ).not.toBe('sticky');
    await captureIfEnabled(
      authedPage,
      testInfo,
      'receipt-detail-scrolled-to-end',
    );
    // The check the old CSS fails: back at the top of a receipt taller than
    // the viewport, the total line waits below the fold. Pinned, it sat at
    // the viewport's bottom edge from the first frame (the audit's shot).
    await content.evaluate((el) =>
      (el as HTMLIonContentElement).scrollToTop(0),
    );
    const scroller = await content.evaluate(async (el) => {
      const s = await (el as HTMLIonContentElement).getScrollElement();
      return { scrollHeight: s.scrollHeight, clientHeight: s.clientHeight };
    });
    const topBox = await footer.boundingBox();
    if (!topBox) throw new Error('the footer has no box at the top');
    if (scroller.scrollHeight > scroller.clientHeight + topBox.height) {
      // The fold is the scroller's visible bottom, which is the tab bar's
      // top, not the viewport's edge: pinned, the line sat right above that
      // edge; in flow it starts at or below it.
      expect(
        topBox.y,
        'at the top of a long receipt the total line is below the fold, not pinned into view',
      ).toBeGreaterThanOrEqual(barTop - TOLERANCE_PX);
    } else {
      // A page that does not scroll never had a pin scenario (the desktop
      // two-column layout with the seeded receipts is one: the review card is
      // pinned on the left and the short association column never overflows),
      // so the behavioural check is live on the phone projects and the
      // computed-position read above covers the rest. Say so rather than pass
      // silently.
      testInfo.annotations.push({
        type: 'note',
        description:
          'page does not scroll on this project: the below-the-fold check did not apply; the not-sticky read did',
      });
    }
  });

  test('the last row of a long receipts list ends above the tab bar', async ({
    authedPage,
  }) => {
    // An ordinary ion-content list page (80 receipts), for the plain case
    // the drawer and the grid do not cover.
    await authedPage.goto(`/tracker/budget/${LARGE_LIST_BUDGET_ID}/receipts`);
    await waitForAppReady(authedPage);
    await expect(
      authedPage.locator('[data-testid="receipt-row"]:visible').first(),
    ).toBeVisible({ timeout: 20000 });
    const content = await scrollIonContentToEnd(authedPage);
    const barTop = await tabBarTop(authedPage);
    const lastRowBottom = await lowestBottom(
      content,
      '[data-testid="receipt-row"]',
    );
    expect(
      lastRowBottom,
      'the last receipt row ends above the tab bar',
    ).toBeLessThanOrEqual(barTop + TOLERANCE_PX);
  });
});
