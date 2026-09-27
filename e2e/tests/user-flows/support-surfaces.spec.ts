/**
 * Support & Feedback surfaces follow the app's layout and stay readable
 * (R016, D-127; bug batch L12).
 *
 * The report, on an installed iPhone in the dark palette: the list's "Open"
 * pill looked like a button that did nothing; the thread put the ticket's
 * subject in the app header as a subtitle chip and the back arrow in the
 * header too; the user's own message was dark blue text on a dark blue fill;
 * the reply sat under a horizontal rule; and the send form's notes were a
 * fixed size far below the rest of the app, ignoring the Font Size setting.
 *
 * What is measured here, on the RENDERED page (computed styles and boxes):
 *   - list rows open through the standard chevron IconButton and the status
 *     is plain text, not a button or inside one;
 *   - the thread's back control is in one `.eb-toolbar` of its own, outside
 *     the app header's toolbar, and nothing renders a `.budget-chip`;
 *   - the message body, time, author and the attachment failure line clear
 *     WCAG AA (4.5:1) against what they are actually read on, in the light
 *     palette (`chromium`), the dark palette (`chromium-dark`,
 *     `mobile-chrome-dark`) and a custom theme (the Medieval theme applied
 *     through the app's own token path, on the `chromium` run);
 *   - at font scale 1.5 the notes, field labels, the reply and message
 *     textareas and the message body are 1.5x their size at scale 1
 *     (±0.5px), and none is under 0.875 of the root size.
 *
 * DATA. The support reads are answered at the network boundary with a
 * thread built here and parsed with the shared `TicketWithThreadSchema`, so
 * a contract change fails this spec instead of drifting past it. Stubbing is
 * what makes a STAFF message (which only the staff desk can write) and a
 * failed screenshot (which needs a storage failure) available on every run
 * without spending the user's real 10-per-day ticket quota; the real create
 * round trip is `smoke/support-ticket-create.spec.ts`.
 *
 * Wrong fixes each fail here: restoring the primary-tint fill (dark palette
 * contrast), a fixed-pixel note (no growth at 1.5x), putting the back
 * control back in the app header (toolbar check), or a status chip that is
 * a button (list check).
 */
import type { Locator, Page, Route } from '@playwright/test';
import { resolve } from 'node:path';
import { getContrastRatio } from '@my-eb-app/shared';
import {
  TicketListSchema,
  TicketWithThreadSchema,
  type SupportContext,
  type TicketWithThread,
} from '@my-eb-app/shared/schemas/support';
import { test, expect } from '../../fixtures/auth.fixture';
import { addThemeInitScript } from '../../utils/apply-theme';
import { rootFontSizePx, seedFontScale } from '../../utils/font-scale';
import { captureIfEnabled } from '../../utils/screenshots';
import { waitForModalInteractive } from '../../utils/test-helpers';

const TICKET_ID = '5e0c1a2b-3c4d-4e5f-8a6b-7c8d9e0f1a2b';
const USER_MESSAGE_ID = '6f1d2b3c-4d5e-4f60-9b7c-8d9e0f1a2b3c';
const STAFF_MESSAGE_ID = '7a2e3c4d-5e6f-4071-8c8d-9e0f1a2b3c4d';
const ATTACHMENT_ID = '8b3f4d5e-6f70-4182-9d9e-0f1a2b3c4d5e';
const SUBJECT =
  'Fonts on the feedback form are too small to read. All fonts must follow the app font scale.';
const MIN_CONTRAST = 4.5;
const LARGE_SCALE = 1.5;
const FONT_TOLERANCE_PX = 0.5;
const MIN_ROOT_FRACTION = 0.875;
const MEDIEVAL_THEME = resolve(
  __dirname,
  '../../../test-data/Medieval_theme_2026-06-14.json',
);

