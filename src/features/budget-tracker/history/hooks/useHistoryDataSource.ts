import { useCallback, useRef, useEffect } from 'react';
import { IGetRowsParams, IDatasource } from 'ag-grid-community';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { DocumentSnapshot, DocumentData } from 'firebase/firestore';

export function useHistoryDataSource(searchQuery: string): IDatasource {
  const { budgetTrackerService } = useApp();

  const cursorCache = useRef<
    Map<number, DocumentSnapshot<DocumentData> | null>
  >(new Map());
  const reachedEndRef = useRef<boolean>(false);

  useEffect(() => {
    cursorCache.current.clear();
    reachedEndRef.current = false;
  }, [searchQuery]);

  const getRows = useCallback(
    async (params: IGetRowsParams) => {
      const { startRow, endRow, successCallback, failCallback } = params;

      try {
        const pageSize = endRow - startRow;

        // Retrieve cursor from cache or use null to start from the beginning
        const cursor = cursorCache.current.get(startRow) ?? null;

        const result = await budgetTrackerService.getHistoryItemsWithCursor(
          searchQuery.trim(),
          {
            lastDoc: cursor,
            limit: pageSize,
          },
        );

        const { items, hasMoreRows, cursor: nextCursor } = result;

        // Cache the cursor for the next page
        if (nextCursor && !cursorCache.current.has(endRow)) {
          cursorCache.current.set(endRow, nextCursor);
        }

        // Determine the last row if we’ve reached the end
        const lastRow =
          !hasMoreRows || items.length < pageSize
            ? startRow + items.length
            : undefined;

        successCallback(items, lastRow);
      } catch (error) {
        console.error('Failed to fetch history items:', error);
        failCallback();
      }
    },
    [budgetTrackerService, searchQuery],
  );

  return {
    getRows,
    rowCount: undefined, // Required for infinite scroll with unknown total
  };
}
