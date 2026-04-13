import React from 'react';
import { IonAlert } from '@ionic/react';
import { NumberUtils } from '@/core/utils/NumberUtils';

interface UpdateBalanceDialogProps {
  isOpen: boolean;
  accountName: string;
  currentBalance: number;
  newBalance: number;
  currency: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Confirmation dialog for updating reconciled balance to bank balance.
 */
export function UpdateBalanceDialog({
  isOpen,
  accountName,
  currentBalance,
  newBalance,
  currency,
  onConfirm,
  onCancel,
}: UpdateBalanceDialogProps) {
  const difference = newBalance - currentBalance;
  const formattedCurrent = NumberUtils.formatCurrency(currentBalance, currency);
  const formattedNew = NumberUtils.formatCurrency(newBalance, currency);
  const formattedDiff = NumberUtils.formatCurrency(difference, currency);

  return (
    <IonAlert
      isOpen={isOpen}
      header="Update Balance"
      message={`Update ${accountName} reconciled balance from ${formattedCurrent} to ${formattedNew}? (${difference > 0 ? '+' : ''}${formattedDiff})`}
      buttons={[
        {
          text: 'Cancel',
          role: 'cancel',
          handler: onCancel,
        },
        {
          text: 'Update',
          handler: onConfirm,
        },
      ]}
      onDidDismiss={onCancel}
    />
  );
}
