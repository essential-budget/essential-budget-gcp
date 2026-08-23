/**
 * Organized screenshot capture for the whole e2e suite.
 *
 * When CAPTURE_SCREENSHOTS is set, every test saves a screenshot of its final
 * state (see the afterEach in `fixtures/auth.fixture.ts`), and capture specs can
 * save extra named crops. Files are organized as:
 *
 *   <root>/<project>/<suite>/<test>.png
 *
 *   - root:    SCREENSHOT_DIR (default `e2e/screenshots`)
 *   - project: the Playwright project (mobile-chrome, chromium, ...), so phone
 *              and desktop renders of the same test never collide
 *   - suite:   the spec file, e.g. `receipt-viewer`
 *   - test:    the describe path + test title, slugified
 *
 * The tree is gitignored: it is a local artifact for eyeballing responsive
 * rendering, not committed reference data.
 */

import { mkdirSync } from 'fs';
import { basename, dirname, join, resolve } from 'path';
import type { Locator, Page, TestInfo } from '@playwright/test';

const ROOT = process.env.SCREENSHOT_DIR
  ? resolve(process.env.SCREENSHOT_DIR)
  : resolve(__dirname, '..', 'screenshots');

/** Exported for global-setup.ts, which wipes per-project capture folders and
 * must derive the same folder name from a project name. */
export function screenshotSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

const slug = screenshotSlug;

/** Spec file basename without `.spec.ts`, e.g. `receipt-community-charts`. */
function suiteOf(testInfo: TestInfo): string {
  return slug(basename(testInfo.file).replace(/\.spec\.ts$/, ''));
}

/**
 * The describe path + test title, slugified and joined. `titlePath` is
 * `[file, ...describes, title]`; the file and project name are dropped so the
 * name is just the human-readable test path.
 */
function testNameOf(testInfo: TestInfo): string {
  const parts = testInfo.titlePath.filter(
    (part) =>
      !!part &&
      part !== testInfo.project.name &&
      !part.endsWith('.spec.ts') &&
      !part.endsWith('.ts'),
  );
  return slug(parts.join(' ')) || slug(testInfo.title) || 'test';
}

/**
 * Resolve (and create the folder for) the organized path of a screenshot.
 * Pass `name` for an extra crop within a test (suffixed onto the test name).
 */
export function screenshotPath(testInfo: TestInfo, name?: string): string {
  const dir = join(ROOT, slug(testInfo.project.name), suiteOf(testInfo));
  mkdirSync(dir, { recursive: true });
  const file = name
    ? `${testNameOf(testInfo)}-${slug(name.replace(/\.png$/i, ''))}`
    : testNameOf(testInfo);
  return join(dir, `${file}.png`);
}

/**
 * Save a screenshot of one page to its organized path. Best-effort: a capture
 * failure must never fail the test, and a blank/closed page is skipped.
 */
export async function captureScreenshot(
  page: Page,
  testInfo: TestInfo,
  options: { name?: string; fullPage?: boolean } = {},
): Promise<void> {
  try {
    if (page.isClosed() || page.url() === 'about:blank') return;
    // Let late fade-ins / chart transitions settle so the shot is not caught
    // mid-animation. Best-effort: if the page closes during the wait, bail.
    await page.waitForTimeout(350).catch(() => {});
    if (page.isClosed()) return;
    // D-104: wait for every image to be decoded so no shot catches a partial render.
    await page.evaluate(() =>
      Promise.all(
        Array.from(document.images).map((img) =>
          img.decode().catch(() => undefined),
        ),
      ),
    );
    const path = screenshotPath(testInfo, options.name);
    await page.screenshot({ path, fullPage: options.fullPage ?? false });
    await testInfo.attach(options.name ?? 'screenshot', {
      path,
      contentType: 'image/png',
    });
  } catch {
    // Intentionally swallowed - screenshots are an artifact, not an assertion.
  }
}

/**
 * Capture a page only when capture is enabled (CAPTURE_SCREENSHOTS). Multi-context
 * fixtures (strangerPage, secondClientPage, ...) call this in their teardown,
 * BEFORE they close their context: those pages live in a separate browser context
 * that is torn down before the default-page auto-capture runs, so they cannot be
 * reached afterwards. `name` keeps each page distinct under the one test.
 */
