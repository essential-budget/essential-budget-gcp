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
import type { Page, TestInfo } from '@playwright/test';

const ROOT = process.env.SCREENSHOT_DIR
  ? resolve(process.env.SCREENSHOT_DIR)
  : resolve(__dirname, '..', 'screenshots');

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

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
