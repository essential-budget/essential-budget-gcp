/**
 * CheckboxHeaderRenderer - Renders a select-all checkbox in a column header
 */

import React from 'react';
import { IHeaderParams } from 'ag-grid-community';
import { EBCheckbox } from '@/core/components/EBCheckbox';

export interface CheckboxHeaderRendererParams {
  selectedCount: number;
  totalCount: number;
  onSelectAll: () => void;
  onDeselectAll: () => void;
}

export interface CheckboxHeaderRendererProps
  extends IHeaderParams,
    CheckboxHeaderRendererParams {}

const CheckboxHeaderRenderer: React.FC<CheckboxHeaderRendererProps> = ({
  selectedCount,
  totalCount,
  onSelectAll,
  onDeselectAll,
}) => {
  const allSelected = totalCount > 0 && selectedCount === totalCount;
  const someSelected = selectedCount > 0 && selectedCount < totalCount;

  const handleChange = (e: CustomEvent) => {
    e.stopPropagation();
    if (e.detail.checked) {
      onSelectAll();
    } else {
      onDeselectAll();
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        width: '100%',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <EBCheckbox
        checked={allSelected}
        indeterminate={someSelected}
        onIonChange={handleChange}
        style={{ margin: 0 }}
        disabled={totalCount === 0}
      />
    </div>
  );
};

export default CheckboxHeaderRenderer;
