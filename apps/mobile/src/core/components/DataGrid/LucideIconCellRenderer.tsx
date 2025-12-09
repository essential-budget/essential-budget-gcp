/**
 * LucideIconCellRenderer - Renders icons in DataGrid
 *
 * Uses BudgetIcon to automatically display custom icons from the budget's
 * icon set when available, falling back to Lucide icons otherwise.
 *
 * Set `useDefaultOnly: true` to always show the Lucide icon (ignore custom icons).
 */

import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { BudgetIcon } from '@/core/components/BudgetIcon';
import { Icon } from '@/core/components/Icon';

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

const LucideIconCellRenderer: React.FC<LucideIconCellRendererProps> = (
  props,
) => {
  const {
    data,
    node,
    iconField = 'lucideIcon',
    useDefaultOnly = false,
    size = '1.875rem',
  } = props;

  if (!data || data.header) return null;

  const iconName = data[iconField];

  if (!iconName) return null;

  // Check if row is selected for color adjustment
  const isSelected = node?.isSelected() ?? false;
  const iconColor = isSelected ? 'black' : 'var(--ion-text-color)';

  // Use Icon (Lucide only) or BudgetIcon (with custom icon lookup)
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
        color={iconColor}
      />
    </div>
  );
};

export default LucideIconCellRenderer;
