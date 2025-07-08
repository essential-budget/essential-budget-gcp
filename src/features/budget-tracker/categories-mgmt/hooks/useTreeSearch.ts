// src/hooks/useTreeSearch.ts
import { useState, useMemo, useCallback } from 'react';
import { SearchUtils, SearchableField } from '@/core/utils/SearchUtils';

export interface TreeNode {
  id: string;
  children?: unknown[];
}

export interface UseTreeSearchProps<T> {
  items: T[];
  searchFields: SearchableField[];
  getChildren: (item: T) => T[];
}

export function useTreeSearch<T extends { id: string }>({
  items,
  searchFields,
  getChildren,
}: UseTreeSearchProps<T>) {
  const [searchQuery, setSearchQuery] = useState('');

  // Flatten the tree to create a searchable index
  const flattenedItems = useMemo(() => {
    const flattened: T[] = [];

    const flatten = (nodes: T[]) => {
      for (const node of nodes) {
        flattened.push(node);
        const children = getChildren(node);
        if (children.length > 0) {
          flatten(children);
        }
      }
    };

    flatten(items);
    return flattened;
  }, [items, getChildren]);

  // Create search index on flattened items
  const searchIndex = useMemo(() => {
    return SearchUtils.createSearchIndex<T>(flattenedItems, {
      fields: searchFields,
    });
  }, [flattenedItems, searchFields]);

  // Create filtered items based on search query
  const filteredItems = useMemo(() => {
    if (!searchQuery.trim()) {
      return items;
    }

    // Search and get matching items
    const matchedItems = searchIndex(searchQuery);
    const matchedIds = new Set(matchedItems.map((item) => item.id));

    // Function to check if node or any children match
    const hasMatch = (node: T): boolean => {
      if (matchedIds.has(node.id)) return true;

      const children = getChildren(node);
      for (const child of children) {
        if (hasMatch(child)) return true;
      }

      return false;
    };

    // Filter the tree preserving structure
    const filterTree = (nodes: T[]): T[] => {
      return nodes
        .filter((node) => hasMatch(node))
        .map((node) => ({
          ...node,
          children:
            getChildren(node).length > 0
              ? filterTree(getChildren(node))
              : getChildren(node),
        }));
    };

    return filterTree(items);
  }, [items, searchQuery, searchIndex, getChildren]);

  // Calculate filtered count
  const filteredCount = useMemo(() => {
    if (!searchQuery.trim()) {
      return 0;
    }
    return searchIndex(searchQuery).length;
  }, [searchQuery, searchIndex]);

  // Handler for search
  const handleSearch = useCallback((query: string) => {
    setSearchQuery(query);
  }, []);

  const itemsToDisplay = searchQuery.trim() ? filteredItems : items;

  return {
    searchQuery,
    filteredCount,
    handleSearch,
    itemsToDisplay,
  };
}
