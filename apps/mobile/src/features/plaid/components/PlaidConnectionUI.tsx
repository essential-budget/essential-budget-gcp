import React, { useState, useCallback, useMemo } from 'react';
import { IonButton, IonSpinner, IonText, IonIcon, IonSegment, IonSegmentButton, IonLabel } from '@ionic/react';
import { addOutline, refreshOutline, alertCircleOutline } from 'ionicons/icons';
import {
  usePlaidLink,
  usePlaidAccounts,
  usePlaidTransactions,
  type TransactionMonths,
} from '../hooks';
import { PlaidAccountSelector } from './PlaidAccountSelector';
import { PlaidTransactionSummary } from './PlaidTransactionSummary';
import type {
  TransactionSyncResponse,
  NormalizedPlaidTransaction,
} from '@my-eb-app/shared/schemas/plaid';
import './PlaidConnectionUI.scss';

type PlaidConnectionStep = 'select' | 'fetching' | 'summary';

/**
 * Extended account info including Plaid account ID for linking after budget creation
 */
export interface PlaidAccountInfo {
  plaidAccountId: string;
  accountName: string;
  institutionName: string | null;
}

interface PlaidConnectionUIProps {
  onTransactionsReady: (
    transactions: NormalizedPlaidTransaction[],
    /** Account info for linking Plaid accounts to budget accounts after creation */
    accounts?: PlaidAccountInfo[]
  ) => void;
  onCancel: () => void;
  /** Maximum number of accounts that can be selected (default: 3) */
  maxSelections?: number;
  /** Default number of months of transaction history (default: 6) */
  defaultTransactionMonths?: TransactionMonths;
}

/**
 * Main UI for connecting to Plaid and fetching transactions.
 *
 * Flow:
 * 1. If no accounts: Show "Connect Bank" button
 * 2. If accounts exist: Show account selector
 * 3. After fetch: Show summary
 * 4. User clicks "Continue to Matching"
 */
