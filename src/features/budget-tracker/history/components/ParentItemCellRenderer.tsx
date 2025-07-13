import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import './ParentItemCellRenderer.scss';

interface ParentItemCellRendererProps extends ICellRendererParams {
  getCurrentItemName?: (itemId: string) => string;
}

const ParentItemCellRenderer: React.FC<ParentItemCellRendererProps> = (
  props,
) => {
  const { data, getCurrentItemName } = props;

  const itemId = data?.itmId;
  const currentName = getCurrentItemName
    ? getCurrentItemName(itemId)
    : data?.nm || '';

  return (
    <div
      className="parent-item-cell-content"
      style={{
        display: 'flex',
        alignItems: 'center',
        height: '100%',
        padding: '0 8px',
        width: '100%',
      }}
    >
      <span className="item-name">{currentName}</span>
    </div>
  );
};

export default ParentItemCellRenderer;
