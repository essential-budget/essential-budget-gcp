import { useApp } from '@/core/features/app/contexts/AppContext';
import { useAppToast } from '@/core/hooks/useAppToast';
import { take } from 'rxjs/operators';
import { buildApiUrl } from '@/config/api';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';

import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';
import {
  BulkResolveTransactionsSchema,
  type BulkResolveResponse,
} from '@my-eb-app/shared';
import { logOrphanMatch } from '@/features/ai/transaction-analysis/utils/orphanMatchDiagnostic';

/**
 * Map a backend bulk-resolve error code (see apps/backend/src/services/AtomicOperations.ts
 * mapBulkResolveError) to user-facing copy. Falls back to a generic message
 * for unknown codes.
 */
export function formatBulkResolveError(code: string | undefined): string {
  switch (code) {
    case 'already_resolved':
      return 'Some transactions were already resolved. Refreshing.';
    case 'reference_not_found':
      return "Some transactions referenced a flow that's no longer there.";
    case 'concurrent_update':
      return 'Another change happened first. Please retry.';
    case 'transaction_failed':
    default:
      return "We couldn't process those transactions.";
  }
}

export function useTransactionResolver() {
  const { budgetTrackerService } = useApp();
  const {
    presentSuccess,
    presentWarning,
    presentError,
    guardOffline,
    presentApiError,
  } = useAppToast();

  const resolveFlowEvents = async (
    resolutions: any[], // Matches with transaction fields
    flowEvents: FlowEvent[],
  ) => {
    // Get current budget ID
    const budgetId = budgetTrackerService.getCurrentBudgetId();
    if (!budgetId) {
      throw new Error('No budget selected');
    }

    // Prepare request data with full transaction objects
    // Note: budgetId goes in URL path, not request body (matches REST pattern)
    // Each resolution must resolve to a real scheduleId. We expect the caller
    // (MatchReviewModal) to have already filtered out matches whose event no
    // longer exists, so reaching here with a missing scheduleId is a caller
    // bug. Fail fast with a clear message instead of sending an empty UUID
    // and letting Zod reject it with the unhelpful "Invalid UUID" toast.
    const requestData = {
      matches: resolutions.map((resolution) => {
        // Find the matching flow event to get the effective due date and
        // schedule ID (`resolution.itemId` is the wire key for the flow id)
        const flowEvent = flowEvents.find(
          (e) =>
            e.item?.id === resolution.itemId && e.pos === resolution.eventPos,
        );
        // payOn is the effective date (dueOn if no change, or the overridden date if changed)
        // This matches what users see in the PlannerGrid's "Due" column
        const eventDueDate = flowEvent?.payOn
          ? new Date(flowEvent.payOn).toISOString()
          : resolution.transaction.date; // Fallback to transaction date if not found

        // scheduleId is required for identifying which schedule's res/del array to update
        // Prefer scheduleId from resolution (set by MatchReviewModal), fallback to flowEvent lookup
        const scheduleId = resolution.scheduleId || flowEvent?.schId;
        if (!scheduleId) {
          // Defense-in-depth: MatchReviewModal's enhancedMatches filter
          // should prevent us from ever reaching here, so if this fires we
          // want a high-fidelity diagnostic to figure out which path got
          // through. Same diagnostic shape as the modal-side filter so all
          // orphan-match traces aggregate under one prefix in production
          // logs.
          logOrphanMatch(
            {
              itemId: resolution.itemId,
              eventPos: resolution.eventPos,
              transaction: resolution.transaction,
            },
            flowEvents,
            { source: 'resolver-guard', batchesResolved: -1 },
          );
          presentError(
            "Couldn't resolve: this event is no longer available. Refresh and try again.",
            'resolve transactions',
          );
          throw new Error('Cannot resolve match: missing scheduleId');
        }

        return {
          itemId: resolution.itemId,
          scheduleId,
          eventPos: resolution.eventPos,
          eventDueDate, // Pass the effective due date (what user sees in grid) to backend
          transaction: resolution.transaction, // Full transaction object
          matchReason: resolution.matchReason,
          confidence: resolution.confidence,
          ...(resolution.recorded ? { recorded: resolution.recorded } : {}),
          ...(resolution.existingReceiptId
            ? { existingReceiptId: resolution.existingReceiptId }
            : {}),
        };
      }),
    };

    // FRONTEND VALIDATION - validate before sending
    // Validate the full schema including budgetId for completeness
    const validationResult = BulkResolveTransactionsSchema.safeParse({
      budgetId,
      ...requestData,
    });

    if (!validationResult.success) {
      console.error(
        '[useTransactionResolver] Validation failed:',
        validationResult.error,
      );
      presentError(
        `Validation error: ${validationResult.error.issues[0].message}`,
        'validate transactions',
      );
      throw new Error('Invalid transaction data');
    }

    // Check offline before API call
    if (guardOffline()) {
      throw new Error('Cannot resolve transactions while offline');
    }

    // Call NEW bulk resolution endpoint (budgetId in URL path)
    const response = await fetchWithAuth(
      buildApiUrl(`/api/budgets/${budgetId}/bulk-resolve-transactions`),
      {
        method: 'POST',
        body: JSON.stringify(requestData),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      console.error(
        '[useTransactionResolver] Backend returned error:',
        errorData,
      );
      throw new Error(errorData.error || 'Failed to resolve matches');
    }

    const result: BulkResolveResponse = await response.json();

    const totalResolved = result.resolvedCount || 0;
    const totalAdded = result.transactionsAddedCount || 0;
    const totalErrors = result.failedCount || 0;
    const errors = result.failures?.map((f) => f.error) || [];

    // Show result toast
    if (totalResolved > 0 && totalErrors === 0) {
      presentSuccess(
        `Successfully resolved ${totalResolved} transaction${totalResolved > 1 ? 's' : ''}${
          totalAdded > totalResolved
            ? `, added ${totalAdded - totalResolved} to tracking flows`
            : ''
        }`,
      );
    } else if (totalResolved > 0 && totalErrors > 0) {
      presentWarning(`Resolved ${totalResolved}, ${totalErrors} failed`);
    } else if (totalAdded > 0 && totalResolved === 0 && totalErrors === 0) {
      presentSuccess(
        `Added ${totalAdded} transaction${totalAdded > 1 ? 's' : ''} to tracking flows`,
      );
    } else if (totalErrors > 0) {
      presentError(formatBulkResolveError(errors[0]), 'process transactions');
    }

    // Full failure: nothing resolved, nothing added, only errors. Throw so the
    // caller (ReconciliationDialog → MatchReviewModal.handleConfirm) doesn't
    // fake-resolve the selected leaves and increment the "Resolved X of Y"
    // counter. This was the source of the 7 → 9 → 10 → 11 retry-creep illusion
    // captured on 2026-05-01 (issue #6) — every failed batch was being counted
    // as a successful resolve in the UI.
    if (totalErrors > 0 && totalResolved === 0 && totalAdded === 0) {
      throw new Error(formatBulkResolveError(errors[0]));
    }

    return {
      successCount: totalResolved,
      errorCount: totalErrors,
      errors,
      transactionsAdded: totalAdded,
    };
  };

  const updateFlowSchedule = async (
    flowId: string,
    updates: {
      scheduleAmount?: number;
      frequency?: string;
      nextDate?: string;
    },
  ) => {
    try {
      // Get the current flow
      const flows = await budgetTrackerService.flows$.pipe(take(1)).toPromise();
      const flow = flows?.find((f) => f.id === flowId);

      if (!flow) {
        throw new Error('Flow not found');
      }

      // Update the schedule
      const updatedSchedules = [...flow.sch];
      if (updatedSchedules[0]) {
        if (updates.scheduleAmount !== undefined) {
          updatedSchedules[0].amt = updates.scheduleAmount;
        }

        // Handle frequency change
        if (updates.frequency) {
          switch (updates.frequency) {
            case 'weekly':
              updatedSchedules[0].weekly = true;
              updatedSchedules[0].evy = 1;
              break;
            case 'bi-weekly':
              updatedSchedules[0].weekly = true;
              updatedSchedules[0].evy = 2;
              break;
            case 'monthly':
              updatedSchedules[0].weekly = false;
              updatedSchedules[0].evy = 1;
              break;
            // Add more frequency types as needed
          }
        }

        // Handle date change
        if (updates.nextDate) {
          // This would need to update the schedule's start date or next occurrence
          // Implementation depends on your schedule structure
        }
      }

      // Save the updated flow
      await budgetTrackerService.saveFlow({
        ...flow,
        sch: updatedSchedules,
      });

      presentSuccess('Schedule updated successfully');
    } catch (error) {
      console.error('Error updating flow schedule:', error);
      presentApiError(error, 'update schedule');
    }
  };

  return {
    resolveFlowEvents,
    updateFlowSchedule,
  };
}
