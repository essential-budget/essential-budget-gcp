/**
 * Register a community chart's settings handler with the Reports toolbar so the
 * shared gear icon opens the chart's options menu (geo level, product) - the
 * same mechanism the budget charts use. The gear only appears while `enabled`
 * (the chart is eligible with options to pick); it is cleared on unmount or when
 * the chart goes back to a gate state.
 */

import { useEffect, useState } from 'react';

export function useChartSettingsGear(
  onToolbarSettingsClick: ((handler: (() => void) | null) => void) | undefined,
  enabled: boolean,
): [boolean, (open: boolean) => void] {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!onToolbarSettingsClick) return;
    if (!enabled) {
      onToolbarSettingsClick(() => null);
      return;
    }
    // Double-wrap so React's functional setState does not call it immediately.
    onToolbarSettingsClick(() => () => setIsOpen(true));
    return () => onToolbarSettingsClick(() => null);
  }, [enabled, onToolbarSettingsClick]);

  return [isOpen, setIsOpen];
}
