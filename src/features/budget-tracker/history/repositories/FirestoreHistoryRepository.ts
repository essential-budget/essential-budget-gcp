/**
 * Firestore implementation of HistoryRepository.
 * Manages history records in Firestore with the following features:
 * - Path: users/{userId}/budgets/{budgetId}/history/{historyId}
 * - Real-time updates via snapshot listeners
 * - Full text search using array-contains queries
 * - Complex query composition
 * - Batch operation support
 * - Pagination support
 *
 * @remarks
 * Uses Firestore collection queries with:
 * - Compound queries for search and filtering
 * - Pagination using limit/offset
 * - Server timestamps for all dates
 * - Array-based full text search index
 */
import { BehaviorSubject } from 'rxjs';
import { FirestoreRepository } from '@/core/repositories/FirestoreRepository';
import { HistoryRepository, HistoryOptions } from './HistoryRepository';
import { HistoryItem, ItemEventStatus } from '@/features/budget-tracker/types';
import {
  Firestore,
  WriteBatch,
  doc,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  getDocs,
  setDoc,
  deleteDoc,
  onSnapshot,
  QueryConstraint,
  DocumentSnapshot,
  DocumentData,
  Timestamp,
} from 'firebase/firestore';
import { FullTextIndexingUtils } from '@/core/utils/FullTextIndexingUtils';
import { removeUndefined } from '@/core/utils/ObjectUtils';

export interface HistoryDataSourceResult {
  items: HistoryItem[];
  hasMoreRows: boolean;
  cursor: DocumentSnapshot<DocumentData> | null;
}

