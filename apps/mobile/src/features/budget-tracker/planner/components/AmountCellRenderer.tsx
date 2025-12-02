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
  const amount = value ?? 0;
  
  // Calculate transaction total if tracking is enabled
  // Use Math.abs() on each transaction to handle legacy negative amounts
  let transactionTotal = 0;
  if (itemEvent.item?.trk && itemEvent.change?.txs && itemEvent.change.txs.length > 0) {
    transactionTotal = itemEvent.change.txs.reduce(
      (sum: number, tx: { amount: number }) => sum + Math.abs(tx.amount),
      0
    );
  }

  // Check if transaction total exceeds budgeted amount (using absolute values)
  const absAmount = Math.abs(amount);
  const isOverBudget = transactionTotal > absAmount;

  if (isOverBudget) {
    // Preserve the sign of the original amount for display
    const sign = Math.sign(amount);
    const signedTotal = sign * transactionTotal;
    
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
          {NumberUtils.formatCurrency(amount, currency)}
        </IonText>
        <IonText>
          {NumberUtils.formatCurrency(signedTotal, currency)}
        </IonText>
      </div>
    );
  }

  // Standard display
  const isNegative = amount < 0;
  return (
    <span className={isNegative ? 'negative-value' : ''}>
      {NumberUtils.formatCurrency(amount, currency)}
    </span>
  );
};

export default AmountCellRenderer;
