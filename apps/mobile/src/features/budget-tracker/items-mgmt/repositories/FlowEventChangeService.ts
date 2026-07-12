/**
 * FlowEventChangeService interface defines operations for managing changes to
 * individual flow events (historically named ItemChangeService; renamed in the
 * Item -> Flow terminology migration, slice 1.3).
 *
 * Changes represent modifications to specific occurrences of flows and support:
 * - Amount overrides
 * - Date adjustments
 * - Status changes (paid, resolved)
 * - Description modifications
 * - Account/category reassignments
 *
 * Key Features:
 * - Per-occurrence modifications
 * - Status tracking (paid/resolved)
 * - Payment date adjustments
 * - Amount overrides
 * - Reference changes
 *
 * @remarks
 * Path: users/{userId}/budgets/{budgetId}/changes/{changeId}
 * Changes are tied to specific positions in a flow's schedule.
 * Multiple changes can exist for different positions of the same flow.
 *
 * coverage-ignore-file: type-only module (interface declarations, no runtime
 * code).
 */

import { Repository } from '@/core/repositories/Repository';
import {
  GridFlowEvent,
  FlowEventChange,
} from '@my-eb-app/shared/types/budget-tracker';
import { Observable } from 'rxjs';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

export interface FlowEventChangeService extends Repository<FlowEventChange> {
  /**
   * Stream of all changes for the current budget
   * Will be null until changes are loaded from the backend
   */
  changes$: Observable<FlowEventChange[] | null>;

  setBudgetId(userId: string, budgetId: string | null): Promise<void>;

  generateChangeId(): string;

  /**
   * Gets changes for a specific budget
   */
  getFlowEventChanges(): Promise<FlowEventChange[]>;

  /**
   * Gets current changes synchronously (no Promise overhead)
   */
  getCurrentChanges(): FlowEventChange[];

  /**
   * Gets changes for a specific flow
   * @param flowId Flow ID
   */
  getByFlowId(flowId: string): Promise<FlowEventChange[]>;

  /**
   * Gets a change for a specific flow position
   * @param flowId Flow ID
   * @param position Position in the flow's schedule
   */
  getByPosition(
    flowId: string,
    position: number,
  ): Promise<FlowEventChange | null>;

  /**
   * Loads changes for a specific budget into the observable stream
   */
  loadChanges(): Promise<void>;

  /**
   * Creates or updates a change
   * @param change Change to save
   * @param opts API call options (correlation ID for SSE tracking)
   */
  saveChange(change: FlowEventChange, opts?: ApiCallOptions): Promise<void>;

  /**
   * Deletes all changes for a specific flow
   * @param flowId Flow ID
   * @param opts API call options (correlation ID for SSE tracking)
   */
  deleteChangesForFlow(flowId: string, opts?: ApiCallOptions): Promise<void>;

  /**
   * Deletes a specific change
   * @param flowId Flow ID
   * @param position Position in the flow's schedule
   * @param opts API call options (correlation ID for SSE tracking)
   */
  deleteChangeForPosition(
    flowId: string,
    position: number,
    opts?: ApiCallOptions,
  ): Promise<void>;

  /**
   * Gets the number of changes for a flow
   * @param flowId Flow ID
   */
  getChangeCount(flowId: string): number;

  /**
   * Gets all changes for a specific schedule
   * @param scheduleId Schedule ID
   */
  getChangesForSchedule(scheduleId: string): FlowEventChange[];

  /**
   * Deletes all changes for a specific schedule
   * @param scheduleId Schedule ID
   * @param opts API call options (correlation ID for SSE tracking)
   */
  deleteChangesForSchedule(
    scheduleId: string,
    opts?: ApiCallOptions,
  ): Promise<void>;

  /**
   * Reorders a flow event by creating or updating FlowEventChanges
   * to reflect the new position and date context.
   *
   * @param eventId The ID of the dragged event (format: 'flowId-position')
   * @param toIndex The target index position in the events array
   * @param currentEvents The current array of events to work with
   * @returns Promise that resolves when all changes are saved
   */
  reorderFlowEvent(
    eventId: string,
    toIndex: number,
    currentEvents: GridFlowEvent[],
  ): Promise<void>;

  /**
   * Bulk upsert changes with immediate optimistic update.
   * Used for drag-and-drop operations that need instant visual feedback.
   * @param changes Array of changes to upsert
   * @param opts API call options (correlation ID for SSE tracking)
   */
  bulkUpsertChanges(
    changes: FlowEventChange[],
    opts?: ApiCallOptions,
  ): Promise<void>;

  /**
   * Releases resources
   */
  dispose(): void;
}
