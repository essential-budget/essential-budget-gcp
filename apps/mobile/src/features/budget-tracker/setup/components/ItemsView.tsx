import React, { useEffect, useState, useMemo } from 'react';
import { combineLatest } from 'rxjs';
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
import SetupEmptyState from './SetupEmptyState';
import { useSearch } from '@/core/hooks/useSearch';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import ItemEditModal from '@/features/budget-tracker/items-mgmt/components/ItemEditModal';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';

interface ItemsViewProps {
  onReady?: (
    handleSearch: (query: string) => void,
    searchQuery: string,
    filteredCount: number,
  ) => void;
}

const ItemsView: React.FC<ItemsViewProps> = ({ onReady }) => {
  const { budgetTrackerService } = useApp();
  const { request } = useApiRequest();
  const { canEditContent } = useBudgetPermission();
  const [items, setItems] = useState<Item[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [isDataLoaded, setIsDataLoaded] = useState(false);
  const [selectedItem, setSelectedItem] = useState<Item | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [itemToEdit, setItemToEdit] = useState<Item | undefined>(undefined);
  const [openGridSettings, setOpenGridSettings] = useState<(() => void) | null>(null);

  // Subscribe to all required data using combineLatest to ensure sync
  useEffect(() => {
    // Use combineLatest to ensure all data arrives together
    // This prevents rendering with partial/mismatched data
    const dataSubscription = combineLatest([
      budgetTrackerService.items$,
      budgetTrackerService.accounts$,
      budgetTrackerService.categories$,
    ]).subscribe({
      next: ([itms, accts, cats]) => {
        setItems(itms || []);
        setAccounts(accts || []);
        setCategories(cats || []);
        setIsDataLoaded(true);
      },
      error: (error) => {
        console.error('Error loading items data:', error);
        setIsDataLoaded(true);
      },
    });

    // Selected item subscription can remain separate
    const selectedSubscription = budgetTrackerService.selectedItem$.subscribe({
      next: setSelectedItem,
      error: (error) => console.error('Error with selected item:', error),
    });

    return () => {
      dataSubscription.unsubscribe();
      selectedSubscription.unsubscribe();
    };
  }, [budgetTrackerService]);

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

  // Notify parent when search state is ready
  useEffect(() => {
    if (onReady) {
      onReady(handleSearch, searchQuery, filteredCount);
    }
  }, [onReady, handleSearch, searchQuery, filteredCount]);

  const handleReorder = async (draggedData: EntityWithId, toIndex: number) => {
    const item = draggedData as Item;
    if (item) {
      await request(
        () => budgetTrackerService.reorderItems(item.id, toIndex),
        { context: 'reorder items' },
      );
    }
  };

  const handleSelect = async (item: Item | null) => {
    if (item) {
      await budgetTrackerService.selectItem(item.id);
    } else {
      await budgetTrackerService.selectItem(null);
    }
  };

  const handleEdit = (item: Item) => {
    setItemToEdit(item);
    setIsEditModalOpen(true);
  };

  // Wait for all required data to load before rendering
  if (!isDataLoaded) {
    return <DelayedSpinner delay={500} />;
  }

  return (
    <>
      <div className="page-layout">
        {itemsToDisplay.length === 0 ? (
          searchQuery.trim() ? (
            <>
              <ItemsToolbar
                selectedItem={selectedItem ?? undefined}
                accounts={accounts}
                categories={categories}
                items={items}
                onOpenGridSettings={openGridSettings ?? undefined}
                rowCount={itemsToDisplay.length}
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
                onOpenGridSettings={openGridSettings ?? undefined}
                rowCount={itemsToDisplay.length}
              />
              <SetupEmptyState entityType="items" />
            </>
          )
        ) : (
          <>
            <ItemsToolbar
              selectedItem={selectedItem ?? undefined}
              accounts={accounts}
              categories={categories}
              items={items}
              onOpenGridSettings={openGridSettings ?? undefined}
              rowCount={itemsToDisplay.length}
            />
            <ItemsGrid
              items={itemsToDisplay}
              categories={categories}
              selectedItem={selectedItem ?? undefined}
              onReorder={canEditContent ? handleReorder : undefined}
              disableDragging={!canEditContent}
              showIconColumn={true}
              onSelect={handleSelect}
              onEdit={handleEdit}
              onSettingsReady={(openFn) => setOpenGridSettings(() => openFn)}
            />
          </>
        )}
      </div>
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
    </>
  );
};

export default ItemsView;
