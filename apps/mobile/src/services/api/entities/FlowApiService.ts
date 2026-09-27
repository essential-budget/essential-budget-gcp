/**
 * FlowApiService - Handles all budget-parent (Flow) API operations
 *
 * Historically ItemApiService; renamed in the Item -> Flow migration.
 * Routes and payload keys speak Flow (/flows/ routes,
 * the flowEvent payload key) since slice 5.1; the 'flow' optimistic entity
 * type + `budget:{budgetId}:flow:{id}` entity keys match the SSE wire
 * contract renamed in slice 5.2.
 *
 * Responsibilities:
 * - Flow CRUD operations
 * - Flow event resolution and deletion (atomic operations)
 * - Optimistic updates with rollback
 */

import { ApiClient } from '../ApiClient';
import { EntityStateStore } from '../EntityStateStore';
import { MutationPipeline } from '@eb-app/sse-client';
import { z } from 'zod';
import {
  FlowSchema,
  UpdateFlowSchema,
  ScheduleBaseSchema,
} from '@my-eb-app/shared/schemas';
import type {
  Account,
  Flow,
  FlowEvent,
} from '@my-eb-app/shared/types/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

/**
 * Build the slim resolve/delete wire payload (C-M4).
 *
 * The backend's ResolveEventSchema validates (and Zod strips down to)
 * exactly these fields; the client previously uploaded the entire
 * denormalized FlowEvent: the item with ALL its schedules plus the change
 * with its transactions, multi-KB per resolve on the most frequent user
 * action, on the slow (upstream) direction of mobile connections. Server
 * behavior is identical because everything else was discarded at
 * validation; this just stops shipping it.
 */
export function toResolveEventPayload(flowEvent: FlowEvent) {
  return {
    schId: flowEvent.schId,
    pos: flowEvent.pos,
    dueOn: flowEvent.dueOn,
    payOn: flowEvent.payOn,
    amt: flowEvent.amt,
    schedule: flowEvent.schedule ? { amt: flowEvent.schedule.amt } : undefined,
    item: {
      id: flowEvent.item.id,
      nm: flowEvent.item.nm,
      des: flowEvent.item.des,
      act: flowEvent.item.act,
      cat: flowEvent.item.cat,
      xfr: flowEvent.item.xfr,
      prg: flowEvent.item.prg,
      rng: flowEvent.item.rng,
    },
    change: flowEvent.change
      ? {
          id: flowEvent.change.id,
          nm: flowEvent.change.nm,
          des: flowEvent.change.des,
          amt: flowEvent.change.amt,
          act: flowEvent.change.act,
          cat: flowEvent.change.cat,
          xfr: flowEvent.change.xfr,
          pdOn: flowEvent.change.pdOn,
        }
      : undefined,
  };
}

/**
 * POST .../resolve-event response. `accounts` is the event's account (and a
 * transfer's destination) re-read after the resolve committed, carrying the
 * version the resolve produced.
 */
interface ResolveEventResponse {
  success: boolean;
  historyId: string;
  accounts?: Account[];
}

export class FlowApiService {
  private static instance: FlowApiService;

  private apiClient = ApiClient.getInstance();
  private stateManager = EntityStateStore.getInstance();
  private mutationPipeline = new MutationPipeline();

  private constructor() {}

  static getInstance(): FlowApiService {
    if (!FlowApiService.instance) {
      FlowApiService.instance = new FlowApiService();
    }
    return FlowApiService.instance;
  }

  /**
   * Helper to update a schedule's position array (res or del) for optimistic updates.
   * Positions are stored per-schedule, not per-item.
   */
  private updateSchedulePositions(
    flows: Flow[],
    itemId: string,
    scheduleId: string,
    position: number,
    positionType: 'res' | 'del',
  ): Flow[] {
    return flows.map((i) => {
      if (i.id !== itemId) return i;
      const updatedSchedules = i.sch?.map((s) => {
        if (s.id !== scheduleId) return s;
        const positions = s[positionType] || [];
        if (positions.includes(position)) return s;
        return { ...s, [positionType]: [...positions, position] };
      });
      return { ...i, sch: updatedSchedules };
    });
  }

  async loadFlows(): Promise<void> {
    const budgetId = this.stateManager.budgetId;
    if (!budgetId) {
      this.stateManager.setFlows([]);
      return;
    }

    try {
      const response = await this.apiClient.request<{ flows: Flow[] }>(
        'GET',
        `/api/budgets/${budgetId}/flows`,
      );

      if (this.stateManager.budgetId !== budgetId) {
        return;
      }

      // Refetch sink: reconcile against pending optimistic deletes/resolves so a
      // stale snapshot cannot resurrect a just-removed event.
      this.stateManager.hydrateServerFlows(response.flows);
    } catch (error) {
      if (this.stateManager.budgetId === budgetId) {
        console.error('Failed to load flows:', error);
        this.stateManager.setFlows([]);
      }
    }
  }