/** Every capsule field nullable, as the strict schema allows (none shown). */
const CONTEXT: SupportContext = {
  appVersion: '1.9.1209',
  platform: 'web',
  route: '/user/support',
  userAgent: null,
  locale: 'en-US',
  timezone: 'America/Denver',
  isPremium: null,
  tier: null,
  accountAgeDays: null,
  lastLoginAt: null,
  plaidLinked: null,
  lastPlaidSyncAt: null,
  lastPlaidSyncStatus: null,
  budgetCount: null,
  receiptCount: null,
  recentErrors: null,
  _degraded: [],
};

function buildThread(): TicketWithThread {
  const now = Date.now();
  const at = (minutesAgo: number) =>
    new Date(now - minutesAgo * 60_000).toISOString();
  return TicketWithThreadSchema.parse({
    ticket: {
      id: TICKET_ID,
      category: 'bug',
      status: 'pending',
      subject: SUBJECT,
      providedName: null,
      source: 'modal',
      context: CONTEXT,
      createdAt: at(30),
      updatedAt: at(5),
      firstResponseAt: at(5),
      solvedAt: null,
      closedAt: null,
    },
    messages: [
      {
        id: USER_MESSAGE_ID,
        ticketId: TICKET_ID,
        authorRole: 'user',
        body: 'Fonts on the feedback form are too small to read. All fonts must be bound to the font scale of the app.',
        createdAt: at(30),
      },
      {
        id: STAFF_MESSAGE_ID,
        ticketId: TICKET_ID,
        authorRole: 'staff',
        body: 'Thanks, we can see it too. Here is what we captured.',
        createdAt: at(5),
      },
    ],
    attachments: [
      {
        id: ATTACHMENT_ID,
        ticketId: TICKET_ID,
        messageId: STAFF_MESSAGE_ID,
        mime: 'image/png',
        sizeBytes: 461,
        createdAt: at(5),
      },
    ],
  });
}

/** Answer the support reads with the thread above; the rest stays real. */
async function stubSupportReads(page: Page): Promise<void> {
  const thread = buildThread();
  const list = TicketListSchema.parse({ tickets: [thread.ticket] });
  const json = (route: Route, body: unknown) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  await page.route(/\/api\/support\/tickets(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return json(route, list);
  });
  await page.route(
    new RegExp(`/api/support/tickets/${TICKET_ID}(\\?.*)?$`),
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return json(route, thread);
    },
  );
  // The screenshot's bytes fail, so the thread shows its failure line.
  await page.route(
    new RegExp(`/api/support/tickets/${TICKET_ID}/attachments/`),
    (route) =>
      route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'STORAGE_UNAVAILABLE' }),
      }),
  );
}

async function openThread(page: Page): Promise<void> {
  await page.goto(`/user/support/${TICKET_ID}`);
  await expect(page.locator('[data-testid="support-message"]')).toHaveCount(2, {
    timeout: 15000,
  });
  await expect(page.getByText("This image couldn't be loaded.")).toBeVisible({
    timeout: 15000,
  });
}

interface Reading {
  color: string;
  readAgainst: string;
}

/** The text colour and the first painted background behind it. */
async function readColors(locator: Locator): Promise<Reading> {
  return locator.evaluate((el) => {
    const transparent = (c: string) =>
      c === 'rgba(0, 0, 0, 0)' || c === 'transparent';
    let bg = getComputedStyle(el).backgroundColor;
    let node: Element | null = el;
    while (node && transparent(bg)) {
      node = node.parentElement;
      bg = node ? getComputedStyle(node).backgroundColor : '';
    }
    if (!node || transparent(bg)) {
      bg = getComputedStyle(document.body).backgroundColor;
    }
    return {
      color: getComputedStyle(el).color,
      readAgainst: transparent(bg) ? 'rgb(255, 255, 255)' : bg,
    };
  });
}

async function expectReadable(name: string, locator: Locator): Promise<void> {
  await expect(locator).toBeVisible();
  const { color, readAgainst } = await readColors(locator);
  const ratio = getContrastRatio(color, readAgainst);
  expect(
    ratio,
    `${name}: ${color} on ${readAgainst} is ${ratio.toFixed(2)}:1`,
  ).toBeGreaterThanOrEqual(MIN_CONTRAST);
}

