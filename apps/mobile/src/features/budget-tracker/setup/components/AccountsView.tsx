import React, { useEffect, useState, useMemo, useRef } from 'react';
import AccountsGrid from '@/features/budget-tracker/accounts-mgmt/components/AccountsGrid';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Account } from '@my-eb-app/shared/types/budget-tracker';
import AccountsToolbar, {
  AccountsToolbarRef,
} from '@/features/budget-tracker/accounts-mgmt/components/AccountsToolbar';
import { EntityWithId } from '@/core/types';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import SetupEmptyState from './SetupEmptyState';
import { useSearch } from '@/core/hooks/useSearch';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';

interface AccountsViewProps {
  onReady?: (
    handleSearch: (query: string) => void,
    searchQuery: string,
    filteredCount: number,
  ) => void;
}

const AccountsView: React.FC<AccountsViewProps> = ({ onReady }) => {
  const { budgetTrackerService } = useApp();
  const { request } = useApiRequest();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [selectedAccount, setSelectedAccount] = useState<Account | null>(null);
  const toolbarRef = useRef<AccountsToolbarRef>(null);
  const { canEditContent } = useBudgetPermission();
  const [openGridSettings, setOpenGridSettings] = useState<(() => void) | null>(
    null,
  );

  // Subscribe to accounts data
  useEffect(() => {
    const subscriptions = [
      budgetTrackerService.accounts$.subscribe({
        next: (newAccounts) => setAccounts(newAccounts),
        error: (error) => console.error('Error loading accounts:', error),
      }),
      budgetTrackerService.selectedAccount$.subscribe((account) =>
        setSelectedAccount(account),
      ),
    ];

    return () => subscriptions.forEach((sub) => sub.unsubscribe());
  }, [budgetTrackerService]);

  const sortedAccounts = useMemo(
    () => [...(accounts ?? [])].sort((a, b) => a.sort - b.sort),
    [accounts],
  );

  // Use the simplified search hook
  const { searchQuery, filteredCount, handleSearch, itemsToDisplay } =
    useSearch({
      items: sortedAccounts,
      searchFields: [{ field: 'nm' }],
    });

  // Re-sort the filtered results to maintain consistent ordering
  const accountsToDisplay = useMemo(
    () => [...itemsToDisplay].sort((a, b) => a.sort - b.sort),
    [itemsToDisplay],
  );

  // Notify parent when search state is ready
  useEffect(() => {
    if (onReady) {
      onReady(handleSearch, searchQuery, filteredCount);
    }
  }, [onReady, handleSearch, searchQuery, filteredCount]);

  const handleReorder = async (draggedData: EntityWithId, toIndex: number) => {
    const account = draggedData as Account;
    if (account) {
      await request(
        () => budgetTrackerService.reorderAccounts(account.id, toIndex),
        { context: 'reorder accounts' },
      );
    }
  };

  const handleSelected = (account: Account | null) => {
    if (account) {
      budgetTrackerService.selectAccount(account.id);
    } else {
      budgetTrackerService.selectAccount('');
    }
  };

  const handleRowDoubleClick = (account: Account) => {
    toolbarRef.current?.handleEdit(account);
  };

  if (!accounts) {
    return <DelayedSpinner delay={500} />;
  }

  return (
    <div className="page-layout">
      {accountsToDisplay.length === 0 ? (
        searchQuery.trim() ? (
          <>
            <AccountsToolbar
              ref={toolbarRef}
              accounts={accounts ?? []}
              selectedAccount={selectedAccount ?? undefined}
              onOpenGridSettings={openGridSettings ?? undefined}
              rowCount={accountsToDisplay.length}
            />
            <EmptyListMessage
              listName="Results"
              description="No accounts match your search query."
              showToolbarTip={false}
            />
          </>
        ) : (
          <>
            <AccountsToolbar
              ref={toolbarRef}
              accounts={accounts ?? []}
              selectedAccount={selectedAccount ?? undefined}
              onOpenGridSettings={openGridSettings ?? undefined}
              rowCount={accountsToDisplay.length}
            />
            <SetupEmptyState entityType="accounts" />
          </>
        )
      ) : (
        <>
          <AccountsToolbar
            ref={toolbarRef}
            accounts={accounts ?? []}
            selectedAccount={selectedAccount ?? undefined}
            onOpenGridSettings={openGridSettings ?? undefined}
            rowCount={accountsToDisplay.length}
          />
          <div className="grid-container">
            <AccountsGrid
              accounts={accountsToDisplay}
              selectedAccount={selectedAccount ?? undefined}
              onReorder={canEditContent ? handleReorder : undefined}
              disableDragging={!canEditContent}
              showIconColumn={true}
              onSelect={handleSelected}
              onRowDoubleClick={handleRowDoubleClick}
              onSettingsReady={(openFn) => setOpenGridSettings(() => openFn)}
            />
          </div>
        </>
      )}
    </div>
  );
};

export default AccountsView;
