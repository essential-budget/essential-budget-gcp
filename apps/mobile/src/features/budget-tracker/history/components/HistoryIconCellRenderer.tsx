import React, { useMemo } from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { BudgetIcon } from '@/core/components/BudgetIcon/BudgetIcon';
import { useTheme } from '@/core/contexts/ThemeContext';
import { resolveHistoricalColor } from '@my-eb-app/shared';
import type { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';

/**
 * Cell renderer for history grid icon column.
 * Uses palette-based colors that adapt to the current theme.
 */
const HistoryIconCellRenderer: React.FC<ICellRendererParams> = (params) => {
  const { palette, backgroundColor } = useTheme();
  const data = params.data as HistoryItem | undefined;

  // Resolve the icon color based on stored palette index and category type
  const iconColor = useMemo(() => {
    if (!data?.catTyp) return undefined;

    try {
      return resolveHistoricalColor(
        data.palIdx,
        data.catTyp,
        data.catPar,
        { palette, backgroundColor },
      );
    } catch {
      // Fallback if color resolution fails
      return undefined;
    }
  }, [data, palette, backgroundColor]);

  if (!data?.icn) {
    return null;
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
      }}
    >
      <BudgetIcon icon={data.icn} color={iconColor} width="1.5rem" />
    </div>
  );
};

export default HistoryIconCellRenderer;
