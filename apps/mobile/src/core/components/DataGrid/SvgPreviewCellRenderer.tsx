/**
 * SvgPreviewCellRenderer - Renders an SVG string as a preview in DataGrid
 * Uses the Icon component for consistent styling with Lucide icons.
 */

import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { Icon } from '@/core/components/Icon/Icon';

export interface SvgPreviewCellRendererParams {
  svgField?: string;
  /** Icon size (default: '1.875rem' to match PlannerGrid) */
  size?: string;
}

export interface SvgPreviewCellRendererProps
  extends ICellRendererParams,
    SvgPreviewCellRendererParams {}

const SvgPreviewCellRenderer: React.FC<SvgPreviewCellRendererProps> = (
  props,
) => {
  const { data, node, svgField = 'svg', size = '1.875rem' } = props;

  if (!data || data.header) return null;

  const svgContent = data[svgField];

  // Check if row is selected for color adjustment
  const isSelected = node?.isSelected() ?? false;

  if (!svgContent) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          color: 'var(--ion-color-medium)',
          fontSize: '0.75rem',
        }}
      >
        -
      </div>
    );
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
      <Icon
        svg={svgContent}
        width={size}
        color={isSelected ? 'black' : 'var(--ion-text-color)'}
      />
    </div>
  );
};

export default SvgPreviewCellRenderer;
