import React, { useEffect, useState, useMemo } from 'react';
import ItemsGrid from '@/components/DataGrids/ItemsGrid';
import { useApp } from '@/contexts/AppContext';
import { Item, Account, Category } from '@/types/BudgetsModel';
import ItemsToolbar from '@/components/Toolbars/ItemsToolbar';
import { EntityWithId } from '@/components/DataGrids/base/types';
import DelayedSpinner from '@/components/DelayedSpinner';
import EmptyListMessage from '@/components/EmptyListMessage';
import AppHeader from '@/components/AppHeader';
import { IonContent, IonPage } from '@ionic/react';
import { useSearch } from '@/hooks/useSearch';

const ItemsPage: React.FC = () => {
  const { budgetTrackerService } = useApp();
  const [items, setItems] = useState<Item[] | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedItem, setSelectedItem] = useState<Item | null>(null);

  // Track sorted items
  const sortedItems = useMemo(
    () => [...(items || [])].sort((a, b) => a.sort - b.sort),
    [items],
  );

  // Use the simplified search hook
  const {
    searchQuery,
    filteredCount,
    handleSearch,
    itemsToDisplay: filteredItems,
  } = useSearch({
    items: sortedItems,
    searchFields: [
      { field: 'nm' },
      { field: 'account.nm' },
      { field: 'category.nm' },
    ],
  });

  // Ensure filtered items maintain the same sort order
  const itemsToDisplay = useMemo(
    () => [...filteredItems].sort((a, b) => a.sort - b.sort),
    [filteredItems],
  );

  useEffect(() => {
    const subscriptions = [
      budgetTrackerService.items$.subscribe({
        next: (items) => {
          if (items) {
            setItems(items);
          }
        },
        error: (error) => {
          console.error('Error loading items:', error);
        },
      }),
      budgetTrackerService.selectedItem$.subscribe({
        next: setSelectedItem,
        error: (error) => console.error('Error with selected item:', error),
      }),
      budgetTrackerService.accounts$.subscribe({
        next: (accounts) => {
          if (accounts) {
            setAccounts(accounts);
          }
        },
        error: (error) => console.error('Error loading accounts:', error),
      }),
      budgetTrackerService.categories$.subscribe({
        next: (categories) => {
          if (categories) {
            setCategories(categories);
          }
        },
        error: (error) => console.error('Error loading categories:', error),
      }),
    ];
    return () => subscriptions.forEach((sub) => sub.unsubscribe());
  }, [budgetTrackerService]);

  const handleReorder = async (draggedData: EntityWithId, toIndex: number) => {
    const item = draggedData as Item;
    try {
      if (item) {
        await budgetTrackerService.reorderItems(item.id, toIndex);
      }
    } catch (error) {
      console.error('Error reordering items:', error);
    }
  };

  const handleSelect = (item: Item | null) => {
    if (item) {
      budgetTrackerService.selectItem(item.id);
    } else {
      budgetTrackerService.selectItem(null);
    }
  };

  if (!items) {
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
          {itemsToDisplay.length === 0 ? (
            searchQuery.trim() ? (
              <>
                <ItemsToolbar
                  selectedItem={selectedItem ?? undefined}
                  accounts={accounts}
                  categories={categories}
                />
                <EmptyListMessage
                  listName="Results"
                  description="No items match your search query."
                  showToolbarTip={false}
                />
              </>
            ) : (
              <>
                <ItemsToolbar
                  selectedItem={selectedItem ?? undefined}
                  accounts={accounts}
                  categories={categories}
                />
                <EmptyListMessage
                  listName="Items"
                  description="These are your income sources and expenses with one-time or recurring schedules."
                />
              </>
            )
          ) : (
            <>
              <ItemsToolbar
                selectedItem={selectedItem ?? undefined}
                accounts={accounts}
                categories={categories}
              />
              <ItemsGrid
                items={itemsToDisplay}
                selectedItem={selectedItem ?? undefined}
                onReorder={handleReorder}
                onSelect={handleSelect}
              />
            </>
          )}
        </div>
      </IonContent>
    </IonPage>
  );
};

export default ItemsPage;
