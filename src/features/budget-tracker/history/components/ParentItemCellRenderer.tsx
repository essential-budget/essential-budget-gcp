import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { IonIcon } from '@ionic/react';
import { informationCircleOutline } from 'ionicons/icons';
import './ParentItemCellRenderer.scss';

interface ParentItemCellRendererProps extends ICellRendererParams {
  getCurrentItemName?: (itemId: string) => string;
  onShowItemInfo?: (itemId: string, historyStatus?: string) => void;
}

const ParentItemCellRenderer: React.FC<ParentItemCellRendererProps> = (
  props,
) => {
  const { data, getCurrentItemName, onShowItemInfo } = props;

  const handleClick = () => {
    if (data?.itmId && onShowItemInfo) {
      onShowItemInfo(data.itmId, data?.sts);
    }
  };

  const itemId = data?.itmId;
  const currentName = getCurrentItemName
    ? getCurrentItemName(itemId)
    : data?.nm || '';

  return (
    <div
      className="parent-item-cell-content"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        height: '100%',
        padding: '0 8px',
        width: '100%',
      }}
    >
      <span className="item-name">{currentName}</span>
      <button
        type="button"
        className="info-button"
        onClick={handleClick}
        aria-label={`View details for ${currentName}`}
        title={`View details for ${currentName}`}
        style={{
          background: 'none',
          border: 'none',
          cursor: 'pointer',
          padding: '8px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          minWidth: '44px',
          minHeight: '44px',
          borderRadius: '4px',
        }}
      >
        <IonIcon
          icon={informationCircleOutline}
          style={{
            fontSize: '20px',
            color: 'var(--ion-color-primary)',
          }}
        />
      </button>
    </div>
  );
};

export default ParentItemCellRenderer;
