import { useState, useMemo } from 'react';
import { IonButton, IonIcon, IonItem } from '@ionic/react';
import { unlinkOutline } from 'ionicons/icons';
import FieldLabel from '@/core/components/FieldLabel';
import { usePlaidBalances } from '../hooks';
import { usePlaidAccounts } from '../hooks';
// Bank Balance / Reconciled card disabled — see comment in JSX below.
// import { PlaidBalanceDisplay } from './PlaidBalanceDisplay';
// import { UpdateBalanceDialog } from './UpdateBalanceDialog';
import PlaidUnlinkConfirmDialog from './PlaidUnlinkConfirmDialog';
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
 * Currently exposes the Unlink action only. The Bank Balance / Reconciled card
 * is intentionally hidden — the "Reconciled" value was just the form's tracked
 * balance, not derived from reconciliation history, which made the comparison
 * misleading. Plaid bank balance is only authoritative during budget creation.
 * Restore the commented blocks below if user demand justifies reintroducing
 * the live bank-vs-tracked comparison.
 * Linking is only available during budget creation (bnk fields are populated then).
 */
export function AccountPlaidSection({
  accountId,
  accountName,
  // reconciledBalance, // reserved for commented-out balance card
  // currency, // reserved for commented-out balance card
  // onBalanceUpdate, // reserved for commented-out balance card
  isReadOnly = false,
}: AccountPlaidSectionProps) {
  const { present: presentToast } = useAppToast();
  const { balancesByBudgetAccount, refresh: refreshBalances } =
    usePlaidBalances();
  const { refresh: refreshAccounts } = usePlaidAccounts();

  // const [showUpdateDialog, setShowUpdateDialog] = useState(false);
  const [showUnlinkConfirm, setShowUnlinkConfirm] = useState(false);
  const [unlinking, setUnlinking] = useState(false);

  // Get the Plaid balance for this budget account (if linked)
  const plaidBalance = balancesByBudgetAccount.get(accountId);

  // Find the linked Plaid account ID
  const linkedPlaidAccountId = useMemo(() => {
    if (!plaidBalance) return null;
    return plaidBalance.accountId;
  }, [plaidBalance]);

  const handleUnlinkClick = () => {
    if (!linkedPlaidAccountId) return;
    setShowUnlinkConfirm(true);
  };

  const handleUnlinkConfirm = async () => {
    if (!linkedPlaidAccountId) return;

    setUnlinking(true);
    try {
      const response = await fetchWithAuth(
        `/api/plaid/accounts/${linkedPlaidAccountId}/link`,
        {
          method: 'DELETE',
        },
      );

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.message || 'Failed to unlink account');
      }

      await refreshAccounts();
      await refreshBalances();
      presentToast({
        message: 'Account unlinked',
        color: 'success',
        duration: 2000,
      });
      setShowUnlinkConfirm(false);
    } catch (error) {
      console.error('Failed to unlink account:', error);
      presentToast({
        message:
          error instanceof Error ? error.message : 'Failed to unlink account',
        color: 'danger',
        duration: 3000,
      });
    } finally {
      setUnlinking(false);
    }
  };

  // const handleUpdateToBank = () => {
  //   setShowUpdateDialog(true);
  // };
  //
  // const handleUpdateConfirm = () => {
  //   if (plaidBalance) {
  //     onBalanceUpdate(plaidBalance.current);
  //   }
  //   setShowUpdateDialog(false);
  // };

  // Only show section if account is linked
  if (!plaidBalance) return null;

  return (
    <div className="account-plaid-section">
      <IonItem lines="none">
        <div className="plaid-section-content">
          <div>
            <FieldLabel label="Bank Connection" />
            {!isReadOnly && (
              <IonButton
                size="small"
                fill="clear"
                color="medium"
                onClick={handleUnlinkClick}
                disabled={unlinking}
              >
                <IonIcon icon={unlinkOutline} slot="start" />
                {unlinking ? 'Unlinking...' : 'Unlink'}
              </IonButton>
            )}
          </div>

          {/*
            Bank Balance / Reconciled card disabled.
            The "Reconciled" value was just the form's Current Balance, not
            derived from reconciliation history — misleading. Plaid bank
            balance is only authoritative during budget creation. Restore if
            user demand justifies it.

            <PlaidBalanceDisplay
              bankBalance={plaidBalance.current}
              reconciledBalance={reconciledBalance}
              currency={currency}
              lastUpdated={plaidBalance.lastUpdated}
              onUpdateToBank={!isReadOnly ? handleUpdateToBank : undefined}
            />
          */}
        </div>
      </IonItem>

      {/*
        <UpdateBalanceDialog
          isOpen={showUpdateDialog}
          accountName={accountName}
          currentBalance={reconciledBalance}
          newBalance={plaidBalance.current}
          currency={currency}
          onConfirm={handleUpdateConfirm}
          onCancel={() => setShowUpdateDialog(false)}
        />
      */}

      <PlaidUnlinkConfirmDialog
        isOpen={showUnlinkConfirm}
        onClose={() => setShowUnlinkConfirm(false)}
        onConfirm={handleUnlinkConfirm}
        accountName={accountName}
        isUnlinking={unlinking}
      />
    </div>
  );
}
