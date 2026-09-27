/**
 * Inject a top safe-area inset (the status bar / notch an installed iOS PWA
 * reports) into a page, so header spacing can be measured the way the phone
 * renders it.
 *
 * Two mechanisms, chosen at runtime and reported back so a spec can record
 * which one it exercised:
 *
 * - `cdp-env` (Chromium only): CDP `Emulation.setSafeAreaInsetsOverride`
 *   makes `env(safe-area-inset-top)` itself return the inset, which is the
 *   closest thing to the device: the app's `:root` maps that env() value onto
 *   `--ion-safe-area-top`, and every consumer reads the variable. The command
 *   is experimental, so it is probed: it must both succeed AND make a probe
 *   element's `env()` padding read the requested value, or we fall back.
 * - `css-variable` (WebKit, or a Chromium whose override did not take):
 *   override `--ion-safe-area-top` on `:root`. WebKit has no env() override,
 *   and every rule this suite measures reads the variable first, so this
 *   exercises the same selectors.
 *
 * The inset applies to the current document. A client-side route change keeps
 * it; a full `page.goto` needs it applied again (the CDP override survives,
 * the style tag does not), so call this after every navigation.
 */
import type { CDPSession, Page } from '@playwright/test';

export type SafeAreaMechanism = 'cdp-env' | 'css-variable';

const STYLE_ID = 'e2e-safe-area-top-override';

/** CDP sessions opened per page, so repeated calls reuse one. */
const sessions = new WeakMap<Page, CDPSession>();

/** What `env(safe-area-inset-top)` resolves to in this document, in CSS px. */
async function readEnvTop(page: Page): Promise<number> {
  return page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top, 0px)';
    document.body.appendChild(probe);
    const value = parseFloat(getComputedStyle(probe).paddingTop) || 0;
    probe.remove();
    return value;
  });
}

/** Try the CDP env() override; true only if env() now reads `top`. */
async function tryCdpOverride(page: Page, top: number): Promise<boolean> {
  if (page.context().browser()?.browserType().name() !== 'chromium') {
    return false;
  }
  try {
    let session = sessions.get(page);
    if (!session) {
      session = await page.context().newCDPSession(page);
      sessions.set(page, session);
    }
    await session.send('Emulation.setSafeAreaInsetsOverride', {
      insets: { top, topMax: top, left: 0, right: 0, bottom: 0 },
    });
  } catch {
    return false;
  }
  return (await readEnvTop(page)) === top;
}

/** Set (or replace) the `--ion-safe-area-top` override style tag. */
async function setVariableOverride(page: Page, top: number): Promise<void> {
  await page.evaluate(
    ({ id, px }) => {
      let tag = document.getElementById(id);
      if (!tag) {
        tag = document.createElement('style');
        tag.id = id;
        document.head.appendChild(tag);
      }
      tag.textContent = `:root { --ion-safe-area-top: ${px}px !important; }`;
    },
    { id: STYLE_ID, px: top },
  );
}

/** Remove the variable override, if one was set. */
async function clearVariableOverride(page: Page): Promise<void> {
  await page.evaluate((id) => document.getElementById(id)?.remove(), STYLE_ID);
}

/**
 * Apply a top inset of `top` CSS pixels to the current document and wait a
 * frame for layout. Returns the mechanism that produced it.
 */
export async function applySafeAreaTop(
  page: Page,
  top: number,
): Promise<SafeAreaMechanism> {
  let mechanism: SafeAreaMechanism;
  if (await tryCdpOverride(page, top)) {
    // A stale variable override from an earlier call would shadow env().
    await clearVariableOverride(page);
    mechanism = 'cdp-env';
  } else {
    await setVariableOverride(page, top);
    mechanism = 'css-variable';
  }
  // Let style recalculation and layout settle before anything is measured.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const applied = await page.evaluate(() =>
    parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        '--ion-safe-area-top',
      ),
    ),
  );
  // A mechanism that silently did nothing would let every inset assertion
  // pass at "0 == 0"; fail loudly instead.
  if (mechanism === 'css-variable' && applied !== top) {
    throw new Error(
      `safe-area override did not take: --ion-safe-area-top reads ${applied}px, expected ${top}px`,
    );
  }
  return mechanism;
}