export class FirestoreHistoryRepository
  extends FirestoreRepository<HistoryItem>
  implements HistoryRepository
{
  private userId?: string;

  private static readonly DEFAULT_LIMIT = 50;

  private budgetId?: string;
  private readonly historySubject = new BehaviorSubject<HistoryItem[] | null>(
    null,
  );
  private readonly selectedHistoryItemSubject =
    new BehaviorSubject<HistoryItem | null>(null);
  private unsubscribeHistory?: () => void;

  // Track the last document for pagination
  private lastDocumentSnapshot: DocumentSnapshot<DocumentData> | null = null;
  private isOperationInProgress = false;
  private pendingOperation: Promise<void> | null = null;

  public readonly history$ = this.historySubject.asObservable();
  public readonly selectedHistoryItem$ =
    this.selectedHistoryItemSubject.asObservable();

  constructor(protected readonly firestore: Firestore) {
    super(firestore);
  }

  protected getCollectionPath(): string {
    if (!this.userId) {
      throw new Error('User ID not set.');
    }
    if (!this.budgetId) {
      throw new Error('Budget ID not set.');
    }
    return `users/${this.userId}/budgets/${this.budgetId}/history`;
  }

  /**
   * Returns the last document snapshot for pagination
   */
  public getLastDocument(): DocumentSnapshot<DocumentData> | null {
    return this.lastDocumentSnapshot;
  }

  private initialize(): void {
    this.userId = '';
    this.budgetId = '';
    this.historySubject.next(null);
    this.selectedHistoryItemSubject.next(null);
    this.lastDocumentSnapshot = null;
  }

  setBudgetId(userId: string, budgetId: string | null): void {
    this.initialize();
    this.userId = userId;
    if (budgetId) {
      this.budgetId = budgetId;
      // Load both resolved and deleted items for tab enablement
      this.loadHistory({ 
        limit: 10, 
        status: [ItemEventStatus.Resolved, ItemEventStatus.Deleted] 
      });
    }
  }

  /**
   * Loads and subscribes to history items
   */
  async loadHistory(options?: HistoryOptions): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    // Wait for any pending operation to complete
    if (this.pendingOperation) {
      await this.pendingOperation;
    }

    // Mark that an operation is in progress
    this.isOperationInProgress = true;

    // Create a promise for this operation
    this.pendingOperation = new Promise<void>((resolve) => {
      // Unsubscribe from previous query
      this.unsubscribeHistory?.();

      // For fresh loads (no pagination), clear everything immediately
      if (!options?.lastDoc) {
        this.historySubject.next(null);
        this.lastDocumentSnapshot = null;
      }

      const constraints: QueryConstraint[] = [];
      this.addQueryConstraints(constraints, options);

      const historyQuery = query(this.getCollectionRef(), ...constraints);

      this.unsubscribeHistory = onSnapshot(
        historyQuery,
        (snapshot) => {
          const historyItems = snapshot.docs
            .map((doc) => this.deserializeDoc(doc))
            .filter((item): item is HistoryItem => item !== null);

          // Store the last document for pagination
          if (snapshot.docs.length > 0) {
            this.lastDocumentSnapshot = snapshot.docs[snapshot.docs.length - 1];
          } else {
            this.lastDocumentSnapshot = null;
          }

          // CRITICAL FIX: For pagination, only append if we haven't changed limits
          if (options?.lastDoc) {
            const currentItems = this.historySubject.value ?? [];
            // Ensure we're continuing the same query (not a limit change)
            if (currentItems.length > 0) {
              this.historySubject.next([...currentItems, ...historyItems]);
            } else {
              // If current items is empty, this is a fresh query, not pagination
              this.historySubject.next(historyItems);
            }
          } else {
            // Fresh load - replace everything
            this.historySubject.next(historyItems);
          }

          // Update selected item if it changed
          const selectedItem = this.selectedHistoryItemSubject.value;
          if (selectedItem) {
            const updatedItem = historyItems.find(
              (h) => h.id === selectedItem.id,
            );
            if (updatedItem !== selectedItem) {
              this.selectedHistoryItemSubject.next(updatedItem || null);
            }
          }

          // Operation is complete
          this.isOperationInProgress = false;
          this.pendingOperation = null;
          resolve();
        },
        (error) => {
          console.error('History subscription error:', error);
          this.historySubject.next(null);
          this.isOperationInProgress = false;
          this.pendingOperation = null;
          resolve();
        },
      );
    });

    await this.pendingOperation;
  }

  /**
   * Gets a page of history items for infinite scrolling
   */
  async getHistoryItemsWithCursor(
    searchText: string | null,
    startAfterDoc: DocumentSnapshot<DocumentData> | null,
    pageLimit: number,
    statusFilter?: ItemEventStatus[],
  ): Promise<{
    items: HistoryItem[];
    hasMoreRows: boolean;
    cursor: DocumentSnapshot<DocumentData> | null;
  }> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    // console.log('[getHistoryItemsWithCursor] called with:');
    // console.log('  searchText:', searchText);
    // console.log('  startAfterDoc:', startAfterDoc?.id ?? null);
    // console.log('  pageLimit:', pageLimit);

    const constraints: QueryConstraint[] = [];

    // Handle status filter similar to other methods
    if (!statusFilter?.length) {
      // Default to Resolved for backward compatibility when no status provided
      constraints.push(where('sts', '==', ItemEventStatus.Resolved));
    } else if (statusFilter.length === 1) {
      // Single status filter
      constraints.push(where('sts', '==', statusFilter[0]));
    } else {
      // Multiple status filter using 'in' operator
      constraints.push(where('sts', 'in', statusFilter));
    }

    if (searchText) {
      const normalizedText =
        FullTextIndexingUtils.normalizeSearchText(searchText);
      // console.log('  normalized search text:', normalizedText);
      constraints.push(
        where('fullTextIndex', 'array-contains', normalizedText),
      );
    }

    constraints.push(orderBy('dt', 'desc'));

    if (startAfterDoc) {
      constraints.push(startAfter(startAfterDoc));
    }

    constraints.push(limit(pageLimit));

    // console.log('  Final query constraints:', constraints);

    const historyQuery = query(this.getCollectionRef(), ...constraints);
    const snapshot = await getDocs(historyQuery);

    const docs = snapshot.docs;
    // console.log('  Retrieved docs:', docs.length);

    const items = docs
      .map((doc) => {
        const deserialized = this.deserializeDoc(doc);
        if (!deserialized) {
          console.warn('  Skipped null deserialized doc:', doc.id);
        }
        return deserialized;
      })
      .filter((item): item is HistoryItem => item !== null);

    const hasMoreRows = items.length === pageLimit;
    const cursor = hasMoreRows ? docs[docs.length - 1] : null;

    // console.log('  Returned items:', items.length);
    // console.log('  hasMoreRows:', hasMoreRows);
    // console.log('  cursor:', cursor?.id ?? null);

    return {
      items,
      hasMoreRows,
      cursor,
    };
  }

  /**
   * Creates a history record
   */
  async createHistoryItem(
    historyItem: HistoryItem,
    batch?: WriteBatch,
  ): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    removeUndefined(historyItem);

    if (batch) {
      batch.set(doc(this.getCollectionRef(), historyItem.id), historyItem);
    } else {
      await setDoc(doc(this.getCollectionRef(), historyItem.id), historyItem);
    }
  }

  /**
   * Adds query constraints based on options.
   *
   * For pagination, components should:
   * 1. Store the last document from each query
   * 2. Pass it as lastDoc in the next query options
   *
   * @example
   * ```typescript
   * // In your component:
   * const [lastDoc, setLastDoc] = useState<DocumentSnapshot | null>(null);
   *
   * // First page
   * await loadHistory({ limit: 10 });
   *
   * // Next page - pass the last doc from previous results
   * await loadHistory({
   *   limit: 10,
   *   lastDoc: lastDoc
   * });
   *
   * // Store last doc from results
   * historyService.history$.subscribe(items => {
   *   if (items.length > 0) {
   *     setLastDoc(items[items.length - 1]);
   *   }
   * });
   * ```
   *
   * @param constraints - Array to add query constraints to
   * @param options - Query options
   * @param options.status - Filter by one or more status values
   * @param options.searchText - Search text to filter by
   * @param options.startDate - Filter by start date
   * @param options.endDate - Filter by end date
   * @param options.lastDoc - Last document from previous query (for pagination)
   * @param options.limit - Maximum number of results to return
   */
  private addQueryConstraints(
    constraints: QueryConstraint[],
    options?: HistoryOptions,
  ): void {
    // Default status to RESOLVED if not specified
    if (!options?.status?.length) {
      constraints.push(where('sts', '==', ItemEventStatus.Resolved));
    } else {
      constraints.push(where('sts', 'in', options.status));
    }

    // Handle search text - use array-contains for fullTextIndex
    if (options?.searchText) {
      constraints.push(
        where(
          'fullTextIndex',
          'array-contains',
          FullTextIndexingUtils.normalizeSearchText(options.searchText),
        ),
      );
    }

    // Always order by date desc
    constraints.push(orderBy('dt', 'desc'));

    // Add pagination support
    if (options?.lastDoc) {
      constraints.push(startAfter(options.lastDoc));
    }

    // Add limit last
    constraints.push(
      limit(options?.limit || FirestoreHistoryRepository.DEFAULT_LIMIT),
    );
  }

  /**
   * Searches history items
   */
  async search(
    searchText: string,
    options?: HistoryOptions,
  ): Promise<HistoryItem[] | null> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    // Wait for any pending operation to complete
    if (this.pendingOperation) {
      await this.pendingOperation;
    }

    // Mark that an operation is in progress
    this.isOperationInProgress = true;

    // If no search text, use loadHistory instead
    if (!searchText) {
      await this.loadHistory(options);
      return this.historySubject.value;
    }

    // For fresh searches (no pagination), immediately clear existing items
    if (!options?.lastDoc) {
      this.historySubject.next(null);
      this.lastDocumentSnapshot = null;
    }

    const searchOptions = {
      ...options,
      searchText: searchText.toLowerCase().trim(),
      status: [ItemEventStatus.Resolved],
    };

    const constraints: QueryConstraint[] = [];
    this.addQueryConstraints(constraints, searchOptions);

    const historyQuery = query(this.getCollectionRef(), ...constraints);

    const snapshot = await getDocs(historyQuery);

    // Store the last document for pagination
    if (snapshot.docs.length > 0) {
      this.lastDocumentSnapshot = snapshot.docs[snapshot.docs.length - 1];
    } else {
      this.lastDocumentSnapshot = null;
    }

    const historyItems = snapshot.docs
      .map((doc) => this.deserializeDoc(doc))
      .filter((item): item is HistoryItem => item !== null);

    // For pagination, append to existing results; otherwise, replace
    if (options?.lastDoc) {
      this.historySubject.next([
        ...(this.historySubject.value ?? []),
        ...historyItems,
      ]);
    } else {
      this.historySubject.next(historyItems);
    }

    this.isOperationInProgress = false;
    return historyItems;
  }

  /**
   * Gets history items for a specific item
   */
  async getByItemId(itemId: string): Promise<HistoryItem[]> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    const historyQuery = query(
      this.getCollectionRef(),
      where('itmId', '==', itemId),
    );

    const snapshot = await getDocs(historyQuery);
    return snapshot.docs
      .map((doc) => this.deserializeDoc(doc))
      .filter((item): item is HistoryItem => item !== null);
  }

  /**
   * Gets count of history records for an item
   */
  async getCountByItemId(itemId: string): Promise<number> {
    const items = await this.getByItemId(itemId);
    return items.length;
  }

  /**
   * Selects a history item
   */
  async selectHistoryItem(historyItemId: string): Promise<void> {
    const item = this.historySubject.value?.find((h) => h.id === historyItemId);
    this.selectedHistoryItemSubject.next(item ?? null);
  }

  /**
   * Deletes a history item
   */
  async deleteHistoryItem(historyItemId: string, batch?: WriteBatch): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    const historyRef = doc(
      this.firestore,
      `users/${this.userId}/budgets/${this.budgetId}/history/${historyItemId}`
    );

    if (batch) {
      batch.delete(historyRef);
    } else {
      await deleteDoc(historyRef);
    }
  }

  /**
   * Gets resolved history items within a date range
   * Used by charts to show actual amounts for resolved transactions
   * This method does not affect the subscription-based history grid
   * @param startDate - Start of date range (inclusive)
   * @param endDate - End of date range (exclusive)
   * @returns Promise of resolved history items within the date range
   */
  async getResolvedItemsForDateRange(
    startDate: Date,
    endDate: Date,
  ): Promise<HistoryItem[]> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    // Convert JavaScript Dates to Firestore Timestamps for the query
    const startTimestamp = Timestamp.fromDate(startDate);
    const endTimestamp = Timestamp.fromDate(endDate);

    // Query for resolved items within the date range
    // Using 'due' field which contains the original scheduled date
    const historyQuery = query(
      this.getCollectionRef(),
      where('sts', '==', ItemEventStatus.Resolved),
      where('due', '>=', startTimestamp),
      where('due', '<', endTimestamp),
      orderBy('due', 'asc'),
    );

    let snapshot;
    try {
      snapshot = await getDocs(historyQuery);
    } catch (queryError) {
      // If compound index is missing, try simpler query and filter manually
      const simpleQuery = query(
        this.getCollectionRef(),
        where('sts', '==', ItemEventStatus.Resolved)
      );
      
      snapshot = await getDocs(simpleQuery);
    }

    const items = snapshot.docs
      .map((doc) => {
        const item = this.deserializeDoc(doc);
        if (item) {
          // Check if we need to manually filter by date (in case of fallback query)
          const itemDueDate = item.due?.toDate ? item.due.toDate() : null;
          if (itemDueDate) {
            const inRange = itemDueDate >= startDate && itemDueDate < endDate;
            if (!inRange) {
              return null;
            }
          }
        }
        return item;
      })
      .filter((item): item is HistoryItem => item !== null);
    
    return items;
  }

  /**
   * Releases resources
   */
  dispose(): void {
    this.unsubscribeHistory?.();
    this.historySubject.complete();
    this.selectedHistoryItemSubject.complete();
  }
}
