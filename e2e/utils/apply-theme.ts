/**
 * Apply a saved theme to a Playwright context the same way the app does.
 *
 * The app's ThemeContext (apps/mobile/src/core/contexts/ThemeContext.tsx)
 * applies a custom theme by mapping its palette to Ionic CSS variables via
 * `generateIonicColorOverrides` and setting them as custom properties on
 * <html>. We reuse those exact shared utils here and inject the result with an
 * init script that runs before the app boots, so a themed e2e run exercises the
 * real token path: the receipts UI reads `var(--ion-color-*)`, so its charts,
 * badges, and percentages re-color to the theme just like they do for a real
 * user who selected a community or AI theme. No default-palette shortcut.
 *
 * Input is a theme backup file (the app's own export format), so a new theme can
 * be dropped in test-data/ and pointed at via a project's `metadata.themeFile`.
 */

import { readFileSync } from 'node:fs';
import type { BrowserContext } from '@playwright/test';
import {
  themeVariantToCssProperties,
  generateIonicColorOverrides,
  generateIonicFontOverrides,
} from '@my-eb-app/shared';
import type { ThemeVariant } from '@my-eb-app/shared/schemas/budget-tracker';

interface ThemeBackupFile {
  theme: { data: { light: ThemeVariant; dark: ThemeVariant } };
}

/**
 * Build the full set of CSS custom properties the app would apply for a theme
 * variant - identical to ThemeContext's `allProperties` (theme vars + Ionic
 * color overrides + font override).
 */
export function computeThemeProperties(
  themeFilePath: string,
  variantName: 'light' | 'dark' = 'light',
): Record<string, string> {
  const parsed = JSON.parse(
    readFileSync(themeFilePath, 'utf-8'),
  ) as ThemeBackupFile;
  const variant = parsed.theme.data[variantName];
  return {
    ...themeVariantToCssProperties(variant),
    ...generateIonicColorOverrides(variant.colors),
    ...generateIonicFontOverrides(variant.typography),
  };
}

/**
 * Inject the theme into every page of a context before app scripts run. Sets
 * the computed custom properties on <html> and flips the `eb-custom-theme`
 * class (matching ThemeContext) so the default `:not(.eb-custom-theme)` rules
 * in main.scss step aside. Re-applies on DOMContentLoaded in case Ionic toggles
 * its palette class during hydration.
 */
export async function addThemeInitScript(
  context: BrowserContext,
  themeFilePath: string,
  variantName: 'light' | 'dark' = 'light',
): Promise<void> {
  const properties = computeThemeProperties(themeFilePath, variantName);
  await context.addInitScript((props: Record<string, string>) => {
    const apply = () => {
      const root = document.documentElement;
      // Init scripts run at document-start, where <html> may not be parsed yet;
      // bail quietly and let the deferred listeners below apply it.
      if (!root) return;
      root.classList.remove('ion-palette-dark');
      root.classList.add('eb-custom-theme');
      for (const key of Object.keys(props)) {
        root.style.setProperty(key, props[key]);
      }
    };
    apply();
    // Always register both: documentElement exists by DOMContentLoaded, and the
    // load re-assert wins back the vars if the app touches them during boot.
    document.addEventListener('DOMContentLoaded', apply);
    window.addEventListener('load', apply);
  }, properties);
}
