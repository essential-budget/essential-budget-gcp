import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { IonText } from '@ionic/react';
import { ItemEvent } from '@my-eb-app/shared/types/budget-tracker';

const AmountCellRenderer: React.FC<ICellRendererParams> = (params) => {
  const { currency } = useApp();
  const { value, data } = params;

  if (!data || data.header) {
    return null;
  }

  const itemEvent = data as ItemEvent;
  const budgetedAmount = value ?? 0;

  // Tracking events whose transactions have already moved account.bal at
  // insert time: primary number is the *remaining* projection — what the
  // running balance still has to absorb. Original budget shows struck-
  // through above so the user keeps the planned-vs-actual reference. The
  // actuals (and percent) live next to the progress bar in the Name cell.
  const hasInsertedTxs = !!itemEvent.item.trk && itemEvent.txTotal > 0;

  if (hasInsertedTxs) {
    const remainingProjection = itemEvent.remAmt;
    const remainingIsNegative = remainingProjection < 0;

    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
          lineHeight: '1.2',
        }}
        title="Top: budgeted amount. Bottom: amount remaining to apply to running balance. Actuals already moved from bank balance at insert time."
      >
        <IonText
          style={{
            textDecoration: 'line-through',
            opacity: 0.7,
            fontSize: '0.85em',
            color: 'var(--ion-color-medium)',
          }}
        >
          {NumberUtils.formatCurrency(budgetedAmount, currency)}
        </IonText>
        <IonText className={remainingIsNegative ? 'negative-value' : ''}>
          {NumberUtils.formatCurrency(remainingProjection, currency)}
        </IonText>
      </div>
    );
  }

  // Non-tracking event, or tracking event with no transactions yet.
  const isNegative = itemEvent.effAmt < 0;
  return (
    <span className={isNegative ? 'negative-value' : ''}>
      {NumberUtils.formatCurrency(itemEvent.effAmt, currency)}
    </span>
  );
};

// React.memo (R-M3): ag-grid re-renders visible cells on every grid
// refresh; memo skips unchanged rows (row identity is stable since the
// normalizers became identity-preserving).
export default React.memo(AmountCellRenderer);
