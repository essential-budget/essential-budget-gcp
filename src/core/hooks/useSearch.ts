// src/hooks/useSearch.ts
import { useState, useMemo, useCallback } from 'react';
import { SearchUtils, SearchableField } from '@/core/utils/SearchUtils';

export interface UseSearchProps<T> {
  items: T[];
  searchFields: SearchableField[];
}

export function useSearch<T>({ items, searchFields }: UseSearchProps<T>) {
  const [searchQuery, setSearchQuery] = useState('');

  // Create search index
  const searchIndex = useMemo(() => {
    return SearchUtils.createSearchIndex<T>(items, { fields: searchFields });
  }, [items, searchFields]);

  // Create the filtered items based on the current search query
  const filteredItems = useMemo(() => {
    if (!searchQuery.trim()) {
      return items;
    }
    return searchIndex(searchQuery);
  }, [items, searchIndex, searchQuery]);

  // Calculate the filtered count
  const filteredCount = useMemo(() => {
    if (!searchQuery.trim()) {
      return 0;
    }
    return filteredItems.length;
  }, [filteredItems, searchQuery]);

  // Create a debounced handler for search input
  const handleSearch = useCallback((query: string) => {
    setSearchQuery(query);
  }, []);

  // Determine which items to display
  const itemsToDisplay = searchQuery.trim() ? filteredItems : items;

  return {
    searchQuery,
    filteredCount,
    handleSearch,
    itemsToDisplay,
  };
}