/** Every text in the thread the report named, contrast-checked. */
async function expectThreadReadable(page: Page): Promise<void> {
  for (const author of ['user', 'staff'] as const) {
    const bubble = page.locator(
      `[data-testid="support-message"][data-author="${author}"]`,
    );
    await expectReadable(
      `${author} body`,
      bubble.locator('.support-message__body'),
    );
    await expectReadable(
      `${author} time`,
      bubble.locator('.support-message__time'),
    );
    await expectReadable(
      `${author} author`,
      bubble.locator('.support-message__author'),
    );
  }
  await expectReadable(
    'attachment failure line',
    page.locator('.support-attachment-image__failed'),
  );
}

/** Reload at `scale` (init scripts run in order, so the last seed wins). */
async function reloadAtScale(page: Page, scale: number): Promise<void> {
  await seedFontScale(page.context(), scale);
  await page.reload();
  await expect.poll(() => rootFontSizePx(page)).toBe(16 * scale);
}

const fontPx = (locator: Locator) =>
  locator.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

/** The thread's text elements the report's font complaint covers. */
async function measureThread(page: Page): Promise<Record<string, number>> {
  await openThread(page);
  const composer = page.locator('.support-thread__composer');
  return {
    'message body': await fontPx(
      page.locator('.support-message__body').first(),
    ),
    'message time': await fontPx(
      page.locator('.support-message__time').first(),
    ),
    status: await fontPx(page.locator('[data-testid="ticket-status"]')),
    'attachment failure line': await fontPx(
      page.locator('.support-attachment-image__failed'),
    ),
    'reply label': await fontPx(
      composer.getByText('Your reply', { exact: true }),
    ),
    'reply textarea': await fontPx(composer.locator('textarea')),
    'screenshots label': await fontPx(
      composer.getByText('Screenshots (up to 3)', { exact: true }),
    ),
  };
}

