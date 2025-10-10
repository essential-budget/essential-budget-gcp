import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Category } from '@my-eb-app/shared/types/budget-tracker';
import CategoriesToolbar, {
  CategoriesToolbarRef,
} from '@/features/budget-tracker/categories-mgmt/components/CategoriesToolbar';
import { SortableTree } from '@/core/components/SortableTree/SortableTree';
import { TreeItem } from '@/core/components/SortableTree/types';
import { UniqueIdentifier } from '@dnd-kit/core';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { IonContent, IonPage } from '@ionic/react';
import { useTreeSearch } from '@/features/budget-tracker/categories-mgmt/hooks/useTreeSearch';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';

const MAX_CATEGORY_LEVEL = 2;

const CategoriesPage: React.FC = () => {
  const { budgetTrackerService } = useApp();
  const { canEdit } = useBudgetPermission();
  const [selectedCategory, setSelectedCategory] = useState<Category | null>(
    null,
  );
  const [categories, setCategories] = useState<Category[] | null>(null);
  // Remove localCategories - we'll work directly with categories from the subscription
  const toolbarRef = useRef<CategoriesToolbarRef>(null);

  useEffect(() => {
    const subscriptions = [
      budgetTrackerService.categories$.subscribe({
        next: (newCategories) => {
          setCategories(newCategories);
        },
        error: (error) => {
          console.error('Error loading categories:', error);
        },
      }),
      budgetTrackerService.selectedCategory$.subscribe((cat) =>
        setSelectedCategory(cat),
      ),
    ];

    return () => subscriptions.forEach((sub) => sub.unsubscribe());
  }, [budgetTrackerService]);

  // Function to get children for a category - ensure they're sorted
  const getChildren = useCallback((category: Category) => {
    const children = category.children || [];
    // Create a copy of the array before sorting to avoid mutating read-only arrays
    return [...children].sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }, []);

  // Use the tree search hook - pass sorted root categories from local state
  const {
    searchQuery,
    filteredCount,
    handleSearch,
    itemsToDisplay: filteredCategories,
  } = useTreeSearch({
    items:
      categories
        ?.filter((c) => !c.par)
        // Create a copy before sorting to avoid mutating read-only arrays
        .slice()
        .sort((a, b) => (a.sort || 0) - (b.sort || 0)) || [],
    searchFields: [{ field: 'nm' }],
    getChildren,
  });

  const handleSelect = (id: UniqueIdentifier) => {
    budgetTrackerService.selectCategory(id.toString());
  };

  const handleRowDoubleClick = () => {
    toolbarRef.current?.handleEdit();
  };

  const mapCategory = (c: Category): TreeItem => {
    return {
      id: c.id,
      text: c.nm,
      collapsed: false,
      icon: c.icn,
      iconColor: c.clr,
      iconBackgroundColor: c.bg,
      children: c.children?.map((child) => mapCategory(child)) ?? [],
    };
  };

  const getCategories = (): TreeItem[] => {
    // Use the filtered categories when searching
    const rootCategories = filteredCategories;
    const treeItems = rootCategories.map((c) => mapCategory(c));
    return treeItems;
  };

  // Remove handleTreeChange - we'll only use handleDrop like the old version

  /**
   * Updates the database when a category item is dropped.
   * The SortableTree already calculated the new tree structure,
   * so we just extract the order and update the database.
   */
  const handleDrop = async (
    activeId: string,
    parentId: string | null,
    _overId: string | null,
    items: TreeItem[],
  ) => {
    try {
      // Extract the IDs at the target level from the already-sorted tree
      const getOrderedIds = (
        treeItems: TreeItem[],
        targetParentId: string | null,
      ): string[] => {
        if (targetParentId === null) {
          // Get root level IDs
          return treeItems.map((item) => item.id.toString());
        }
        // Find parent and get its children IDs
        const findParent = (items: TreeItem[]): TreeItem | undefined => {
          for (const item of items) {
            if (item.id.toString() === targetParentId) return item;
            if (item.children) {
              const found = findParent(item.children);
              if (found) return found;
            }
          }
        };
        const parent = findParent(treeItems);
        return parent?.children?.map((child) => child.id.toString()) || [];
      };

      const orderedIds = getOrderedIds(items, parentId);

      // Find the dragged category
      const draggedCategory = categories?.find((c) => c.id === activeId);
      if (!draggedCategory) {
        return;
      }

      // Find position of dragged category in the new order
      const newPosition = orderedIds.indexOf(activeId);
      if (newPosition === -1) {
        return;
      }

      // Get categories at this level sorted by their current sort order
      const categoriesAtLevel = categories
        ?.filter((c) => (c.par || '') === (parentId || ''))
        .sort((a, b) => (a.sort ?? 100) - (b.sort ?? 100)) || [];

      // Calculate new sort value based on neighbors at new position
      let newSort: number;

      if (newPosition === 0) {
        // Moving to first position
        const nextCategory = categoriesAtLevel.find((c) => orderedIds[1] === c.id);
        newSort = nextCategory ? (nextCategory.sort ?? 100) / 2 : 100;
      } else if (newPosition >= orderedIds.length - 1) {
        // Moving to last position
        const prevCategory = categoriesAtLevel.find((c) => orderedIds[newPosition - 1] === c.id);
        newSort = prevCategory ? (prevCategory.sort ?? 100) + 1 : 100;
      } else {
        // Moving between two items
        const prevCategory = categoriesAtLevel.find((c) => orderedIds[newPosition - 1] === c.id);
        const nextCategory = categoriesAtLevel.find((c) => orderedIds[newPosition + 1] === c.id);
        if (prevCategory && nextCategory) {
          newSort = ((prevCategory.sort ?? 100) + (nextCategory.sort ?? 100)) / 2;
        } else if (prevCategory) {
          newSort = (prevCategory.sort ?? 100) + 1;
        } else if (nextCategory) {
          newSort = (nextCategory.sort ?? 100) / 2;
        } else {
          newSort = 100;
        }
      }

      // Check if this category needs updating
      const needsParentUpdate = draggedCategory.par !== (parentId || '');
      const needsSortUpdate = draggedCategory.sort !== newSort;

      if (needsParentUpdate || needsSortUpdate) {
        const updatedCategory = {
          ...draggedCategory,
          par: parentId || '',
          sort: newSort,
        };

        await budgetTrackerService.updateCategories([updatedCategory]);
      }
    } catch (error) {
      console.error('Error updating categories:', error);
    }
  };

  if (!categories) {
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
        {getCategories().length === 0 ? (
          searchQuery.trim() ? (
            <>
              <CategoriesToolbar
                ref={toolbarRef}
                categories={categories}
                selectedCategory={selectedCategory ?? undefined}
              />
              <EmptyListMessage
                listName="Results"
                description="No categories match your search query."
                showToolbarTip={false}
              />
            </>
          ) : (
            <>
              <CategoriesToolbar
                ref={toolbarRef}
                categories={categories}
                selectedCategory={selectedCategory ?? undefined}
              />
              <EmptyListMessage
                listName="Categories"
                description="These are used to organize your income sources and expenses."
              />
            </>
          )
        ) : (
          <>
            <CategoriesToolbar
              ref={toolbarRef}
              categories={categories}
              selectedCategory={selectedCategory ?? undefined}
            />
            <SortableTree
              items={getCategories()}
              collapsible
              onSelect={handleSelect}
              onDoubleClick={handleRowDoubleClick}
              maxLevel={MAX_CATEGORY_LEVEL}
              maxLevelMessage="Only two category levels are supported."
              onDrop={
                canEdit
                  ? (activeId, parentId, overId, items) =>
                      handleDrop(activeId, parentId, overId, items)
                  : undefined
              }
            />
          </>
        )}
      </IonContent>
    </IonPage>
  );
};

export default CategoriesPage;
