import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { IonIcon } from '@ionic/react';
import { sync } from 'ionicons/icons';

const AutoPayCellRenderer: React.FC<ICellRendererParams> = (props) => {
  const { data, value } = props;

  // If no data or it's a header row, don't render anything special
  if (!data || data.header) return value;

  // Wrapper div to center content
  const wrapperStyle = {
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    width: '100%',
    height: '100%',
  };

  // If auto is true, show sync icon
  if (data.auto === true) {
    return (
      <div style={wrapperStyle}>
        <IonIcon icon={sync} style={{ fontSize: '1.5rem' }} />
      </div>
    );
  }

  // If auto is false, show nothing
  return <div style={wrapperStyle}></div>;
};

export default AutoPayCellRenderer;
