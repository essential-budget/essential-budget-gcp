import { useCallback, useRef, useEffect, useMemo } from 'react';
import { IGetRowsParams, IDatasource } from 'ag-grid-community';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { DocumentSnapshot, DocumentData } from 'firebase/firestore';
import { ItemEventStatus } from '@my-eb-app/shared/types/budget-tracker';

export function useHistoryDataSource(
  searchQuery: string,
  statusFilter?: ItemEventStatus[],
  onDataLoaded?: (itemCount?: number) => void,
): IDatasource {
  const { budgetTrackerService } = useApp();

  const cursorCache = useRef<
    Map<number, DocumentSnapshot<DocumentData> | null>
  >(new Map());
  const reachedEndRef = useRef<boolean>(false);

  useEffect(() => {
    cursorCache.current.clear();
    reachedEndRef.current = false;
  }, [searchQuery, statusFilter]);

  const onDataLoadedRef = useRef(onDataLoaded);
  onDataLoadedRef.current = onDataLoaded;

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
            status:
              statusFilter && statusFilter.length > 0
                ? statusFilter
                : undefined,
          },
        );

        const { items, hasMoreRows, cursor: nextCursor } = result;

        // Cache the cursor for the next page
        if (nextCursor && !cursorCache.current.has(endRow)) {
          cursorCache.current.set(endRow, nextCursor);
        }

        // Determine the last row if we've reached the end
        const lastRow =
          !hasMoreRows || items.length < pageSize
            ? startRow + items.length
            : undefined;

        successCallback(items, lastRow);

        // Notify that data has been loaded (for first page)
        if (startRow === 0 && onDataLoadedRef.current) {
          onDataLoadedRef.current(items.length);
        }
      } catch (error) {
        console.error('Failed to fetch history items:', error);
        failCallback();

        // Notify that loading is complete even on error (for first page)
        if (startRow === 0 && onDataLoadedRef.current) {
          onDataLoadedRef.current(0);
        }
      }
    },
    [budgetTrackerService, searchQuery, statusFilter],
  );

  return useMemo(
    () => ({
      getRows,
      rowCount: undefined, // Required for infinite scroll with unknown total
    }),
    [getRows],
  );
}
