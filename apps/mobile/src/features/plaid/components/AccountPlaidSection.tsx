import React, { useState, useMemo } from 'react';
import { IonButton, IonIcon, IonText, IonItem } from '@ionic/react';
import { unlinkOutline } from 'ionicons/icons';
import { usePlaidBalances } from '../hooks';
import { usePlaidAccounts } from '../hooks';
import { PlaidBalanceDisplay } from './PlaidBalanceDisplay';
import { UpdateBalanceDialog } from './UpdateBalanceDialog';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { useAppToast } from '@/core/hooks/useAppToast';
import './AccountPlaidSection.scss';

interface AccountPlaidSectionProps {
  /** Budget account ID */
  accountId: string;
  /** Budget account name */
  accountName: string;
  /** Current reconciled balance in minor units */
  reconciledBalance: number;
  /** Currency code */
  currency: string;
  /** Called when balance is updated from bank */
  onBalanceUpdate: (newBalance: number) => void;
  /** Whether the form is read-only */
  isReadOnly?: boolean;
}

/**
 * Plaid integration section for AccountEditModal.
 * Shows bank balance and unlink functionality for Premium users.
 * Linking is only available during budget creation (bnk fields are populated then).
 */
export function AccountPlaidSection({
  accountId,
  accountName,
  reconciledBalance,
  currency,
  onBalanceUpdate,
  isReadOnly = false,
}: AccountPlaidSectionProps) {
  const { present: presentToast } = useAppToast();
  const {
    balancesByBudgetAccount,
    refresh: refreshBalances,
  } = usePlaidBalances();
  const { refresh: refreshAccounts } = usePlaidAccounts();

  const [showUpdateDialog, setShowUpdateDialog] = useState(false);
  const [unlinking, setUnlinking] = useState(false);

  // Get the Plaid balance for this budget account (if linked)
  const plaidBalance = balancesByBudgetAccount.get(accountId);

  // Find the linked Plaid account ID
  const linkedPlaidAccountId = useMemo(() => {
    if (!plaidBalance) return null;
    return plaidBalance.accountId;
  }, [plaidBalance]);

  const handleUnlink = async () => {
    if (!linkedPlaidAccountId) return;

    setUnlinking(true);
    try {
      const response = await fetchWithAuth(`/api/plaid/accounts/${linkedPlaidAccountId}/link`, {
        method: 'DELETE',
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.message || 'Failed to unlink account');
      }

      await refreshAccounts();
      await refreshBalances();
      presentToast({ message: 'Account unlinked', color: 'success', duration: 2000 });
    } catch (error) {
      console.error('Failed to unlink account:', error);
      presentToast({
        message: error instanceof Error ? error.message : 'Failed to unlink account',
        color: 'danger',
        duration: 3000,
      });
    } finally {
      setUnlinking(false);
    }
  };

  const handleUpdateToBank = () => {
    setShowUpdateDialog(true);
  };

  const handleUpdateConfirm = () => {
    if (plaidBalance) {
      onBalanceUpdate(plaidBalance.current);
    }
    setShowUpdateDialog(false);
  };

  // Only show section if account is linked
  if (!plaidBalance) return null;

  return (
    <div className="account-plaid-section">
      <IonItem lines="none">
        <div className="plaid-section-content">
          <div className="plaid-header">
            <IonText>
              <h3>Bank Connection</h3>
            </IonText>
            {!isReadOnly && (
              <IonButton
                size="small"
                fill="clear"
                color="medium"
                onClick={handleUnlink}
                disabled={unlinking}
              >
                <IonIcon icon={unlinkOutline} slot="start" />
                {unlinking ? 'Unlinking...' : 'Unlink'}
              </IonButton>
            )}
          </div>

          <PlaidBalanceDisplay
            bankBalance={plaidBalance.current}
            reconciledBalance={reconciledBalance}
            currency={currency}
            lastUpdated={plaidBalance.lastUpdated}
            onUpdateToBank={!isReadOnly ? handleUpdateToBank : undefined}
          />
        </div>
      </IonItem>

      <UpdateBalanceDialog
        isOpen={showUpdateDialog}
        accountName={accountName}
        currentBalance={reconciledBalance}
        newBalance={plaidBalance.current}
        currency={currency}
        onConfirm={handleUpdateConfirm}
        onCancel={() => setShowUpdateDialog(false)}
      />
    </div>
  );
}