  async createFlow(item: Flow, opts?: ApiCallOptions): Promise<Flow> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    // Validate before making API call
    const createFlowValidationSchema = FlowSchema.omit({ sch: true })
      .extend({ sch: z.array(ScheduleBaseSchema) })
      .partial({ id: true, bgt: true, upd: true });

    const validationResult = createFlowValidationSchema.safeParse(item);
    if (!validationResult.success) {
      console.error('[createFlow] Validation failed:', validationResult.error);
      throw new Error('Invalid flow data');
    }

    // Apply optimistic update if enabled
    let tempId: string | undefined;
    if (opts?.optimistic && opts?.correlationId) {
      tempId = `temp-${opts.correlationId}`;
      const optimisticFlow: Flow = {
        ...item,
        id: tempId,
        bgt: this.stateManager.budgetId,
        upd: new Date().toISOString(),
      };

      // Add to state immediately
      const currentFlows = this.stateManager.currentFlows ?? [];
      this.stateManager.setFlows([...currentFlows, optimisticFlow]);

      // Register for SSE confirmation
      // Rollback is handled by useApiRequest on error
      this.stateManager.trackOptimistic(opts.correlationId, {
        entityType: 'flow',
        operation: 'create',
        tempId,
        rollback: () => {
          const flows = this.stateManager.currentFlows ?? [];
          this.stateManager.setFlows(flows.filter((i) => i.id !== tempId));
        },
      });
    }

    const created = await this.apiClient.request<Flow>(
      'POST',
      `/api/budgets/${this.stateManager.budgetId}/flows`,
      item,
      { correlationId: opts?.correlationId },
    );

    // HTTP-response fallback: if the SSE confirmation has not arrived yet,
    // swap the temp entity for the real one using the HTTP response. SSE-first
    // remains the fast path; confirmOptimistic deletes the pending entry on
    // first confirm, so whichever path runs second is a no-op.
    if (
      opts?.optimistic &&
      opts?.correlationId &&
      this.stateManager.hasPendingOptimistic(opts.correlationId)
    ) {
      this.stateManager.confirmOptimistic(opts.correlationId, created);
    }

    // If not using optimistic updates, add to state after API success
    if (!opts?.optimistic) {
      const current = this.stateManager.currentFlows ?? [];
      if (!current.find((i) => i.id === created.id)) {
        this.stateManager.setFlows([...current, created]);
      }
    }

