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
  const [localCategories, setLocalCategories] = useState<Category[] | null>(null);
  const originalCategoriesRef = useRef<Category[] | null>(null);
  const toolbarRef = useRef<CategoriesToolbarRef>(null);

  useEffect(() => {
    const subscriptions = [
      budgetTrackerService.categories$.subscribe({
        next: (newCategories) => {
          console.log('Subscription update received');
          setCategories(newCategories);
          // Always keep localCategories in sync when we get updates from the server
          // unless we have unsaved local changes
          if (!originalCategoriesRef.current) {
            setLocalCategories(newCategories);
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
      (localCategories || categories)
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

  // Handler for onChange from SortableTree - updates local state immediately
  const handleTreeChange = useCallback((newItems: TreeItem[]) => {
    console.log('handleTreeChange called');
    const sourceCats = localCategories || categories;
    if (!sourceCats) return;

    // Store original state if this is the first change
    if (!originalCategoriesRef.current) {
      originalCategoriesRef.current = categories;
      console.log('Stored original categories for comparison');
    }

    // Build a flat map of all current categories
    const catMap = new Map<string, Category>();
    sourceCats.forEach(cat => catMap.set(cat.id, cat));

    // Function to recursively update categories based on tree structure
    const updateFromTree = (items: TreeItem[], parentId: string | null = null): Category[] => {
      const result: Category[] = [];

      items.forEach((item, index) => {
        const cat = catMap.get(item.id.toString());
        if (cat) {
          const updatedCat: Category = {
            ...cat,
            par: parentId || '',
            sort: index + 1,
            children: [],
          };
          result.push(updatedCat);

          // Process children recursively
          if (item.children && item.children.length > 0) {
            const childCats = updateFromTree(item.children, cat.id);
            result.push(...childCats);
            updatedCat.children = childCats;
          }
        }
      });

      return result;
    };

    // Update all categories from the new tree structure
    const updatedCategories = updateFromTree(newItems);

    // Re-establish children references for all categories
    updatedCategories.forEach(category => {
      category.children = updatedCategories.filter(c => c.par === category.id);
    });

    console.log('Setting localCategories with', updatedCategories.length, 'items');
    setLocalCategories(updatedCategories);
  }, [localCategories, categories]);

  const handleDrop = async (
    _activeId: string,
    _parentId: string | null,
    _overId: string | null,
    _items: TreeItem[],
  ) => {
    console.log('handleDrop called');

    // Use the stored original categories for comparison
    const originalCats = originalCategoriesRef.current;
    if (!originalCats || !localCategories) {
      console.log('No original categories to compare');
      return;
    }

    try {
      // Compare localCategories with the ORIGINAL state to find what changed
      const categoriesToUpdate: Category[] = [];

      localCategories.forEach(cat => {
        const originalCat = originalCats.find(c => c.id === cat.id);
        // Update if parent or sort changed
        if (originalCat && (originalCat.par !== cat.par || originalCat.sort !== cat.sort)) {
          categoriesToUpdate.push({
            ...cat,
            children: undefined, // Don't send children to backend
          } as Category);
        }
      });

      // If we have categories to update, batch update them
      if (categoriesToUpdate.length > 0) {
        console.log(`Updating ${categoriesToUpdate.length} categories after drag-drop`);
        await budgetTrackerService.updateCategories(categoriesToUpdate);
      }

      // Clear the original reference - we're done with this drag operation
      originalCategoriesRef.current = null;

      // The optimistic update will trigger the subscription, which will update both states
    } catch (error) {
      console.error('Error updating categories:', error);
      // On error, revert to the original state
      originalCategoriesRef.current = null;
      setLocalCategories(categories);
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
                  onChange={handleTreeChange}
                  onDrop={handleDrop}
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
