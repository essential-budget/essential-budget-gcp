import { useCallback } from 'react';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { buildApiUrl } from '@/config/api';
import {
  convertPlaidTransactions,
  buildPlaidFileHandlingState,
  usePlaidTransactions,
  type PlaidTransactionError,
} from '@/features/plaid';

export interface PlaidFileHandlingState {
  fileNames: string[];
  fileContents: Record<string, string>;
  fileSizes: Record<string, number>;
  parsedTransactionsByFile: Record<string, any[]>;
  accountNames: Record<string, string>;
  transactionText: string;
  parsedTransactions: any[];
}

/**
 * Discriminated result from `fetchAndConvert`:
 *  - `'ok'`: transactions were fetched and grouped successfully.
 *  - `'empty'`: the call succeeded but no usable transactions were returned
 *    (e.g. all accounts had nothing new since the last sync).
 *  - `'plaid_error'`: the Plaid call failed with a typed error the caller
 *    needs to surface (most importantly `ITEM_LOGIN_REQUIRED`, where the
 *    user needs the friendly Reconnect prompt rather than the generic
 *    "No transactions found" empty-state message).
 *
 * Before this discriminator existed, the wrapper returned `null` for both
 * the empty and error cases, and consumers (notably the Match flow in
 * useReconciliationHandlers) treated everything as "no transactions found"
 * which silently dropped the reauth prompt the gate was designed to
 * surface. See docs/production-incidents/2026-05-07-plaid-sync-gate-shadowed-by-env.md.
 */
export type PlaidTransactionFetchResult =
  | { kind: 'ok'; state: PlaidFileHandlingState; hadNewTransactions: boolean }
  | { kind: 'empty' }
  | { kind: 'plaid_error'; error: PlaidTransactionError };

interface UsePlaidTransactionFetchReturn {
  /** Fetch Plaid transactions, group by account, convert to file handling state */
  fetchAndConvert: (
    plaidAccountIds: string[],
    budgetAccounts: any[],
    onLoadingChange?: (
      isLoading: boolean,
      stage?: string,
      message?: string,
    ) => void,
  ) => Promise<PlaidTransactionFetchResult>;
}

/**
 * Shared hook for fetching Plaid transactions and converting them to the
 * file handling format used by usePlannerMode and other consumers.
 *
 * Encapsulates: sync Plaid → load stored transactions → group by account → convert to CSV/parsed format.
 */
export function usePlaidTransactionFetch(): UsePlaidTransactionFetchReturn {
  const { fetchTransactions: fetchPlaidTransactions } = usePlaidTransactions();

  const fetchAndConvert = useCallback(
    async (
      plaidAccountIds: string[],
      budgetAccounts: any[],
      onLoadingChange?: (
        isLoading: boolean,
        stage?: string,
        message?: string,
      ) => void,
    ): Promise<PlaidTransactionFetchResult> => {
      // Step 1: Fetch new transactions from bank
      onLoadingChange?.(
        true,
        'analyzing',
        'Fetching transactions from bank...',
      );
      const syncResult = await fetchPlaidTransactions({
        accountIds: plaidAccountIds,
        suppressToast: true,
      });

      if (syncResult.kind === 'error') {
        onLoadingChange?.(false);
        // Surface ITEM_LOGIN_REQUIRED to the caller so the Match flow can
        // render the friendly Reconnect prompt. Other typed errors
        // (RATE_LIMIT, GENERIC) also propagate so callers can route on
        // them. Before this discriminator, all failures collapsed to
        // `null`, which the Match handler treated as "no transactions
        // found" and the user never saw the Reconnect prompt.
        return { kind: 'plaid_error', error: syncResult.error };
      }
      const syncResponse = syncResult.data;

      // Step 2: Load ALL stored transactions grouped by account
      onLoadingChange?.(true, 'analyzing', 'Loading transactions...');
      const storedResponse = await fetchWithAuth(
        buildApiUrl('/api/plaid/transactions/stored'),
        {
          method: 'POST',
          body: JSON.stringify({ accountIds: plaidAccountIds }),
        },
      );
      if (!storedResponse.ok)
        throw new Error('Failed to load stored transactions');
      const storedData = await storedResponse.json();

      // Group by plaidAccountId
      const txByPlaidAccount = new Map<string, any[]>();
      for (const tx of storedData.transactions || []) {
        const list = txByPlaidAccount.get(tx.plaidAccountId) || [];
        list.push(tx);
        txByPlaidAccount.set(tx.plaidAccountId, list);
      }

      // Build per-account file sections
      const allFileNames: string[] = [];
      const allFileContents: Record<string, string> = {};
      const allFileSizes: Record<string, number> = {};
      const allParsedByFile: Record<string, any[]> = {};
      const allAccountNames: Record<string, string> = {};
      let hasTransactions = false;

      for (const account of budgetAccounts) {
        if (!account.plaidAccountId) continue;
        const txs = txByPlaidAccount.get(account.plaidAccountId) || [];
        if (txs.length === 0) continue;

        const converted = convertPlaidTransactions(txs);
        const builtState = buildPlaidFileHandlingState(converted, account.id);
        const fileName = builtState.fileNames[0];

        const uniqueFileName = `plaid-${account.id}.csv`;
        allFileNames.push(uniqueFileName);
        allFileContents[uniqueFileName] = builtState.fileContents[fileName];
        allFileSizes[uniqueFileName] = builtState.fileSizes[fileName];
        allParsedByFile[uniqueFileName] =
          builtState.parsedTransactionsByFile[fileName];
        allAccountNames[uniqueFileName] = account.id;
        hasTransactions = true;
      }

      if (!hasTransactions) {
        onLoadingChange?.(false);
        return { kind: 'empty' };
      }

      return {
        kind: 'ok',
        state: {
          fileNames: allFileNames,
          fileContents: allFileContents,
          fileSizes: allFileSizes,
          parsedTransactionsByFile: allParsedByFile,
          accountNames: allAccountNames,
          transactionText: Object.values(allFileContents).join('\n\n'),
          parsedTransactions: Object.values(allParsedByFile).flat(),
        },
        hadNewTransactions: syncResponse.transactions.length > 0,
      };
    },
    [fetchPlaidTransactions],
  );

  return { fetchAndConvert };
}