/** The send form's notes, labels and textarea. */
async function measureSendForm(page: Page): Promise<Record<string, number>> {
  await page.goto('/user/support');
  await page.locator('[data-testid="support-compose"]').click();
  const modal = page.locator('ion-modal.show-modal').last();
  await waitForModalInteractive(modal);
  const result = {
    'form: category label': await fontPx(
      modal.getByText('What is this about?', { exact: true }),
    ),
    'form: message label': await fontPx(
      modal.getByText('Your message', { exact: true }),
    ),
    'form: message textarea': await fontPx(modal.locator('textarea')),
    'form: disclosure note': await fontPx(
      modal.getByText(/We'll include your app version/),
    ),
    'form: reply note': await fontPx(modal.getByText(/We read every message/)),
    'form: screenshots label': await fontPx(
      modal.getByText('Screenshots (up to 3)', { exact: true }),
    ),
  };
  // Nothing under "Add screenshot" names a version any more (R016).
  expect(await modal.innerText()).not.toMatch(/App v\d/);
  await page.keyboard.press('Escape');
  return result;
}

test.describe('Support surfaces (R016)', () => {
  test.beforeEach(async ({ authedPage }) => {
    await stubSupportReads(authedPage);
  });

  test('list rows open through the chevron and the status is plain text', async ({
    authedPage,
  }, testInfo) => {
    await authedPage.goto('/user/support');
    const row = authedPage.locator('[data-testid="support-ticket-row"]');
    await expect(row).toHaveCount(1, { timeout: 15000 });

    // The row is not itself a button; its one control is the chevron.
    await expect(row.locator('button')).toHaveCount(1);
    const chevron = row.locator('[data-testid="support-ticket-open"]');
    await expect(chevron).toHaveClass(/eb-list-row-chevron/);
    await expect(chevron).toHaveAttribute('aria-label', `Open ${SUBJECT}`);

    const status = row.locator('[data-testid="ticket-status"]');
    await expect(status).toHaveText('Open');
    expect(
      await status.evaluate(
        (el) =>
          el.tagName.toLowerCase() === 'ion-note' &&
          el.closest('button, a, [role="button"], ion-chip') === null,
      ),
    ).toBe(true);
    await expectReadable('list status', status);
    await captureIfEnabled(authedPage, testInfo, 'support-list');

    await chevron.click();
    await expect(authedPage).toHaveURL(
      new RegExp(`/user/support/${TICKET_ID}`),
    );
  });

  test('the thread keeps navigation out of the header and every text readable', async ({
    authedPage,
  }, testInfo) => {
    await openThread(authedPage);

    // One page toolbar holds the back control, outside the app header's own.
    const back = authedPage.locator('[data-testid="support-thread-back"]');
    await expect(back).toBeVisible();
    const placement = await back.evaluate((el) => {
      const toolbar = el.closest('.eb-toolbar');
      return {
        inToolbar: toolbar !== null,
        toolbarIsAppHeader:
          toolbar?.classList.contains('app-header-toolbar') ?? false,
        insideAppHeaderToolbar: el.closest('.app-header-toolbar') !== null,
        toolbarTestId: toolbar?.getAttribute('data-testid') ?? null,
      };
    });
    expect(placement).toEqual({
      inToolbar: true,
      toolbarIsAppHeader: false,
      insideAppHeaderToolbar: false,
      toolbarTestId: 'support-thread-toolbar',
    });
    await expect(
      authedPage.locator('[data-testid="support-thread-toolbar"]'),
    ).toHaveCount(1);

    // No subtitle chip: the subject is a heading in the content, in full.
    await expect(authedPage.locator('.budget-chip')).toHaveCount(0);
    const subject = authedPage.locator(
      '[data-testid="support-thread-subject"]',
    );
    await expect(subject).toHaveText(SUBJECT);
    expect(await subject.evaluate((el) => el.closest('ion-header'))).toBeNull();

    await expect(
      authedPage.locator('[data-testid="ticket-status"]'),
    ).toHaveText('Waiting for you');
    await expectThreadReadable(authedPage);
    await expectReadable(
      'thread status',
      authedPage.locator('[data-testid="ticket-status"]'),
    );
    await captureIfEnabled(authedPage, testInfo, 'support-thread');

    await back.click();
    await expect(authedPage).not.toHaveURL(
      new RegExp(`/user/support/${TICKET_ID}`),
    );
  });

  test('stays readable under a custom theme', async ({
    authedPage,
  }, testInfo) => {
    // One themed pass is enough: the theme replaces the palette the other
    // projects vary, so it runs on the light desktop project only.
    test.skip(
      testInfo.project.name !== 'chromium',
      'themed pass runs on chromium',
    );
    await addThemeInitScript(authedPage.context(), MEDIEVAL_THEME);
    await openThread(authedPage);
    expect(
      await authedPage.evaluate(() =>
        document.documentElement.classList.contains('eb-custom-theme'),
      ),
    ).toBe(true);
    await expectThreadReadable(authedPage);
    await captureIfEnabled(authedPage, testInfo, 'support-thread-themed');
  });

  test('text grows with the Font Size setting and never drops below 0.875 root', async ({
    authedPage,
  }) => {
    test.setTimeout(90_000);
    await seedFontScale(authedPage.context(), 1);
    await authedPage.goto('/user/support');
    await expect.poll(() => rootFontSizePx(authedPage)).toBe(16);
    const base = {
      ...(await measureThread(authedPage)),
      ...(await measureSendForm(authedPage)),
    };

    await reloadAtScale(authedPage, LARGE_SCALE);
    const large = {
      ...(await measureThread(authedPage)),
      ...(await measureSendForm(authedPage)),
    };

    for (const [name, px] of Object.entries(base)) {
      expect(
        px,
        `${name}: ${px}px at 1x is under ${MIN_ROOT_FRACTION} of 16px`,
      ).toBeGreaterThanOrEqual(16 * MIN_ROOT_FRACTION - FONT_TOLERANCE_PX);
      expect(
        Math.abs(large[name] - px * LARGE_SCALE),
        `${name}: ${px}px at 1x, ${large[name]}px at ${LARGE_SCALE}x`,
      ).toBeLessThanOrEqual(FONT_TOLERANCE_PX);
    }
  });
});
