import { useEffect, useCallback, useRef } from 'react';
import { useIonToast } from '@ionic/react';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { usePlaidAccounts } from './usePlaidAccounts';
import { usePlaidBalances } from './usePlaidBalances';

interface PlaidTransactionsFetchedData {
  itemId: string;
  accountIds: string[];
  newTransactionCount: number;
}

interface PlaidItemUpdatedData {
  itemId: string;
  status: 'active' | 'requires_update' | 'disabled';
}

interface PlaidItemDeletedData {
  itemId: string;
}

interface PlaidBalanceUpdatedData {
  accountId: string;
  balance: number;
}

/**
 * Hook that listens for Plaid SSE events and updates local state.
 * Automatically refreshes accounts/balances when events are received
 * and shows toast notifications for user-relevant updates.
 */
export function usePlaidEvents() {
  const { refresh: refreshAccounts } = usePlaidAccounts();
  const { refresh: refreshBalances } = usePlaidBalances();
  const [presentToast] = useIonToast();

  // Use refs to avoid recreating handlers when refresh functions change
  const refreshAccountsRef = useRef(refreshAccounts);
  const refreshBalancesRef = useRef(refreshBalances);

  useEffect(() => {
    refreshAccountsRef.current = refreshAccounts;
    refreshBalancesRef.current = refreshBalances;
  }, [refreshAccounts, refreshBalances]);

  const handlePlaidTransactionsFetched = useCallback(
    async (data: PlaidTransactionsFetchedData) => {
      if (data.newTransactionCount > 0) {
        await presentToast({
          message: `${data.newTransactionCount} new transaction${data.newTransactionCount === 1 ? '' : 's'} synced from Plaid`,
          color: 'success',
          duration: 3000,
        });
      }
    },
    [presentToast],
  );

  const handlePlaidBalanceUpdated = useCallback(
    async (_data: PlaidBalanceUpdatedData) => {
      await refreshBalancesRef.current();
    },
    [],
  );

  const handlePlaidItemUpdated = useCallback(
    async (data: PlaidItemUpdatedData) => {
      await refreshAccountsRef.current();
      if (data.status === 'requires_update') {
        await presentToast({
          message: 'A bank connection needs to be updated',
          color: 'warning',
          duration: 5000,
        });
      } else if (data.status === 'disabled') {
        await presentToast({
          message:
            'A bank revoked access. Reconnect from Settings to resume syncing.',
          color: 'warning',
          duration: 5000,
        });
      }
    },
    [presentToast],
  );

  const handlePlaidItemDeleted = useCallback(
    async (_data: PlaidItemDeletedData) => {
      await refreshAccountsRef.current();
    },
    [],
  );

  useEffect(() => {
    // Subscribe to Plaid SSE events
    const unsubTransactions = dataSyncSSE.subscribe(
      'plaid_transactions_fetched',
      (event) => handlePlaidTransactionsFetched(event.data || event),
    );

    const unsubBalance = dataSyncSSE.subscribe(
      'plaid_balance_updated',
      (event) => handlePlaidBalanceUpdated(event.data || event),
    );

    const unsubItemUpdated = dataSyncSSE.subscribe(
      'plaid_item_updated',
      (event) => handlePlaidItemUpdated(event.data || event),
    );

    const unsubItemDeleted = dataSyncSSE.subscribe(
      'plaid_item_deleted',
      (event) => handlePlaidItemDeleted(event.data || event),
    );

    return () => {
      unsubTransactions();
      unsubBalance();
      unsubItemUpdated();
      unsubItemDeleted();
    };
  }, [
    handlePlaidTransactionsFetched,
    handlePlaidBalanceUpdated,
    handlePlaidItemUpdated,
    handlePlaidItemDeleted,
  ]);
}
