import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import PositionBadge from '@/features/budget-tracker/components/PositionBadge';

const HistoryNameWithBadgeCellRenderer: React.FC<ICellRendererParams> = (
  params,
) => {
  const name = params.value || '';
  const position = params.data?.pos || '';

  if (!name) return null;

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <span>{name}</span>
      {position && <PositionBadge position={position} />}
    </div>
  );
};

export default HistoryNameWithBadgeCellRenderer;
