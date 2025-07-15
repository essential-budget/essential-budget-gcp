import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { IonIcon } from '@ionic/react';
import { sync } from 'ionicons/icons';

const PlannerAutoPayCellRenderer: React.FC<ICellRendererParams> = (props) => {
  const { data } = props;

  // If no data or it's a header row, don't render anything
  if (!data || data.header) return null;

  // Wrapper div to center content
  const wrapperStyle = {
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    width: '100%',
    height: '100%',
  };

  // Check if the event's parent item has auto === true
  if (data.item?.auto === true) {
    return (
      <div style={wrapperStyle}>
        <IonIcon icon={sync} color="success" style={{ fontSize: '24px' }} />
      </div>
    );
  }

  // If auto is false or not present, show nothing
  return <div style={wrapperStyle}></div>;
};

export default PlannerAutoPayCellRenderer;
