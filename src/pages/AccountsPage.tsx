import React, { useEffect, useState, useMemo } from 'react';
import AccountsGrid from '@/components/DataGrids/AccountsGrid';
import { useApp } from '@/contexts/AppContext';
import { Account } from '@/types/BudgetsModel';
import AccountsToolbar from '@/components/Toolbars/AccountsToolbar';
import { EntityWithId } from '@/components/DataGrids/base/types';
import DelayedSpinner from '@/components/DelayedSpinner';
import EmptyListMessage from '@/components/EmptyListMessage';
import AppHeader from '@/components/AppHeader';
import { IonContent, IonPage } from '@ionic/react';
import { useSearch } from '@/hooks/useSearch';

interface AccountsPageProps {
  accounts: Account[] | null;
}

const AccountsPage: React.FC<AccountsPageProps> = ({ accounts }) => {
  const { budgetTrackerService } = useApp();
  const [selectedAccount, setSelectedAccount] = useState<Account | null>(null);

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
      budgetTrackerService.selectAccount(null);
    }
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
              <AccountsToolbar selectedAccount={selectedAccount ?? undefined} />
              <div className="grid-container">
                <AccountsGrid
                  accounts={accountsToDisplay}
                  selectedAccount={selectedAccount ?? undefined}
                  onReorder={handleReorder}
                  onSelect={handleSelected}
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
