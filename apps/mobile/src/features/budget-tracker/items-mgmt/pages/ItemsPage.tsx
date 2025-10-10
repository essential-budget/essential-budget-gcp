import React, { useEffect, useState, useMemo } from 'react';
import ItemsGrid from '@/features/budget-tracker/items-mgmt/components/ItemsGrid';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  Item,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import ItemsToolbar from '@/features/budget-tracker/items-mgmt/components/ItemsToolbar';
import { EntityWithId } from '@/core/types';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { IonContent, IonPage } from '@ionic/react';
import { useSearch } from '@/core/hooks/useSearch';
import ItemEditModal from '@/features/budget-tracker/items-mgmt/components/ItemEditModal';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';

const ItemsPage: React.FC = () => {
  const { budgetTrackerService } = useApp();
  const { canEdit } = useBudgetPermission();
  const [items, setItems] = useState<Item[]>([]);
  const [itemsLoaded, setItemsLoaded] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedItem, setSelectedItem] = useState<Item | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [itemToEdit, setItemToEdit] = useState<Item | undefined>(undefined);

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
          setItems(items || []);
          setItemsLoaded(true);
        },
        error: (error) => {
          console.error('Error loading items:', error);
          setItemsLoaded(true);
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

  const handleEdit = (item: Item) => {
    setItemToEdit(item);
    setIsEditModalOpen(true);
  };

  if (!itemsLoaded) {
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
                  items={items}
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
                  items={items}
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
                onReorder={canEdit ? handleReorder : undefined}
                disableDragging={!canEdit}
                onSelect={handleSelect}
                onEdit={handleEdit}
              />
            </>
          )}
        </div>
      </IonContent>
      <ItemEditModal
        isOpen={isEditModalOpen}
        onClose={() => {
          setIsEditModalOpen(false);
          setItemToEdit(undefined);
        }}
        item={itemToEdit}
        accounts={accounts}
        categories={categories}
        items={items}
      />
    </IonPage>
  );
};

export default ItemsPage;
