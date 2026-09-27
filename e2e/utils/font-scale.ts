/**
 * Seed the app's font-size preference before the app boots.
 *
 * The Font Size setting (`useFontSize`) persists through Capacitor
 * Preferences, whose web implementation stores it in localStorage under
 * `CapacitorStorage.budgetAppFontSize` as a JSON number. On load the hook
 * reads it and sets the root `font-size` to `16px * scale`, so every rem in
 * the app scales with it. Seeding the key in an init script puts the page in
 * that state from the first frame, the way a returning user who chose a
 * larger size sees it.
 */
import type { BrowserContext, Page } from '@playwright/test';

export const FONT_SIZE_STORAGE_KEY = 'CapacitorStorage.budgetAppFontSize';

/** Seed `scale` (1 is the default, 0.75 to 2 the allowed range) for every page in `context`. */
export async function seedFontScale(
  context: BrowserContext,
  scale: number,
): Promise<void> {
  await context.addInitScript(
    ({ key, value }) => localStorage.setItem(key, value),
    { key: FONT_SIZE_STORAGE_KEY, value: JSON.stringify(scale) },
  );
}

/** The root font size the page is rendering with, in CSS px. */
export async function rootFontSizePx(page: Page): Promise<number> {
  return page.evaluate(() =>
    parseFloat(getComputedStyle(document.documentElement).fontSize),
  );
}
