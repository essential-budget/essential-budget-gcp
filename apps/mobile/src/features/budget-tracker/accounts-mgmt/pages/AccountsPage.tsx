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
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { IonContent, IonPage } from '@ionic/react';
import { useSearch } from '@/core/hooks/useSearch';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';

interface AccountsPageProps {
  accounts: Account[] | null;
}

const AccountsPage: React.FC<AccountsPageProps> = ({ accounts }) => {
  const { budgetTrackerService } = useApp();
  const [selectedAccount, setSelectedAccount] = useState<Account | null>(null);
  const toolbarRef = useRef<AccountsToolbarRef>(null);
  const { canEdit } = useBudgetPermission();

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

  useEffect(() => {
    const subscriptions = [
      budgetTrackerService.selectedAccount$.subscribe((account) =>
        setSelectedAccount(account),
      ),
    ];

    return () => subscriptions.forEach((sub) => sub.unsubscribe());
  }, [budgetTrackerService]);

  const handleReorder = async (draggedData: EntityWithId, toIndex: number) => {
    const account = draggedData as Account;
    try {
      if (account) {
        await budgetTrackerService.reorderAccounts(account.id, toIndex);
      }
    } catch (error) {
      console.error('Error reordering accounts:', error);
    }
  };

  const handleSelected = (account: Account | null) => {
    if (account) {
      budgetTrackerService.selectAccount(account.id);
    } else {
      budgetTrackerService.selectAccount('');
    }
  };

  const handleRowDoubleClick = () => {
    toolbarRef.current?.handleEdit();
  };

  if (!accounts) {
    return (
      <IonPage>
        <AppHeader />
        <IonContent>
          <DelayedSpinner delay={500} />
        </IonContent>
      </IonPage>
    );
  }

  return (
    <IonPage>
      <AppHeader
        onSearch={handleSearch}
        searchQuery={searchQuery}
        filteredCount={filteredCount}
      />
      <IonContent>
        <div className="page-layout">
          {accountsToDisplay.length === 0 ? (
            searchQuery.trim() ? (
              <>
                <AccountsToolbar
                  ref={toolbarRef}
                  selectedAccount={selectedAccount ?? undefined}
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
                  selectedAccount={selectedAccount ?? undefined}
                />
                <EmptyListMessage
                  listName="Accounts"
                  description="These track the balances of your checking accounts."
                />
              </>
            )
          ) : (
            <>
              <AccountsToolbar
                ref={toolbarRef}
                selectedAccount={selectedAccount ?? undefined}
              />
              <div className="grid-container">
                <AccountsGrid
                  accounts={accountsToDisplay}
                  selectedAccount={selectedAccount ?? undefined}
                  onReorder={canEdit ? handleReorder : undefined}
                  disableDragging={!canEdit}
                  onSelect={handleSelected}
                  onRowDoubleClick={handleRowDoubleClick}
                />
              </div>
            </>
          )}
        </div>
      </IonContent>
    </IonPage>
  );
};

export default AccountsPage;
