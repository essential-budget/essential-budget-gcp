/**
 * CheckboxCellRenderer - Renders a checkbox for row selection in DataGrid
 */

import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { EBCheckbox } from '@/core/components/EBCheckbox';

export interface CheckboxCellRendererParams {
  onCheckChange?: (data: unknown, checked: boolean) => void;
  isChecked?: (data: unknown) => boolean;
}

export interface CheckboxCellRendererProps
  extends ICellRendererParams,
    CheckboxCellRendererParams {}

const CheckboxCellRenderer: React.FC<CheckboxCellRendererProps> = (props) => {
  const { data, onCheckChange, isChecked } = props;

  if (!data || data.header) return null;

  const checked = isChecked ? isChecked(data) : false;

  const handleChange = (e: CustomEvent) => {
    e.stopPropagation();
    if (onCheckChange) {
      onCheckChange(data, e.detail.checked);
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <EBCheckbox
        checked={checked}
        onIonChange={handleChange}
        style={{ margin: 0 }}
      />
    </div>
  );
};

export default CheckboxCellRenderer;
