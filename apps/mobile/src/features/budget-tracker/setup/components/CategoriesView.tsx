import React, {
  useEffect,
  useState,
  useCallback,
  useRef,
  useMemo,
} from 'react';
import { Category } from '@my-eb-app/shared/types/budget-tracker';
import { getCategoryColor, type CategoryForColor } from '@my-eb-app/shared';
import CategoriesToolbar, {
  CategoriesToolbarRef,
} from '@/features/budget-tracker/categories-mgmt/components/CategoriesToolbar';
import { SortableTree } from '@/core/components/SortableTree/SortableTree';
import { TreeItem } from '@/core/components/SortableTree/types';
import { UniqueIdentifier } from '@dnd-kit/core';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import SetupEmptyState from './SetupEmptyState';
import { useTreeSearch } from '@/features/budget-tracker/categories-mgmt/hooks/useTreeSearch';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { useTheme } from '@/core/contexts/ThemeContext';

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
  const { requestOrThrow } = useApiRequest();
  const { presentWarning } = useAppToast();
  const { canEditContent } = useBudgetPermission();
  const { palette, backgroundColor } = useTheme();
  const [selectedCategory, setSelectedCategory] = useState<Category | null>(
    null,
  );
  const [categories, setCategories] = useState<Category[] | null>(null);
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

  // Memoize sorted root categories to prevent unnecessary re-renders
  const sortedRootCategories = useMemo(() => {
    if (!categories) return [];
    return categories
      .filter((c) => !c.par)
      .slice()
      .sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }, [categories]);

  // Group root categories by type for separate trees
  const categoriesByType = useMemo(() => {
    const grouped: Record<'I' | 'E' | 'T', Category[]> = {
      I: [],
      E: [],
      T: [],
    };
    for (const cat of sortedRootCategories) {
      grouped[cat.typ].push(cat);
    }
    return grouped;
  }, [sortedRootCategories]);

  // Tree configuration for rendering 3 separate trees
  const treeConfig: Array<{ type: 'I' | 'E' | 'T'; label: string }> = [
    { type: 'I', label: 'Income' },
    { type: 'T', label: 'Transfers' },
    { type: 'E', label: 'Expenses' },
  ];

  // Flatten categories for color resolution (getCategoryColor needs all categories)
  const categoriesForColor = useMemo((): (CategoryForColor & {
    id: string;
  })[] => {
    if (!categories) return [];
    const flatList: (CategoryForColor & { id: string })[] = [];
    const flatten = (cats: Category[]) => {
      for (const c of cats) {
        flatList.push({ id: c.id, typ: c.typ, sort: c.sort ?? 0, par: c.par });
        if (c.children) flatten(c.children);
      }
    };
    flatten(categories);
    return flatList;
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

  const mapCategory = useCallback(
    (c: Category): TreeItem => {
      // Find this category in the flat list for color resolution
      const categoryForColor = categoriesForColor.find(
        (cat) => cat.id === c.id,
      );
      const context = { palette, backgroundColor };
      const iconColor = categoryForColor
        ? getCategoryColor(categoryForColor, categoriesForColor, context)
        : undefined;

      return {
        id: c.id,
        text: c.nm,
        collapsed: false,
        icon: c.icn,
        iconColor,
        children: c.children?.map((child) => mapCategory(child)) ?? [],
      };
    },
    [categoriesForColor, palette, backgroundColor],
  );

  // Memoize tree items to prevent creating new objects on every render
  const treeItems = useMemo(() => {
    return filteredCategories.map((c) => mapCategory(c));
  }, [filteredCategories, mapCategory]);

  // Create tree items grouped by type (for when not searching)
  const treeItemsByType = useMemo(() => {
    const result: Record<'I' | 'E' | 'T', TreeItem[]> = { I: [], E: [], T: [] };
    for (const type of ['I', 'E', 'T'] as const) {
      result[type] = categoriesByType[type].map((c) => mapCategory(c));
    }
    return result;
  }, [categoriesByType, mapCategory]);

  // Check if any tree has items (for empty state)
  const hasAnyCategories = useMemo(() => {
    return treeConfig.some(({ type }) => categoriesByType[type].length > 0);
  }, [categoriesByType]);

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
    // Normalize parent values: undefined and empty string are the same (top-level)
    const currentParent = draggedCategory.par || '';
    const newParent = parentId || '';
    const needsParentUpdate = currentParent !== newParent;

    // A subcategory must share its parent's type. Outside search the three
    // types render as separate trees, so this cannot happen; the search view
    // flattens them into one tree where dropping an expense under an income
    // parent IS reachable. Refuse it here so the row snaps back, rather than
    // letting it round-trip to the backend's rejection.
    if (needsParentUpdate && newParent) {
      const newParentCategory = categories?.find((c) => c.id === newParent);
      if (newParentCategory && newParentCategory.typ !== draggedCategory.typ) {
        presentWarning(
          'A category can only sit under a parent of the same type.',
        );
        throw new Error('Cross-type reparenting is not allowed');
      }
    }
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

      // requestOrThrow propagates errors to SortableTree for optimistic revert
      await requestOrThrow(
        () =>
          budgetTrackerService.updateCategories([updatedCategory as Category]),
        { context: 'reorder categories' },
      );
    }
  };

  if (!categories) {
    return <DelayedSpinner delay={500} />;
  }

  // Determine what to render based on search state
  const isSearching = searchQuery.trim().length > 0;

  return (
    <div className="page-layout">
      <CategoriesToolbar
        ref={toolbarRef}
        categories={categories}
        selectedCategory={selectedCategory ?? undefined}
      />

      {/* Empty state: no categories at all */}
      {!hasAnyCategories && !isSearching && (
        <SetupEmptyState entityType="categories" />
      )}

      {/* Empty search results */}
      {isSearching && treeItems.length === 0 && (
        <EmptyListMessage
          listName="Results"
          description="No categories match your search query."
          showToolbarTip={false}
        />
      )}

      {/* Search results: show in single flat tree */}
      {isSearching && treeItems.length > 0 && (
        <div className="tree-container">
          <SortableTree
            items={treeItems}
            collapsible
            selectedId={selectedCategory?.id ?? null}
            onSelect={handleSelect}
            onDoubleClick={handleRowDoubleClick}
            maxLevel={MAX_CATEGORY_LEVEL}
            maxLevelMessage="Only two category levels are supported."
            onDrop={
              canEditContent
                ? (activeId, parentId, overId, items) =>
                    handleDrop(activeId, parentId, overId, items)
                : undefined
            }
          />
        </div>
      )}

      {/* Normal view: show 3 separate trees by type */}
      {!isSearching && hasAnyCategories && (
        <div className="tree-container">
          {treeConfig.map(({ type, label }) => {
            const items = treeItemsByType[type];
            // Only render tree if it has items
            if (items.length === 0) return null;
            return (
              <div key={type} className="category-tree-section">
                <SortableTree
                  items={items}
                  headerLabel={label}
                  collapsible
                  selectedId={selectedCategory?.id ?? null}
                  onSelect={handleSelect}
                  onDoubleClick={handleRowDoubleClick}
                  maxLevel={MAX_CATEGORY_LEVEL}
                  maxLevelMessage="Only two category levels are supported."
                  onDrop={
                    canEditContent
                      ? (activeId, parentId, overId, treeItems) =>
                          handleDrop(activeId, parentId, overId, treeItems)
                      : undefined
                  }
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default CategoriesView;
