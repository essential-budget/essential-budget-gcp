import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { syncOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';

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
        <Icon ionIcon={syncOutline} size="24px" />
      </div>
    );
  }

  // If auto is false or not present, show nothing
  return <div style={wrapperStyle}></div>;
};

// React.memo (R-M3): ag-grid re-renders visible cells on every grid
// refresh; memo skips unchanged rows (row identity is stable since the
// normalizers became identity-preserving).
export default React.memo(PlannerAutoPayCellRenderer);
