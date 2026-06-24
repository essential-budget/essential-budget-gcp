/**
 * Resolved chart colors for the community charts, read from the SAME source the
 * rest of the receipts UI uses: the live `--ion-color-*` CSS variables (which
 * custom themes - and the e2e themed runs - override on :root). The D3 needs
 * real color strings (not `var(--ion-color-*)`) for interpolation, so this reads
 * the computed values; that guarantees the heatmap matches the dots/bars and
 * follows any theme. Subscribes to the theme context so a theme switch re-reads.
 *
 * Semantics match the receipts token story: down = cheaper = success (green),
 * up = pricier = danger (red).
 */

import { useMemo } from 'react';
import { useTheme } from '@/core/contexts/ThemeContext';

export interface ReceiptChartColors {
  down: string; // cheaper / below the area
  up: string; // pricier / above the area
  warning: string; // the diverging midpoint for the heatmap
}

function readVar(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return v || fallback;
}

export function useReceiptChartColors(): ReceiptChartColors {
  // Re-read whenever the active theme changes (a theme override or switch).
  const { customTheme, isDark } = useTheme();
  return useMemo(
    () => ({
      down: readVar('--ion-color-success', '#2dd36f'),
      up: readVar('--ion-color-danger', '#eb445a'),
      warning: readVar('--ion-color-warning', '#ffc409'),
    }),
    [customTheme.themeId, isDark],
  );
}
