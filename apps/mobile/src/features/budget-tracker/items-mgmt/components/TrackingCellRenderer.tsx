import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import './TrackingCellRenderer.scss';

const TrackingCellRenderer: React.FC<ICellRendererParams> = (props) => {
  const { data, value } = props;

  // If no data or it's a header row, don't render anything special
  if (!data || data.header) return value;

  // If the flow is due over a date range, show the icon using CSS mask
  // (inherits text color)
  if (data.rng === true) {
    return (
      <div className="eb-tracking-cell">
        <span className="eb-tracking-icon" aria-label="Due over a date range" />
      </div>
    );
  }

  // Otherwise show nothing
  return <div className="eb-tracking-cell" />;
};

export default TrackingCellRenderer;
