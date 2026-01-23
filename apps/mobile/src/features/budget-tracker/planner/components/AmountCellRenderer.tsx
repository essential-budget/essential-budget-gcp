import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { IonText } from '@ionic/react';
import { ItemEvent } from '@my-eb-app/shared/types/budget-tracker';
import { getEffectiveAmount } from '@my-eb-app/shared';

const AmountCellRenderer: React.FC<ICellRendererParams> = (params) => {
  const { currency } = useApp();
  const { value, data } = params;

  if (!data || data.header) {
    return null;
  }

  const itemEvent = data as ItemEvent;
  const budgetedAmount = value ?? 0;
  const effectiveAmount = getEffectiveAmount(itemEvent);

  // Check if effective amount exceeds budgeted (tracking item with transactions over budget)
  const isOverBudget = Math.abs(effectiveAmount) > Math.abs(budgetedAmount);

  if (isOverBudget) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', lineHeight: '1.2' }}>
        <IonText
          style={{
            textDecoration: 'line-through',
            opacity: 0.7,
            fontSize: '0.85em',
            color: 'var(--ion-color-medium)'
          }}
        >
          {NumberUtils.formatCurrency(budgetedAmount, currency)}
        </IonText>
        <IonText>
          {NumberUtils.formatCurrency(effectiveAmount, currency)}
        </IonText>
      </div>
    );
  }

  // Standard display
  const isNegative = effectiveAmount < 0;
  return (
    <span className={isNegative ? 'negative-value' : ''}>
      {NumberUtils.formatCurrency(effectiveAmount, currency)}
    </span>
  );
};

export default AmountCellRenderer;