export function PlaidConnectionUI({
  onTransactionsReady,
  onCancel,
  maxSelections = 3,
  defaultTransactionMonths = 6,
}: PlaidConnectionUIProps) {
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [step, setStep] = useState<PlaidConnectionStep>('select');
  const [syncResponse, setSyncResponse] = useState<TransactionSyncResponse | null>(
    null
  );
  const [transactionMonths, setTransactionMonths] = useState<TransactionMonths>(defaultTransactionMonths);

  // Hooks
  const {
    items,
    loading: accountsLoading,
    error: accountsError,
    refresh: refreshAccounts,
    hasConnectedAccounts,
  } = usePlaidAccounts();

  const {
    openLink,
    loading: linkLoading,
    error: linkError,
  } = usePlaidLink({
    onSuccess: async () => {
      await refreshAccounts();
    },
    transactionMonths,
  });

  const {
    fetchTransactions,
    loading: transactionsLoading,
    error: transactionsError,
    resetError: resetTransactionsError,
  } = usePlaidTransactions();

  // Flatten all accounts from all items
  const allAccounts = useMemo(() => {
    return items.flatMap((item) =>
      item.accounts.map((account) => ({
        ...account,
        institutionName: item.institutionName,
        itemStatus: item.status,
      }))
    );
  }, [items]);

  // Filter to only active accounts (itemStatus is already set in allAccounts)
  const activeAccounts = useMemo(() => {
    return allAccounts.filter((account) => account.itemStatus === 'active');
  }, [allAccounts]);

  // Check for items needing re-auth
  const itemsNeedingReauth = useMemo(() => {
    return items.filter((item) => item.status === 'requires_update');
  }, [items]);

  // Handle fetch transactions
  const handleFetch = useCallback(async () => {
    if (selectedAccountIds.length === 0) return;

    setStep('fetching');
    resetTransactionsError();

    const response = await fetchTransactions({
      accountIds: selectedAccountIds,
    });

    if (response) {
      setSyncResponse(response);
      setStep('summary');
    } else {
      setStep('select');
    }
  }, [selectedAccountIds, fetchTransactions, resetTransactionsError]);

  // Handle continue to matching
  const handleContinue = useCallback(() => {
    if (syncResponse && syncResponse.transactions.length > 0) {
      // Build account info for Plaid-to-budget account linking
      const accountInfo: PlaidAccountInfo[] = syncResponse.accounts.map((acc) => {
        // Find the full account details from activeAccounts
        const fullAccount = activeAccounts.find((a) => a.id === acc.accountId);
        return {
          plaidAccountId: acc.accountId,
          accountName: acc.accountName,
          institutionName: fullAccount?.institutionName ?? null,
        };
      });
      onTransactionsReady(syncResponse.transactions, accountInfo);
    }
  }, [syncResponse, onTransactionsReady, activeAccounts]);

  // Render based on state
  if (accountsLoading) {
    return (
      <div className="plaid-connection-ui loading">
        <IonSpinner />
        <IonText>Loading connected accounts...</IonText>
      </div>
    );
  }

  if (accountsError) {
    return (
      <div className="plaid-connection-ui error">
        <IonIcon icon={alertCircleOutline} />
        <IonText color="danger">{accountsError.message}</IonText>
        <IonButton onClick={refreshAccounts}>Retry</IonButton>
      </div>
    );
  }

  // No connected accounts - show connect button
  if (!hasConnectedAccounts) {
    return (
      <div className="plaid-connection-ui no-accounts">
        <div className="connect-prompt">
          <h3>Connect Your Bank</h3>
          <p>
            Securely link your bank account to automatically import transactions
            for AI-powered matching.
          </p>
        </div>

        <div className="transaction-months-selector">
          <IonText color="medium" className="selector-label">
            Transaction history to import:
          </IonText>
          <IonSegment
            value={transactionMonths.toString()}
            onIonChange={(e) => setTransactionMonths(Number(e.detail.value) as TransactionMonths)}
          >
            <IonSegmentButton value="3">
              <IonLabel>3 months</IonLabel>
            </IonSegmentButton>
            <IonSegmentButton value="6">
              <IonLabel>6 months</IonLabel>
            </IonSegmentButton>
            <IonSegmentButton value="12">
              <IonLabel>12 months</IonLabel>
            </IonSegmentButton>
          </IonSegment>
        </div>

        <IonButton expand="block" onClick={openLink} disabled={linkLoading}>
          {linkLoading ? (
            <IonSpinner name="crescent" />
          ) : (
            <>
              <IonIcon icon={addOutline} slot="start" />
              Connect Bank Account
            </>
          )}
        </IonButton>

        {linkError && (
          <IonText color="danger" className="error-message">
            {linkError.message}
          </IonText>
        )}
      </div>
    );
  }

  // Fetching step
  if (step === 'fetching') {
    return (
      <div className="plaid-connection-ui fetching">
        <IonSpinner name="crescent" />
        <IonText>Fetching transactions...</IonText>
        <IonText color="medium" className="fetching-hint">
          This may take a moment
        </IonText>
      </div>
    );
  }

  // Summary step
  if (step === 'summary' && syncResponse) {
    return (
      <div className="plaid-connection-ui summary">
        <PlaidTransactionSummary response={syncResponse} />

        <div className="summary-actions">
          {syncResponse.transactions.length > 0 ? (
            <IonButton expand="block" onClick={handleContinue}>
              Continue to Matching
            </IonButton>
          ) : (
            <IonButton
              expand="block"
              fill="outline"
              onClick={() => setStep('select')}
            >
              Select Different Accounts
            </IonButton>
          )}

          <IonButton expand="block" fill="clear" onClick={onCancel}>
            Cancel
          </IonButton>
        </div>
      </div>
    );
  }

  // Account selection step (default)
  return (
    <div className="plaid-connection-ui select">
      {/* Re-auth warning */}
      {itemsNeedingReauth.length > 0 && (
        <div className="reauth-warning">
          <IonIcon icon={alertCircleOutline} />
          <IonText>
            {itemsNeedingReauth.length === 1
              ? `${itemsNeedingReauth[0].institutionName || 'A bank'} connection needs to be updated`
              : `${itemsNeedingReauth.length} bank connections need to be updated`}
          </IonText>
        </div>
      )}

      <PlaidAccountSelector
        accounts={activeAccounts}
        selectedIds={selectedAccountIds}
        onSelectionChange={setSelectedAccountIds}
        maxSelections={maxSelections}
        disabled={transactionsLoading}
        onAddBank={openLink}
        addBankLoading={linkLoading}
      />

      {transactionsError && (
        <div className="error-message">
          <IonIcon icon={alertCircleOutline} />
          <IonText color="danger">{transactionsError.message}</IonText>
        </div>
      )}

      <div className="select-actions">
        <IonButton
          expand="block"
          onClick={handleFetch}
          disabled={selectedAccountIds.length === 0 || transactionsLoading}
        >
          {transactionsLoading ? (
            <IonSpinner name="crescent" />
          ) : (
            <>
              <IonIcon icon={refreshOutline} slot="start" />
              Fetch Transactions
            </>
          )}
        </IonButton>
      </div>
    </div>
  );
}
