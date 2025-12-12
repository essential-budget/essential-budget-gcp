/**
 * LucideIconCellRenderer - Renders icons in DataGrid
 *
 * Uses BudgetIcon to automatically display custom icons from the budget's
 * icon set when available, falling back to Lucide icons otherwise.
 *
 * Set `useDefaultOnly: true` to always show the Lucide icon (ignore custom icons).
 */

import React, { memo, useMemo } from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { BudgetIcon } from '@/core/components/BudgetIcon';
import { Icon } from '@/core/components/Icon';
import { useTheme } from '@/core/contexts/ThemeContext';
import { ensureIconContrast } from '@my-eb-app/shared';

export interface LucideIconCellRendererParams {
  iconField?: string;
  /** When true, always show the default Lucide icon (ignore custom icons) */
  useDefaultOnly?: boolean;
  /** Icon size (default: '1.875rem' to match PlannerGrid) */
  size?: string;
}

export interface LucideIconCellRendererProps
  extends ICellRendererParams,
    LucideIconCellRendererParams {}

const LucideIconCellRenderer: React.FC<LucideIconCellRendererProps> = memo(
  (props) => {
    const {
      data,
      iconField = 'lucideIcon',
      useDefaultOnly = false,
      size = '1.875rem',
    } = props;
    const { isDark, customTheme } = useTheme();

    // Get background color from theme for contrast calculation
    const backgroundColor = useMemo(() => {
      const variant = isDark
        ? customTheme?.themeData?.dark
        : customTheme?.themeData?.light;
      return variant?.colors?.background ?? (isDark ? '#1F1F1F' : '#FFFFFF');
    }, [isDark, customTheme?.themeData]);

    // Adjust icon color for contrast if the row has a color
    const adjustedColor = useMemo(() => {
      if (data?.clr) {
        return ensureIconContrast(data.clr, backgroundColor);
      }
      return undefined; // Will use currentColor fallback
    }, [data?.clr, backgroundColor]);

    if (!data || data.header) return null;

    const iconName = data[iconField];

    if (!iconName) return null;

    // Use Icon (Lucide only) or BudgetIcon (with custom icon lookup)
    // Let CSS handle hover/select color changes via svg { color: ... } rules
    const IconComponent = useDefaultOnly ? Icon : BudgetIcon;

    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
        }}
      >
        <IconComponent
          icon={iconName}
          width={size}
          color={adjustedColor ?? 'currentColor'}
        />
      </div>
    );
  },
);

export default LucideIconCellRenderer;