export async function captureIfEnabled(
  page: Page,
  testInfo: TestInfo,
  name?: string,
): Promise<void> {
  if (!screenshotsEnabled) return;
  await captureScreenshot(page, testInfo, { name });
}

/** True when this run should capture screenshots (CAPTURE_SCREENSHOTS set). */
export const screenshotsEnabled = !!process.env.CAPTURE_SCREENSHOTS;

export const screenshotRoot = ROOT;

async function waitForOverlayOpaque(target: Locator): Promise<void> {
  const overlay = target.locator(
    'xpath=ancestor-or-self::*[self::ion-modal or self::ion-alert or self::ion-action-sheet or self::ion-popover][1]',
  );
  if ((await overlay.count()) === 0) return;
  await overlay.evaluate(
    (element) =>
      new Promise<void>((resolve, reject) => {
        let frames = 0;
        const check = () => {
          if (getComputedStyle(element).opacity === '1') {
            requestAnimationFrame(() => resolve());
          } else if (frames++ >= 120) {
            reject(new Error('Overlay did not finish fading in'));
          } else {
            requestAnimationFrame(check);
          }
        };
        check();
      }),
  );
}

/**
 * Capture one deterministic help-documentation frame. The target is used as
 * the settled-state contract before the full viewport is captured.
 */
export async function captureDocShot(
  page: Page,
  target: Locator,
  id: string,
  options: { preserveState?: boolean; preserveScroll?: boolean } = {},
): Promise<void> {
  if (page.isClosed()) throw new Error(`Cannot capture ${id}: page is closed`);
  await target.waitFor({ state: 'visible' });
  await waitForOverlayOpaque(target);
  // For a target taller than the viewport, scrollIntoViewIfNeeded re-anchors
  // the frame and undoes any positioning the test set up (e.g. scrolling a
  // long card so its last rows are in view). preserveScroll keeps the
  // caller's scroll position.
  if (!options.preserveScroll) await target.scrollIntoViewIfNeeded();
  await target.evaluate(
    (element) =>
      new Promise<void>((done) => {
        let prior = element.getBoundingClientRect().toJSON();
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const current = element.getBoundingClientRect().toJSON();
            if (JSON.stringify(prior) !== JSON.stringify(current)) {
              prior = current;
            }
            done();
          });
        });
      }),
  );
  const dir = join(ROOT, 'docs');
  mkdirSync(dir, { recursive: true });
  const { docsVariant, docsDevice } = await page.evaluate(() => {
    const win = window as typeof window & {
      __DOC_SCREENSHOT_VARIANT__?: 'light' | 'dark';
      __DOC_SCREENSHOT_DEVICE__?: 'desktop';
    };
    return {
      docsVariant: win.__DOC_SCREENSHOT_VARIANT__,
      docsDevice: win.__DOC_SCREENSHOT_DEVICE__,
    };
  });
  // `-dark` stays the TRAILING suffix (`id-desktop-dark.png`) so the help
  // site's theme swap (`src.replace(/-dark\.png$/)`) works for both devices.
  const deviceId = docsDevice === 'desktop' ? `${id}-desktop` : id;
  const filename =
    docsVariant === 'dark' ? `${deviceId}-dark.png` : `${deviceId}.png`;
  const needsFreezeStyle =
    options.preserveState ||
    (await target.evaluate(
      (element) =>
        element.closest(
          'ion-modal, ion-alert, ion-action-sheet, ion-popover',
        ) !== null,
    ));
  // D-104: wait for every image to be decoded so the shot never catches a partially rendered image.
  await page.evaluate(() =>
    Promise.all(
      Array.from(document.images).map((img) =>
        img.decode().catch(() => undefined),
      ),
    ),
  );
  await page.screenshot({
    path: join(dir, filename),
    // Playwright's animation fast-forward removes the rendered contents of a
    // settled Ionic overlay for the duration of the screenshot. Freeze those
    // frames with CSS instead so the interactive overlay remains visible.
    animations: needsFreezeStyle ? 'allow' : 'disabled',
    ...(needsFreezeStyle && {
      style: `
        *, *::before, *::after {
          animation-delay: 0s !important;
          animation-duration: 0s !important;
          caret-color: transparent !important;
          transition: none !important;
        }
      `,
    }),
  });
}
