import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { IonBadge } from '@ionic/react';

const NameWithBadgeCellRenderer: React.FC<ICellRendererParams> = (params) => {
  const displayName = params.value || '';
  
  // Regular expression to match name with parenthetical number
  // e.g., "Food (1)" -> ["Food", "1"]
  const match = displayName.match(/^(.+?)\s*\((\d+)\)$/);
  
  if (match) {
    const [, name, number] = match;
    return (
      <div style={{ 
        display: 'flex', 
        alignItems: 'center', 
        gap: '8px',
        width: '100%'
      }}>
        <span>{name.trim()}</span>
        <IonBadge 
          color="medium"
          style={{ 
            minWidth: '20px',
            height: '20px',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '0.75rem',
            padding: '0 6px'
          }}
        >
          {number}
        </IonBadge>
      </div>
    );
  }
  
  // If no parenthetical number, just return the name as is
  return <span>{displayName}</span>;
};

export default NameWithBadgeCellRenderer;