import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { checkmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';

const StatusCellRenderer: React.FC<ICellRendererParams> = (props) => {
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

  // If status is 'P' (Paid), show checkmark
  if (data.sts === 'P') {
    return (
      <div style={wrapperStyle}>
        <Icon ionIcon={checkmarkOutline} size="24px" />
      </div>
    );
  }

  // If status is 'S' (Scheduled), show calendar icon
  // if (data.sts === 'S') {
  //   return (
  //     <div style={wrapperStyle}>
  //       <IonIcon
  //         icon={calendarClearOutline}
  //         color="medium"
  //         style={{ fontSize: '24px' }}
  //       />
  //     </div>
  //   );
  // }

  if (data.sts === 'S') {
    return null;
  }

  // Otherwise, show the formatted status text (centered)
  return <div style={wrapperStyle}>{value}</div>;
};

// React.memo (R-M3): ag-grid re-renders visible cells on every grid
// refresh; memo skips unchanged rows (row identity is stable since the
// normalizers became identity-preserving).
export default React.memo(StatusCellRenderer);
