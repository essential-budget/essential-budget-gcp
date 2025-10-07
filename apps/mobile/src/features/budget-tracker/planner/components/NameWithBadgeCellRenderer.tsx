import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { IonBadge } from '@ionic/react';
import ProgressBar from '@/core/components/ProgressBar';
import type { ItemEvent } from '@my-eb-app/shared/types/budget-tracker';

const NameWithBadgeCellRenderer: React.FC<ICellRendererParams> = (params) => {
  const displayName = params.value || '';
  const itemEvent = params.data as ItemEvent;

  // Regular expression to match name with parenthetical number
  // e.g., "Food (1)" -> ["Food", "1"]
  const match = displayName.match(/^(.+?)\s*\((\d+)\)$/);

  // Check if this item has tracking enabled
  const isTracked = itemEvent?.item?.trk === true;

  // Check if tracked item has transactions
  const hasTransactions =
    isTracked && itemEvent?.change?.txs && itemEvent.change.txs.length > 0;

  // Calculate spending progress
  let spendingProgress = 0;
  let txTotal = 0;
  if (hasTransactions && itemEvent.change?.txs) {
    txTotal = itemEvent.change.txs.reduce((sum: number, tx: { amount: number }) => sum + tx.amount, 0);
    // Allow progress to exceed 100% to show overspending
    spendingProgress = (txTotal / itemEvent.amt) * 100;
  }

  const nameElement = match ? (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <span>{match[1].trim()}</span>
      <IonBadge
        className="planner-badge"
        style={{
          fontSize: '0.75em',
          padding: '2px 6px',
        }}
      >
        {match[2]}
      </IonBadge>
    </div>
  ) : (
    <span>{displayName}</span>
  );

  // If tracking spending, show progress bar (even if no transactions yet)
  if (isTracked) {
    return (
      <div style={{ width: '100%' }}>
        {nameElement}
        <div
          style={{
            marginTop: '4px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <ProgressBar
            value={spendingProgress}
            height={4}
            maxWidth="120px"
            style={{ flex: 1 }}
            allowOverflow={true}
          />
          <span
            style={{
              fontSize: '0.75em',
              color:
                spendingProgress > 100
                  ? 'var(--ion-color-danger)'
                  : 'var(--ion-color-medium)',
            }}
          >
            {Math.round(spendingProgress)}%
          </span>
        </div>
      </div>
    );
  }

  return nameElement;
};

export default NameWithBadgeCellRenderer;
