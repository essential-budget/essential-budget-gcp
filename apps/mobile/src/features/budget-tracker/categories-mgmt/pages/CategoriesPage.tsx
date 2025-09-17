import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Category } from '@/features/budget-tracker/types';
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

const MAX_CATEGORY_LEVEL = 2;

const CategoriesPage: React.FC = () => {
  const { budgetTrackerService } = useApp();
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
          console.log('Subscription update received');
          setCategories(newCategories);
          // Categories are now always from the server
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

      // Build updates for all categories at this level
      const updates: Category[] = [];

      for (let i = 0; i < orderedIds.length; i++) {
        const id = orderedIds[i];
        const newSort = i + 1;

        // Find the category in our flat list
        const category = categories?.find((c) => c.id === id);
        if (!category) continue;

        // Check if this category needs updating
        const needsParentUpdate =
          id === activeId && category.par !== (parentId || '');
        const needsSortUpdate = category.sort !== newSort;

        if (needsParentUpdate || needsSortUpdate) {
          updates.push({
            ...category,
            par: id === activeId ? parentId || '' : category.par,
            sort: newSort,
          });
        }
      }

      if (updates.length > 0) {
        await budgetTrackerService.updateCategories(updates);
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
        <div className="page-layout">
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
              <div className="grid-container">
                <SortableTree
                  items={getCategories()}
                  collapsible
                  onSelect={handleSelect}
                  onDoubleClick={handleRowDoubleClick}
                  maxLevel={MAX_CATEGORY_LEVEL}
                  maxLevelMessage="Only two category levels are supported."
                  onDrop={(activeId, parentId, overId, items) =>
                    handleDrop(activeId, parentId, overId, items)
                  }
                />
              </div>
            </>
          )}
        </div>
      </IonContent>
    </IonPage>
  );
};

export default CategoriesPage;
