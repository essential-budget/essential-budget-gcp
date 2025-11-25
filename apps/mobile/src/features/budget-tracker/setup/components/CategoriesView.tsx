import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import {
  Category,
  isCustomIconReference,
  extractCustomIconKey,
} from '@my-eb-app/shared/types/budget-tracker';
import CategoriesToolbar, {
  CategoriesToolbarRef,
} from '@/features/budget-tracker/categories-mgmt/components/CategoriesToolbar';
import { SortableTree } from '@/core/components/SortableTree/SortableTree';
import { TreeItem } from '@/core/components/SortableTree/types';
import { UniqueIdentifier } from '@dnd-kit/core';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import { useTreeSearch } from '@/features/budget-tracker/categories-mgmt/hooks/useTreeSearch';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { useCustomIcons } from '@/features/budget-tracker/hooks/useCustomIcons';

const MAX_CATEGORY_LEVEL = 2;

interface CategoriesViewProps {
  onReady?: (
    handleSearch: (query: string) => void,
    searchQuery: string,
    filteredCount: number,
  ) => void;
}

const CategoriesView: React.FC<CategoriesViewProps> = ({ onReady }) => {
  const { budgetTrackerService } = useApp();
  const { canEdit } = useBudgetPermission();
  const [selectedCategory, setSelectedCategory] = useState<Category | null>(
    null,
  );
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [isReordering, setIsReordering] = useState(false);
  const toolbarRef = useRef<CategoriesToolbarRef>(null);

  // Get budget ID from categories for custom icons
  const budgetId = categories?.[0]?.bgt || selectedCategory?.bgt;
  const { icons: customIcons, refresh: refreshCustomIcons } = useCustomIcons(budgetId);

  useEffect(() => {
    const subscriptions = [
      budgetTrackerService.categories$.subscribe({
        next: (newCategories) => {
          setCategories(newCategories);
          // Refresh custom icons when categories change in case new custom icons were added
          // This ensures custom icon SVGs are available for display
          refreshCustomIcons();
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
  }, [budgetTrackerService, refreshCustomIcons]);

  // Function to get children for a category - ensure they're sorted
  const getChildren = useCallback((category: Category) => {
    const children = category.children || [];
    // Create a copy of the array before sorting to avoid mutating read-only arrays
    return [...children].sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }, []);

  // Memoize sorted root categories to prevent unnecessary re-renders
  const sortedRootCategories = useMemo(() => {
    if (!categories) return [];
    return categories
      .filter((c) => !c.par)
      .slice()
      .sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }, [categories]);

  // Use the tree search hook - pass memoized sorted root categories
  const {
    searchQuery,
    filteredCount,
    handleSearch,
    itemsToDisplay: filteredCategories,
  } = useTreeSearch({
    items: sortedRootCategories,
    searchFields: [{ field: 'nm' }],
    getChildren,
  });

  // Notify parent when search state is ready
  useEffect(() => {
    if (onReady) {
      onReady(handleSearch, searchQuery, filteredCount);
    }
  }, [onReady, handleSearch, searchQuery, filteredCount]);

  const handleSelect = (id: UniqueIdentifier) => {
    budgetTrackerService.selectCategory(id.toString());
  };

  const handleRowDoubleClick = () => {
    toolbarRef.current?.handleEdit();
  };

  const mapCategory = useCallback((c: Category): TreeItem => {
    // Check if this category uses a custom icon
    let customIconSvg: string | undefined;
    if (c.icn && isCustomIconReference(c.icn)) {
      const iconKey = extractCustomIconKey(c.icn);
      if (iconKey) {
        const customIcon = customIcons.find((icon) => icon.key === iconKey);
        customIconSvg = customIcon?.svg;
      }
    }

    return {
      id: c.id,
      text: c.nm,
      collapsed: false,
      icon: c.icn,
      iconColor: c.clr,
      iconBackgroundColor: c.bg,
      customIconSvg,
      children: c.children?.map((child) => mapCategory(child)) ?? [],
    };
  }, [customIcons]);

  // Memoize tree items to prevent creating new objects on every render
  const treeItems = useMemo(() => {
    return filteredCategories.map((c) => mapCategory(c));
  }, [filteredCategories, mapCategory]);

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
    setIsReordering(true);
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
      const categoriesAtLevel =
        categories
          ?.filter((c) => (c.par || '') === (parentId || ''))
          .sort((a, b) => (a.sort ?? 100) - (b.sort ?? 100)) || [];

      // Calculate new sort value based on neighbors at new position
      let newSort: number;

      if (newPosition === 0) {
        // Moving to first position
        const nextCategory = categoriesAtLevel.find(
          (c) => orderedIds[1] === c.id,
        );
        newSort = nextCategory ? (nextCategory.sort ?? 100) / 2 : 100;
      } else if (newPosition >= orderedIds.length - 1) {
        // Moving to last position
        const prevCategory = categoriesAtLevel.find(
          (c) => orderedIds[newPosition - 1] === c.id,
        );
        newSort = prevCategory ? (prevCategory.sort ?? 100) + 1 : 100;
      } else {
        // Moving between two items
        const prevCategory = categoriesAtLevel.find(
          (c) => orderedIds[newPosition - 1] === c.id,
        );
        const nextCategory = categoriesAtLevel.find(
          (c) => orderedIds[newPosition + 1] === c.id,
        );
        if (prevCategory && nextCategory) {
          newSort =
            ((prevCategory.sort ?? 100) + (nextCategory.sort ?? 100)) / 2;
        } else if (prevCategory) {
          newSort = (prevCategory.sort ?? 100) + 1;
        } else if (nextCategory) {
          newSort = (nextCategory.sort ?? 100) / 2;
        } else {
          newSort = 100;
        }
      }

      // Check if this category needs updating
      // Normalize parent values: undefined and empty string are the same (top-level)
      const currentParent = draggedCategory.par || '';
      const newParent = parentId || '';
      const needsParentUpdate = currentParent !== newParent;
      const needsSortUpdate = draggedCategory.sort !== newSort;

      if (needsParentUpdate || needsSortUpdate) {
        // Only update the fields that changed (but include required fields for validation)
        const updatedCategory: Partial<Category> & { id: string; bgt: string } = {
          id: draggedCategory.id,
          bgt: draggedCategory.bgt, // Required for budget ownership validation
          sort: newSort,
        };

        // Only include parent field if it's actually changing
        if (needsParentUpdate) {
          updatedCategory.par = newParent;
        }

        await budgetTrackerService.updateCategories([updatedCategory as Category]);
      }
    } catch (error) {
      console.error('Error updating categories:', error);
      // Re-throw so SortableTree can revert optimistic update
      throw error;
    } finally {
      setIsReordering(false);
    }
  };

  if (!categories) {
    return <DelayedSpinner delay={500} />;
  }

  return (
    <div className="page-layout">
      {treeItems.length === 0 ? (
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
              description="These are used to organize your income and expenses."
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
          <div className="tree-container">
            <SortableTree
              items={treeItems}
              collapsible
              onSelect={handleSelect}
              onDoubleClick={handleRowDoubleClick}
              maxLevel={MAX_CATEGORY_LEVEL}
              maxLevelMessage="Only two category levels are supported."
              onDrop={
                canEdit && !isReordering
                  ? (activeId, parentId, overId, items) =>
                      handleDrop(activeId, parentId, overId, items)
                  : undefined
              }
            />
          </div>
        </>
      )}
    </div>
  );
};

export default CategoriesView;
