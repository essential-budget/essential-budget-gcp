import React from 'react';
import { IonButton, IonIcon, IonText } from '@ionic/react';
import { syncOutline } from 'ionicons/icons';
import { NumberUtils } from '@/core/utils/NumberUtils';
import './PlaidBalanceDisplay.scss';

interface PlaidBalanceDisplayProps {
  /** Bank balance from Plaid (minor units) */
  bankBalance: number;
  /** App's reconciled balance (minor units) */
  reconciledBalance: number;
  /** Currency code */
  currency: string;
  /** When the balance was last fetched */
  lastUpdated: string | null;
  /** Called when user wants to update to bank balance */
  onUpdateToBank?: () => void;
}

/**
 * Displays Plaid bank balance alongside reconciled balance.
 * Shows difference and provides option to sync.
 */
export function PlaidBalanceDisplay({
  bankBalance,
  reconciledBalance,
  currency,
  lastUpdated,
  onUpdateToBank,
}: PlaidBalanceDisplayProps) {
  const difference = bankBalance - reconciledBalance;
  const hasDifference = Math.abs(difference) >= 1; // At least 1 minor unit

  const formatRelativeTime = (isoString: string | null): string => {
    if (!isoString) return 'Never';

    const date = new Date(isoString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;

    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;

    const diffDays = Math.floor(diffHours / 24);
    return `${diffDays}d ago`;
  };

  return (
    <div className="plaid-balance-display">
      <div className="balance-row bank-balance">
        <span className="balance-label">
          <IonIcon icon={syncOutline} />
          Bank Balance
        </span>
        <span className="balance-value">
          {NumberUtils.formatCurrency(bankBalance, currency)}
        </span>
      </div>

      <div className="balance-row reconciled-balance">
        <span className="balance-label">Reconciled</span>
        <span className="balance-value">
          {NumberUtils.formatCurrency(reconciledBalance, currency)}
        </span>
      </div>

      {hasDifference && (
        <div
          className={`balance-row difference ${difference > 0 ? 'positive' : 'negative'}`}
        >
          <span className="balance-label">Difference</span>
          <span className="balance-value">
            {difference > 0 ? '+' : ''}
            {NumberUtils.formatCurrency(difference, currency)}
          </span>
        </div>
      )}

      <div className="balance-footer">
        <IonText color="medium" className="last-updated">
          Updated {formatRelativeTime(lastUpdated)}
        </IonText>

        {hasDifference && onUpdateToBank && (
          <IonButton size="small" fill="outline" onClick={onUpdateToBank}>
            Update to Bank Balance
          </IonButton>
        )}
      </div>
    </div>
  );
}