    return created;
  }

  async updateFlow(
    id: string,
    updates: Partial<Flow>,
    opts?: ApiCallOptions,
  ): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentFlows = this.stateManager.currentFlows ?? [];
    const currentFlow = currentFlows.find((i) => i.id === id);
    const currentSelectedFlow = this.stateManager.currentSelectedFlow;

    if (!currentFlow) {
      console.error('[updateFlow] Flow not found:', id);
      throw new Error('Flow not found');
    }

    await this.mutationPipeline.executeMutation(
      'flow',
      `budget:${this.stateManager.budgetId}:flow:${id}`,
      {
        operation: `update-flow:${id}`,

        validate: () => {
          const result = UpdateFlowSchema.safeParse(updates);
          if (!result.success) {
            console.error(
              '[OPTIMISTIC:update-flow] Validation failed:',
              result.error,
            );
            // Throw with the first issue's path+message so the toast surfaces
            // an actionable hint instead of a bare "Validation failed".
            const issue = result.error.issues[0];
            const path = issue?.path?.length ? issue.path.join('.') : 'flow';
            const message = issue?.message ?? 'validation failed';
            throw new Error(`Invalid ${path}: ${message}`);
          }
          return true;
        },

        optimisticUpdate: () => {
          const optimisticFlow = { ...currentFlow, ...updates };
          const updatedFlows = currentFlows.map((i) =>
            i.id === id ? optimisticFlow : i,
          );
          this.stateManager.setFlows(updatedFlows);

          if (currentSelectedFlow?.id === id) {
            this.stateManager.setSelectedFlow(optimisticFlow);
          }

          return optimisticFlow;
        },

        apiCall: async () => {
          // Use the response to get real schedule IDs for new schedules
          const updatedFlow = await this.apiClient.request<Flow>(
            'PUT',
            `/api/budgets/${this.stateManager.budgetId}/flows/${id}`,
            updates,
            { correlationId: opts?.correlationId },
          );

          // Update state with the server response to ensure we have real schedule IDs
          // This is critical for new schedules that don't have IDs until saved
          const currentFlows = this.stateManager.currentFlows ?? [];
          const finalFlows = currentFlows.map((i) =>
            i.id === id ? updatedFlow : i,
          );
          this.stateManager.setFlows(finalFlows);

          if (this.stateManager.currentSelectedFlow?.id === id) {
            this.stateManager.setSelectedFlow(updatedFlow);
          }
        },

        rollback: () => {
          this.stateManager.setFlows(currentFlows);

          if (currentSelectedFlow?.id === id) {
            this.stateManager.setSelectedFlow(currentSelectedFlow);
          }
        },
      },
    );
  }

  async deleteFlow(id: string, opts?: ApiCallOptions): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');
    // Defense-in-depth against an upstream caller passing an unsaved flow
    // (e.g. a Flow built from an AI suggestion with id:''). Without this guard
    // the URL becomes /api/budgets/<id>/flows/ and the backend returns 404.
    if (!id) throw new Error('deleteFlow requires a flow id');

    const currentFlows = this.stateManager.currentFlows ?? [];
    const currentSelectedFlow = this.stateManager.currentSelectedFlow;

    await this.mutationPipeline.executeMutation(
      'flow',
      `budget:${this.stateManager.budgetId}:flow:${id}`,
      {
        operation: `delete-flow:${id}`,

        optimisticUpdate: () => {
          const updatedFlows = currentFlows.filter((i) => i.id !== id);
          this.stateManager.setFlows(updatedFlows);

          if (currentSelectedFlow?.id === id) {
            this.stateManager.setSelectedFlow(null);
          }

          return undefined;
        },

        apiCall: async () => {
          await this.apiClient.request(
            'DELETE',
            `/api/budgets/${this.stateManager.budgetId}/flows/${id}`,
            undefined,
            { correlationId: opts?.correlationId },
          );
        },

        rollback: () => {
          this.stateManager.setFlows(currentFlows);

          if (currentSelectedFlow?.id === id) {
            this.stateManager.setSelectedFlow(currentSelectedFlow);
          }
        },
      },
    );
  }

  /**
   * Atomically resolve an item event in a single ACID transaction.
   */
  async resolveFlowEventAtomic(
    flowEvent: FlowEvent,
    status: 'R' | 'D' = 'R',
    actualAmount?: number,
    opts?: ApiCallOptions,
  ): Promise<{ success: boolean; historyId: string }> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentFlows = this.stateManager.currentFlows ?? [];
    const currentAccounts = this.stateManager.currentAccounts ?? [];
    const currentSelectedFlow = this.stateManager.currentSelectedFlow;
    const currentSelectedAccount = this.stateManager.currentSelectedAccount;
    // The account rows this resolve wrote optimistically, so a rollback can
    // put back exactly those (and only while they still hold these values).
    let optimisticAccounts: Account[] = [];

    const accountId = flowEvent.change?.act || flowEvent.item.act;
    const categoryType = flowEvent.change?.cat
      ? this.stateManager.currentCategories?.find(
          (c) => c.id === flowEvent.change?.cat,
        )?.typ
      : this.stateManager.currentCategories?.find(
          (c) => c.id === flowEvent.item.cat,
        )?.typ;

    const result = await this.mutationPipeline.executeMutation(
      'flow',
      `budget:${this.stateManager.budgetId}:flow:${flowEvent.item.id}`,
      {
        operation: `resolve-flow-event-atomic:${flowEvent.item.id}:${flowEvent.pos}:${status}`,

        optimisticUpdate: () => {
          const updatedFlows = this.updateSchedulePositions(
            currentFlows,
            flowEvent.item.id,
            flowEvent.schId,
            flowEvent.pos,
            'res',
          );
          this.stateManager.setFlows(updatedFlows);
          // Protect this optimistic resolve from a stale refetch (same race as
          // delete: an in-flight bootstrap snapshot would otherwise un-resolve).
          this.stateManager.registerOptimisticPositionOp(
            flowEvent.item.id,
            flowEvent.schId,
            flowEvent.pos,
            'res',
          );

          if (currentSelectedFlow?.id === flowEvent.item.id) {
            this.stateManager.setSelectedFlow(
              updatedFlows.find((i) => i.id === flowEvent.item.id) || null,
            );
          }

          if (accountId && status === 'R') {
            // Mirror backend createHistoryEntry: balance impact at resolve only
            // when the event has no transactions. With transactions, the impact
            // was already applied at insert time via applyTransactionBalanceImpact —
            // applying it again here would double-count, then SSE confirmation
            // would revert it (visible flicker).
            const hasTxs =
              !!flowEvent.change?.txs && flowEvent.change.txs.length > 0;

            if (!hasTxs) {
              const balanceAmount = Math.abs(
                flowEvent.change?.amt ?? flowEvent.amt ?? 0,
              );
              const destAccountId =
                categoryType === 'T'
                  ? (flowEvent.change?.xfr ?? flowEvent.item.xfr)
                  : undefined;

              const updatedAccounts = currentAccounts.map((a) => {
                if (destAccountId) {
                  if (a.id === accountId)
                    return { ...a, bal: a.bal - balanceAmount };
                  if (a.id === destAccountId)
                    return { ...a, bal: a.bal + balanceAmount };
                  return a;
                }
                if (a.id === accountId) {
                  const balanceChange =
                    categoryType === 'I' ? balanceAmount : -balanceAmount;
                  return { ...a, bal: a.bal + balanceChange };
                }
                return a;
              });
              this.stateManager.setAccounts(updatedAccounts);
              optimisticAccounts = updatedAccounts.filter(
                (a, i) => a !== currentAccounts[i],
              );

              if (currentSelectedAccount) {
                const updatedSelected = updatedAccounts.find(
                  (a) => a.id === currentSelectedAccount.id,
                );
                if (updatedSelected) {
                  this.stateManager.setSelectedAccount(updatedSelected);
                }
              }
            }
          }

          return undefined;
        },

        apiCall: async () => {
          const slimEvent = toResolveEventPayload(flowEvent);
          const payload =
            actualAmount !== undefined
              ? { flowEvent: { ...slimEvent, actualAmount }, status } // wire key
              : { flowEvent: slimEvent, status }; // wire key
          return this.apiClient.request<ResolveEventResponse>(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/flows/${flowEvent.item.id}/resolve-event`,
            payload,
            { correlationId: opts?.correlationId },
          );
        },

        rollback: () => {
          this.stateManager.clearOptimisticPositionOp(
            flowEvent.item.id,
            flowEvent.schId,
            flowEvent.pos,
          );
          this.stateManager.setFlows(currentFlows);
          if (currentSelectedFlow?.id === flowEvent.item.id) {
            this.stateManager.setSelectedFlow(currentSelectedFlow);
          }
          // Version-gated: never reverts an account a newer SSE event or
          // response already replaced, nor any account this resolve did not
          // touch (the old whole-array restore did both).
          this.stateManager.rollbackOptimisticAccounts(
            optimisticAccounts,
            currentAccounts,
          );
        },
      },
    );

    // Resolving bumps the account's version server-side. Adopting the
    // re-read accounts from the response (only when newer) means an account
    // edit right after a resolve sends the current version even if the SSE
    // event carrying it is late (R005).
    if (result?.accounts?.length) {
      this.stateManager.upsertAccountsIfNewer(result.accounts);
    }
    return result;
  }

  /**
   * Atomically delete an item event in a single ACID transaction.
   */
  async deleteFlowEventAtomic(
    flowEvent: FlowEvent,
    opts?: ApiCallOptions,
  ): Promise<{ success: boolean; historyId: string }> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentFlows = this.stateManager.currentFlows ?? [];
    const currentSelectedFlow = this.stateManager.currentSelectedFlow;

    return await this.mutationPipeline.executeMutation(
      'flow',
      `budget:${this.stateManager.budgetId}:flow:${flowEvent.item.id}`,
      {
        operation: `delete-flow-event-atomic:${flowEvent.item.id}:${flowEvent.pos}`,

        optimisticUpdate: () => {
          const updated = this.updateSchedulePositions(
            currentFlows,
            flowEvent.item.id,
            flowEvent.schId,
            flowEvent.pos,
            'del',
          );
          this.stateManager.setFlows(updated);
          // Protect this optimistic delete from being resurrected by an
          // in-flight/stale refetch (bootstrap or SSE-reconnect refresh).
          this.stateManager.registerOptimisticPositionOp(
            flowEvent.item.id,
            flowEvent.schId,
            flowEvent.pos,
            'del',
          );
          if (currentSelectedFlow?.id === flowEvent.item.id) {
            this.stateManager.setSelectedFlow(
              updated.find((i) => i.id === flowEvent.item.id) || null,
            );
          }
          return undefined;
        },

        apiCall: async () => {
          const result = await this.apiClient.request<{
            success: boolean;
            historyId: string;
          }>(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/flows/${flowEvent.item.id}/delete-event`,
            { flowEvent: toResolveEventPayload(flowEvent) }, // wire key
            { correlationId: opts?.correlationId },
          );
          return result;
        },

        rollback: () => {
          this.stateManager.clearOptimisticPositionOp(
            flowEvent.item.id,
            flowEvent.schId,
            flowEvent.pos,
          );
          this.stateManager.setFlows(currentFlows);

          if (currentSelectedFlow?.id === flowEvent.item.id) {
            this.stateManager.setSelectedFlow(currentSelectedFlow);
          }
        },
      },
    );
  }

  selectFlow(item: Flow | null): void {
    this.stateManager.setSelectedFlow(item);
  }
}
