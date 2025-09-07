import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { IonBadge } from '@ionic/react';

const HistoryNameWithBadgeCellRenderer: React.FC<ICellRendererParams> = (params) => {
  const name = params.value || '';
  const position = params.data?.pos || '';
  
  if (!name) return null;
  
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <span>{name}</span>
      {position && (
        <IonBadge color="medium">{position}</IonBadge>
      )}
    </div>
  );
};

export default HistoryNameWithBadgeCellRenderer;