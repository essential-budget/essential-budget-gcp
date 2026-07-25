/**
 * Series colors for the receipt reports, read from the ACTIVE theme's
 * computed CSS variables so every chart adapts to the applied theme,
 * including custom budget themes (which inject `--eb-theme-palette-N` and
 * the `--ion-color-*` set on :root; the e2e themed captures apply themes the
 * same way). D3/SVG needs concrete color strings, so this reads computed
 * values and re-reads on theme switches.
 *
 * Custom themes: the theme's own published palette is used verbatim (the
 * theme author chose it). Default themes: a curated in-theme order of
 * primary / tertiary / secondary plus their shades and tints, deliberately
 * avoiding the semantic success/warning/danger colors, which the reports
 * reserve for meaning (cheaper/pricier/best), never for series identity.
 */

import { useMemo } from 'react';
import { useTheme } from '@/core/contexts/ThemeContext';

export interface ThemeSeriesColors {
  colors: string[];
  disabled: string;
}

/** Last-resort literals for style-less test environments only; real renders
 * always resolve the computed theme variables. */
const TEST_FALLBACK_SERIES = '#3880ff';
const TEST_FALLBACK_DISABLED = '#9e9e9e';

const DEFAULT_ORDER = [
  '--ion-color-primary',
  '--ion-color-tertiary',
  '--ion-color-secondary',
  '--ion-color-primary-shade',
  '--ion-color-tertiary-shade',
  '--ion-color-secondary-shade',
  '--ion-color-primary-tint',
  '--ion-color-tertiary-tint',
];

export function useThemeSeriesColors(): ThemeSeriesColors {
  const { customTheme, isDark } = useTheme();
  return useMemo(() => {
    if (typeof document === 'undefined') {
      return {
        colors: [TEST_FALLBACK_SERIES],
        disabled: TEST_FALLBACK_DISABLED,
      };
    }
    const styles = getComputedStyle(document.documentElement);
    const read = (name: string) => styles.getPropertyValue(name).trim();
    const disabled = read('--ion-color-medium') || TEST_FALLBACK_DISABLED;

    // A custom theme publishes its own palette; use it verbatim.
    const count = Number.parseInt(read('--eb-theme-palette-count'), 10);
    if (Number.isFinite(count) && count > 0) {
      const palette: string[] = [];
      for (let i = 1; i <= count; i++) {
        const color = read(`--eb-theme-palette-${i}`);
        if (color) palette.push(color);
      }
      if (palette.length >= 2) {
        return { colors: palette, disabled };
      }
    }

    const colors = DEFAULT_ORDER.map(read).filter(Boolean);
    return {
      colors: colors.length > 0 ? colors : [TEST_FALLBACK_SERIES],
      disabled,
    };
  }, [customTheme.themeId, isDark]);
}
