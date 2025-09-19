import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { IonBadge, IonProgressBar } from '@ionic/react';
import type { ItemEvent } from '@/features/budget-tracker/types';

const NameWithBadgeCellRenderer: React.FC<ICellRendererParams> = (params) => {
  const displayName = params.value || '';
  const itemEvent = params.data as ItemEvent;

  // Regular expression to match name with parenthetical number
  // e.g., "Food (1)" -> ["Food", "1"]
  const match = displayName.match(/^(.+?)\s*\((\d+)\)$/);

  // Check if this item has trk (track spending) enabled and has transactions
  const hasTrackingData = itemEvent?.item?.trk &&
                          itemEvent?.change?.txs &&
                          itemEvent.change.txs.length > 0;

  // Calculate spending progress
  let spendingProgress = 0;
  let txTotal = 0;
  if (hasTrackingData && itemEvent.change?.txs) {
    txTotal = itemEvent.change.txs.reduce((sum, tx) => sum + tx.amount, 0);
    spendingProgress = Math.min((txTotal / itemEvent.amt) * 100, 100);
  }

  const nameElement = match ? (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <span>{match[1].trim()}</span>
      <IonBadge
        className="planner-badge"
        style={{
          fontSize: '0.75em',
          padding: '2px 6px'
        }}
      >
        {match[2]}
      </IonBadge>
    </div>
  ) : (
    <span>{displayName}</span>
  );

  // If tracking spending, show progress bar
  if (hasTrackingData) {
    const progressColor = spendingProgress >= 100 ? 'danger' :
                         spendingProgress >= 75 ? 'warning' :
                         'success';

    return (
      <div style={{ width: '100%' }}>
        {nameElement}
        <div style={{ marginTop: '4px', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <IonProgressBar
            value={spendingProgress / 100}
            color={progressColor}
            style={{ height: '4px', flex: 1 }}
          />
          <span style={{ fontSize: '0.75em', color: 'var(--ion-color-medium)' }}>
            {Math.round(spendingProgress)}%
          </span>
        </div>
      </div>
    );
  }

  return nameElement;
};

export default NameWithBadgeCellRenderer;