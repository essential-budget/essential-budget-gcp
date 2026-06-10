/**
 * History Builder Service
 *
 * Extracted from AtomicOperations to eliminate duplicate implementations
 * of the itemEventData object construction.
 */

/**
 * Raw change record with joined item data from findChangeWithItemDataRaw
 */
export interface ChangeWithItemData {
  id: string;
  budget_id: string;
  item_id: string;
  schedule_id: string; // Schedule ID (positions are per-schedule)
  position: number;
  name: string | null;
  description: string | null;
  category_id: string | null;
  account_id: string | null;
  transfer_to_account_id: string | null;
  sort_order: number | null;
  amount: number | null;
  status: string | null;
  pay_on_date: Date | null;
  paid_date: Date | null;
  in_history: boolean;
  item_name: string;
  item_description: string | null;
}

/**
 * Resolution data for batch resolve operations
 */
export interface ResolutionOverrides {
  itemId?: string;
  position?: number;
  actualAmount?: number;
  actualDate?: string;
  notes?: string;
}

/**
 * The itemEventData structure expected by HistoryRepository.createHistoryEntry
 */
export interface ItemEventData {
  id: string;
  schId: string; // Schedule ID (required for schedule-level positions)
  pos: number; // Schedule-local position
  dueOn: Date; // Original scheduled date
  payOn?: Date; // Effective date (user-adjusted via change, or same as dueOn)
  amt: number;
  actualAmount?: number;
  schedule: { amt: number };
  item: {
    id: string;
    nm?: string;
    des?: string;
    act?: string;
    cat?: string;
    xfr?: string;
  };
  change?: {
    id?: string;
    nm?: string;
    des?: string;
    amt?: number;
    act?: string;
    cat?: string;
    xfr?: string;
    pdOn?: Date;
  };
}

/**
 * Build itemEventData from a change record with optional resolution overrides
 *
 * Used by:
 * - AtomicOperations.resolveItemEvent (no overrides)
 * - AtomicOperations.batchResolve (with resolution overrides)
 *
 * Encapsulates all fallback logic in one place:
 * - name: change.name || change.item_name
 * - description: resolution.notes || change.description || change.item_description
 * - dueOn: change.pay_on_date || new Date()
 * - paidDate: resolution.actualDate || change.paid_date
 */
export function buildFromChangeRecord(
  change: ChangeWithItemData,
  overrides?: ResolutionOverrides,
): ItemEventData {
  // Use ?? for overrides (caller explicitly passes values)
  // Use || for change fields (matches original behavior - treats empty strings as falsy)
  const itemId = overrides?.itemId ?? change.item_id;
  const position = overrides?.position ?? change.position;
  const scheduledAmount = change.amount || 0;

  // Centralized fallback logic - uses || to match original behavior
  const effectiveName = change.name || change.item_name;
  const effectiveDescription =
    overrides?.notes ||
    change.description ||
    change.item_description ||
    undefined;
  // NOTE: This fallback to new Date() is a known bug when pay_on_date is null.
  // The original scheduled date should be fetched from the schedule, but we don't have access to it here.
  // See docs/issues/history-date-mismatch.md for details.
  const effectiveDueOn = change.pay_on_date || new Date();
  // payOn is the user-adjusted date (only set if event was moved)
  const effectivePayOn = change.pay_on_date
    ? new Date(change.pay_on_date)
    : undefined;
  const effectiveAmount = overrides?.actualAmount ?? scheduledAmount;
  const effectivePaidDate = overrides?.actualDate
    ? new Date(overrides.actualDate)
    : change.paid_date
      ? new Date(change.paid_date)
      : undefined;

  return {
    id: itemId,
    schId: change.schedule_id, // Schedule ID from change record
    pos: position,
    dueOn: effectiveDueOn,
    ...(effectivePayOn && { payOn: effectivePayOn }),
    amt: effectiveAmount,
    ...(overrides?.actualAmount !== undefined && {
      actualAmount: overrides.actualAmount,
    }),
    schedule: { amt: scheduledAmount },
    item: {
      id: itemId,
      nm: effectiveName || undefined,
      des: effectiveDescription,
      act: change.account_id || undefined,
      cat: change.category_id || undefined,
      xfr: undefined, // Original behavior: transfers not tracked in single/batch resolve
    },
    change: {
      id: change.id,
      nm: change.name || undefined,
      des: effectiveDescription,
      amt: scheduledAmount || undefined,
      act: change.account_id || undefined,
      cat: change.category_id || undefined,
      xfr: undefined, // Original behavior: transfers not tracked in single/batch resolve
      pdOn: effectivePaidDate,
    },
  };
}

/**
 * Event data from bulk history creation query
 */
export interface BulkEventData {
  name: string | null;
  item_name: string;
  description: string | null;
  item_description: string | null;
  account_id: string | null;
  category_id: string | null;
  transfer_to_account_id: string | null;
  amt: number | null;
}

/**
 * Build itemEventData for bulk history record creation
 *
 * Used by AtomicOperations.bulkCreateHistoryRecords
 * Handles the case where change record may not exist (changeId is optional)
 */
export function buildFromBulkEventData(
  itemId: string,
  scheduleId: string,
  position: number,
  dueDate: string,
  budgetedAmount: number,
  totalSpent: number,
  eventData: BulkEventData,
  changeId: string | null,
  earliestTransactionDate: string | null,
): ItemEventData {
  // Centralized fallback logic - uses || to match original behavior
  const effectiveName = eventData.name || eventData.item_name;
  const effectiveDescription =
    eventData.description || eventData.item_description || undefined;

  // For bulk operations, dueDate is the scheduled date
  // payOn would come from change.pay_on_date if the event was moved, but bulk ops don't handle that yet
  return {
    id: itemId,
    schId: scheduleId, // Schedule ID for schedule-level positions
    pos: position,
    dueOn: new Date(dueDate),
    // payOn not set here - bulk ops resolve events at their scheduled date
    amt: budgetedAmount,
    actualAmount: totalSpent,
    schedule: { amt: budgetedAmount },
    item: {
      id: itemId,
      nm: effectiveName || undefined,
      des: effectiveDescription,
      act: eventData.account_id || undefined,
      cat: eventData.category_id || undefined,
      xfr: eventData.transfer_to_account_id || undefined,
    },
    change: changeId
      ? {
          id: changeId,
          nm: eventData.name || undefined,
          des: effectiveDescription,
          amt: eventData.amt || undefined,
          act: eventData.account_id || undefined,
          cat: eventData.category_id || undefined,
          xfr: eventData.transfer_to_account_id || undefined,
          pdOn: earliestTransactionDate
            ? new Date(earliestTransactionDate)
            : undefined,
        }
      : undefined,
  };
}
