import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';

const TrackingCellRenderer: React.FC<ICellRendererParams> = (props) => {
  const { data, value } = props;

  // If no data or it's a header row, don't render anything special
  if (!data || data.header) return value;

  // Wrapper div to center content
  const wrapperStyle: React.CSSProperties = {
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    width: '100%',
    height: '100%',
  };

  // If trk is true, show tracking icon
  if (data.trk === true) {
    return (
      <div style={wrapperStyle}>
        <img
          src="/assets/icons/Tracking.svg"
          alt="Transaction tracking enabled"
          style={{ width: '24px', height: '24px' }}
        />
      </div>
    );
  }

  // If trk is false/undefined, show nothing
  return <div style={wrapperStyle}></div>;
};

export default TrackingCellRenderer;
