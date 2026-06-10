import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import './TrackingCellRenderer.scss';

const TrackingCellRenderer: React.FC<ICellRendererParams> = (props) => {
  const { data, value } = props;

  // If no data or it's a header row, don't render anything special
  if (!data || data.header) return value;

  // If trk is true, show tracking icon using CSS mask (inherits text color)
  if (data.trk === true) {
    return (
      <div className="eb-tracking-cell">
        <span
          className="eb-tracking-icon"
          aria-label="Transaction tracking enabled"
        />
      </div>
    );
  }

  // If trk is false/undefined, show nothing
  return <div className="eb-tracking-cell" />;
};

export default TrackingCellRenderer;
