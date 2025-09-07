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
        <IonBadge 
          className="planner-badge"
          style={{ 
            fontSize: '0.75em',
            padding: '2px 6px'
          }}
        >
          {position}
        </IonBadge>
      )}
    </div>
  );
};

export default HistoryNameWithBadgeCellRenderer;