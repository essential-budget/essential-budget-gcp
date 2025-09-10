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
  const { budgetTrackerService, preferences } = useApp();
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

          // Log the root categories after update
          if (newCategories) {
            const rootCats = newCategories
              .filter((c) => !c.par)
              .sort((a, b) => (a.sort || 0) - (b.sort || 0));
            console.log('*** CATEGORIES UPDATED - Root categories in order:');
            rootCats.forEach((c, i) => {
              console.log(`***   ${i}: ${c.nm} (sort: ${c.sort})`);
            });
          }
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
    return children.sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }, []);

  // Use the tree search hook - pass sorted root categories
  const {
    searchQuery,
    filteredCount,
    handleSearch,
    itemsToDisplay: filteredCategories,
  } = useTreeSearch({
    items:
      categories
        ?.filter((c) => !c.par)
        .sort((a, b) => (a.sort || 0) - (b.sort || 0)) || [],
    searchFields: [{ field: 'nm' }],
    getChildren,
  });

  const handleSelect = (id: UniqueIdentifier) => {
    budgetTrackerService.selectCategory(id.toString());
    // If single-tap edit is enabled, also trigger edit action
    if (preferences.singleTapEdit) {
      handleRowDoubleClick();
    }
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

  const handleDrop = async (
    activeId: string,
    parentId: string | null,
    overId: string | null,
  ) => {
    try {
      const allCats = categories ?? [];
      const activeCategory = allCats.find((c) => c.id === activeId);
      if (!activeCategory) return;

      // If there's no drop target and item hasn't changed parent, it's likely a click
      // Don't process this as a drop
      if (!overId && parentId === (activeCategory.par || null)) {
        return;
      }

      // Get siblings at target level (excluding dragged item)
      const siblings = allCats
        .filter((c) => c.par === (parentId ?? '') && c.id !== activeId)
        .sort((a, b) => (a.sort || 0) - (b.sort || 0));

      let newSort: number;

      if (siblings.length === 0) {
        // First item at this level
        newSort = 1;
      } else if (overId === activeId && activeCategory.par && !parentId) {
        // Un-nesting: place after former parent
        const parentIndex = siblings.findIndex(
          (c) => c.id === activeCategory.par,
        );
        if (parentIndex >= 0) {
          newSort =
            parentIndex === siblings.length - 1
              ? (siblings[parentIndex].sort || 0) + 1
              : ((siblings[parentIndex].sort || 0) +
                  (siblings[parentIndex + 1].sort || 0)) /
                2;
        } else {
          // Fallback: find natural position
          const insertIdx = siblings.findIndex(
            (c) => (c.sort || 0) > (activeCategory.sort || 0),
          );
          if (insertIdx === -1) {
            newSort = (siblings[siblings.length - 1].sort || 0) + 1;
          } else if (insertIdx === 0) {
            newSort = (siblings[0].sort || 1) / 2;
          } else {
            newSort =
              ((siblings[insertIdx - 1].sort || 0) +
                (siblings[insertIdx].sort || 0)) /
              2;
          }
        }
      } else if (overId && overId !== activeId) {
        // Standard reordering
        let overIndex = siblings.findIndex((c) => c.id === overId);
        let effectiveOverId = overId;

        // If overId not found in siblings, it might be a nested child
        if (overIndex === -1) {
          const overCategory = allCats.find((c) => c.id === overId);
          if (overCategory && overCategory.par) {
            // overId is a nested item, use its parent instead
            effectiveOverId = overCategory.par;
            overIndex = siblings.findIndex((c) => c.id === effectiveOverId);
          }
        }

        if (overIndex !== -1) {
          // Determine drag direction
          const currentItems = allCats
            .filter((c) => c.par === (parentId ?? ''))
            .sort((a, b) => (a.sort || 0) - (b.sort || 0));
          const activeIdx = currentItems.findIndex((c) => c.id === activeId);
          const overIdx = currentItems.findIndex((c) => c.id === effectiveOverId);
          const isDraggingUp = activeIdx > overIdx;

          if (isDraggingUp) {
            // Insert BEFORE target
            newSort =
              overIndex === 0
                ? (siblings[0].sort || 1) / 2
                : ((siblings[overIndex - 1].sort || 0) +
                    (siblings[overIndex].sort || 0)) /
                  2;
          } else {
            // Insert AFTER target
            newSort =
              overIndex === siblings.length - 1
                ? (siblings[overIndex].sort || 0) + 1
                : ((siblings[overIndex].sort || 0) +
                    (siblings[overIndex + 1].sort || 0)) /
                  2;
          }
        } else {
          // Over item not a direct sibling - place at end
          newSort = (siblings[siblings.length - 1]?.sort || 0) + 1;
        }
      } else {
        // No target - place at end
        newSort = (siblings[siblings.length - 1]?.sort || 0) + 1;
      }

      // Update only the moved category
      await budgetTrackerService.updateCategories([
        {
          ...activeCategory,
          par: parentId || '',
          sort: newSort,
        },
      ]);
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
                  onDrop={(activeId, parentId, overId) =>
                    handleDrop(activeId, parentId, overId)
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
