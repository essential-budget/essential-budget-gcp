/**
 * SSEBatchSync - Multi-entity batch event handlers.
 *
 * Handles bulk updates and composite operations (resolve, delete-cascade, undo).
 * Pure functions. Each receives EntityStateStore as parameter.
 */

import type {
  Budget,
  Account,
  Category,
  Flow,
  FlowEventChange,
  HistoryItem,
} from '@my-eb-app/shared/types/budget-tracker';
import {
  normalizeFlowDates,
  normalizeChangeDates,
  normalizeHistoryDates,
} from '../dateNormalizers';
import type { EntityStateStore } from '../EntityStateStore';
import { acknowledgeEvent } from './SSESystemSync';

export function handleBulkUpdate(
  store: EntityStateStore,
  event: {
    budgetId?: string;
    timestamp?: string;
    operation: string;
    changes?: Array<{
      entityType: string;
      entityId: string;
      data?: unknown;
      itemId?: string;
    }>;
    metadata?: { eventId?: string };
  },
): void {
  if (event.budgetId && event.budgetId !== store.budgetId) {
    // Deliberate skip: wrong budget. ACK so the server does not replay the
    // event on every reconnect; a budget switch reloads everything anyway.
    acknowledgeEvent(event);
    return;
  }

  if (event.timestamp) {
    const eventTime = new Date(event.timestamp).getTime();

    if (eventTime < store.lastEventTimestamp) {
      console.warn(
        '[SSE] OUT OF ORDER EVENT DETECTED - Force refreshing budget',
        {
          eventTime: new Date(eventTime).toISOString(),
          lastEventTime: new Date(store.lastEventTimestamp).toISOString(),
          timeDiff: store.lastEventTimestamp - eventTime,
        },
      );

      store.refetchCurrentBudget();
      // Deliberate skip: recovery happens via the refetch above, so replaying
      // this event would never apply. ACK it.
      acknowledgeEvent(event);
      return;
    }

    store.lastEventTimestamp = Math.max(store.lastEventTimestamp, eventTime);
  }

  if (!event.changes || !Array.isArray(event.changes)) {
    console.warn('[SSE] Bulk event missing changes array');
    // Deliberate skip: malformed event; replaying it would never apply.
    acknowledgeEvent(event);
    return;
  }

  const budgetChanges = event.changes.filter((c) => c.entityType === 'budget');
  const accountChanges = event.changes.filter(
    (c) => c.entityType === 'account',
  );
  const categoryChanges = event.changes.filter(
    (c) => c.entityType === 'category',
  );
  const flowChanges = event.changes.filter((c) => c.entityType === 'flow');
  // 'flow-event' is the wire string for Flow Event Change records
  // (FLOW_EVENT_CHANGE_SSE_TYPE); it must match the backend in lockstep.
  const flowEventChanges = event.changes.filter(
    (c) => c.entityType === 'flow-event',
  );

  if (budgetChanges.length > 0) {
    const current = store.currentBudgets;
    if (current) {
      const updated = current.map((budget) => {
        const change = budgetChanges.find((c) => c.entityId === budget.id);
        if (!change?.data) return budget;
        const incoming = change.data as Budget;
        if (store.isStaleVersion(incoming.ver, budget.ver)) {
          console.debug(
            `[SSE] Skipping stale budget in bulk update: event v${incoming.ver} <= local v${budget.ver}`,
          );
          return budget;
        }
        return incoming;
      });
      store.setBudgets(updated);
    }
  }

  if (accountChanges.length > 0) {
    const current = store.currentAccounts;
    if (current) {
      const updated = current.map((account) => {
        const change = accountChanges.find((c) => c.entityId === account.id);
        if (!change?.data) return account;
        const incoming = change.data as Account;
        if (store.isStaleVersion(incoming.ver, account.ver)) {
          console.debug(
            `[SSE] Skipping stale account in bulk update: event v${incoming.ver} <= local v${account.ver}`,
          );
          return account;
        }
        return incoming;
      });
      store.setAccounts(updated);
    }
  }

  if (categoryChanges.length > 0) {
    const current = store.currentCategories;
    if (current) {
      const updated = current.map((category) => {
        const change = categoryChanges.find((c) => c.entityId === category.id);
        if (!change?.data) return category;
        const incoming = change.data as Category;
        if (store.isStaleVersion(incoming.ver, category.ver)) {
          console.debug(
            `[SSE] Skipping stale category in bulk update: event v${incoming.ver} <= local v${category.ver}`,
          );
          return category;
        }
        return incoming;
      });
      store.setCategories(updated);
    }
  }

  if (flowChanges.length > 0) {
    const current = store.currentFlows;
    if (current) {
      const updated = current.map((flow) => {
        const change = flowChanges.find((c) => c.entityId === flow.id);
        if (!change?.data) return flow;
        const incoming = normalizeFlowDates(change.data as Flow);
        if (store.isStaleVersion(incoming.ver, flow.ver)) {
          console.debug(
            `[SSE] Skipping stale flow in bulk update: event v${incoming.ver} <= local v${flow.ver}`,
          );
          return flow;
        }
        return incoming;
      });
      store.setFlows(updated);
    }
  }

  if (flowEventChanges.length > 0) {
    const current = store.rawChanges;
    if (current) {
      let updated = [...current];

      for (const change of flowEventChanges) {
        if (change.data) {
          const changeData = normalizeChangeDates(
            change.data as FlowEventChange,
          );

          const index = updated.findIndex(
            (c) => c.schId === changeData.schId && c.pos === changeData.pos,
          );

          if (index >= 0) {
            if (store.isStaleVersion(changeData.ver, updated[index].ver)) {
              console.debug(
                `[SSE] Skipping stale flow-event in bulk update: event v${changeData.ver} <= local v${updated[index].ver}`,
              );
            } else {
              updated[index] = changeData;
            }
          } else {
            updated.push(changeData);
          }
        } else {
          updated = updated.filter(
            (c) =>
              !(
                c.itemId === change.itemId && c.pos === Number(change.entityId)
              ),
          );
        }
      }

      store.setChanges(updated);
    }
  }

  acknowledgeEvent(event);
}

export function handleCompositeUpdate(
  store: EntityStateStore,
  event: {
    budgetId?: string;
    timestamp?: string;
    operation: string;
    correlationId?: string;
    affectedEntities?: {
      budgets?: string[];
      accounts?: string[];
      categories?: string[];
      flows?: string[];
      history?: string[];
      flowEvents?: string[];
      changeRecords?: string[];
    };
    data?: {
      flows?: Flow[];
      accounts?: Account[];
      history?: HistoryItem[];
      updatedChangeRecords?: FlowEventChange[];
    };
    metadata?: { eventId?: string };
  },
): void {
  if (event.budgetId && event.budgetId !== store.budgetId) {
    // Deliberate skip: wrong budget. ACK so the server does not replay the
    // event on every reconnect; a budget switch reloads everything anyway.
    acknowledgeEvent(event);
    return;
  }

  if (event.timestamp) {
    const eventTime = new Date(event.timestamp).getTime();

    if (eventTime < store.lastEventTimestamp) {
      console.warn(
        '[SSE] OUT OF ORDER EVENT DETECTED - Force refreshing budget',
        {
          eventTime: new Date(eventTime).toISOString(),
          lastEventTime: new Date(store.lastEventTimestamp).toISOString(),
          timeDiff: store.lastEventTimestamp - eventTime,
        },
      );

      store.refetchCurrentBudget();
      // Deliberate skip: recovery happens via the refetch above, so replaying
      // this event would never apply. ACK it.
      acknowledgeEvent(event);
      return;
    }

    store.lastEventTimestamp = Math.max(store.lastEventTimestamp, eventTime);
  }

  if (event.correlationId && store.hasPendingOptimistic(event.correlationId)) {
    store.confirmOptimistic(event.correlationId, null);
  }

  if (!event.affectedEntities) {
    // Deliberate skip: nothing to apply; replaying it would never apply.
    acknowledgeEvent(event);
    return;
  }

  const {
    budgets: budgetIds,
    accounts: accountIds,
    categories: categoryIds,
    flows: flowIds,
    history: historyIds,
    flowEvents: flowEventIds,
    changeRecords: changeRecordKeys,
  } = event.affectedEntities;

  // Handle deletions
  if (budgetIds && budgetIds.length > 0 && event.operation === 'deleted') {
    const budgets = store.currentBudgets;
    if (budgets) {
      const updatedBudgets = budgets.filter((b) => !budgetIds.includes(b.id));
      store.setBudgets(updatedBudgets);

      if (
        store.currentSelectedBudget &&
        budgetIds.includes(store.currentSelectedBudget.id)
      ) {
        store.setSelectedBudget(null);
      }
    }
  }

  if (accountIds && accountIds.length > 0 && event.operation === 'deleted') {
    const accounts = store.currentAccounts;
    if (accounts) {
      const updatedAccounts = accounts.filter(
        (a) => !accountIds.includes(a.id),
      );
      store.setAccounts(updatedAccounts);

      if (
        store.currentSelectedAccount &&
        accountIds.includes(store.currentSelectedAccount.id)
      ) {
        store.setSelectedAccount(null);
      }
    }
  }

  if (categoryIds && categoryIds.length > 0 && event.operation === 'deleted') {
    const categories = store.currentCategories;
    if (categories) {
      const updatedCategories = categories.filter(
        (c) => !categoryIds.includes(c.id),
      );
      store.setCategories(updatedCategories);

      if (
        store.currentSelectedCategory &&
        categoryIds.includes(store.currentSelectedCategory.id)
      ) {
        store.setSelectedCategory(null);
      }
    }
  }

  const isFlowRemoval = event.operation === 'deleted';

  if (flowIds && flowIds.length > 0 && isFlowRemoval) {
    const flows = store.currentFlows;
    if (flows) {
      const updatedFlows = flows.filter((f) => !flowIds.includes(f.id));
      store.setFlows(updatedFlows);

      if (
        store.currentSelectedFlow &&
        flowIds.includes(store.currentSelectedFlow.id)
      ) {
        store.setSelectedFlow(null);
      }
    }
  }

  if (
    flowEventIds &&
    flowEventIds.length > 0 &&
    event.operation === 'deleted'
  ) {
    const changes = store.rawChanges;
    if (changes) {
      const idsToRemove = new Set(flowEventIds);
      const updated = changes.filter((c) => !idsToRemove.has(c.id));
      store.setChanges(updated);
    }
  }

  // Handle data updates
  const hasDataUpdates =
    event.data &&
    ((event.data.flows && event.data.flows.length > 0) ||
      (event.data.accounts && event.data.accounts.length > 0) ||
      (event.data.history && event.data.history.length > 0));
  // Note: the wire operation is always created/updated/deleted - the backend's
  // createCompositeEvent coerces its internal labels (flowResolved/flowDeleted/
  // historyUndone) before publishing, so only these three can arrive.
  if (
    event.operation === 'updated' ||
    event.operation === 'created' ||
    (event.operation === 'deleted' && hasDataUpdates)
  ) {
    if (event.data) {
      if (event.data.flows && event.data.flows.length > 0) {
        const flows = store.currentFlows || [];
        const incomingFlows = (event.data.flows as Flow[]).map(
          normalizeFlowDates,
        );

        const flowMap = new Map(flows.map((f) => [f.id, f]));
        incomingFlows.forEach((flow) => {
          flowMap.set(flow.id, flow);
        });

        const updated = Array.from(flowMap.values()).sort(
          (a, b) => (a.sort || 0) - (b.sort || 0),
        );

        store.setFlows(updated);
      }

      if (event.data.accounts && event.data.accounts.length > 0) {
        const accounts = store.currentAccounts;
        if (accounts) {
          const incomingAccounts = event.data.accounts as Account[];
          const updated = accounts.map((a) => {
            const eventAccount = incomingAccounts.find((ea) => ea.id === a.id);
            if (!eventAccount) return a;
            // Same version gate as the bulk path: a late composite event (a
            // resolve's echo arriving after the response or a newer save)
            // must not regress the account to an older version.
            if (store.isStaleVersion(eventAccount.ver, a.ver)) {
              console.debug(
                `[SSE] Skipping stale account in composite update: event v${eventAccount.ver} <= local v${a.ver}`,
              );
              return a;
            }
            return eventAccount;
          });
          store.setAccounts(updated);
        }
      }

      if (historyIds && historyIds.length > 0) {
        const historyDataIds = new Set(
          (event.data.history || []).map((h) => h.id),
        );
        const removedIds = historyIds.filter((id) => !historyDataIds.has(id));
        if (removedIds.length > 0) {
          store.emitHistoryItemsRemoved(removedIds);
        }

        if (event.data.history && event.data.history.length > 0) {
          const incomingHistory = (event.data.history as HistoryItem[]).map(
            normalizeHistoryDates,
          );
          store.emitHistoryItemsAdded(incomingHistory);
        }
      }

      if (changeRecordKeys && changeRecordKeys.length > 0) {
        const changes = store.rawChanges;
        if (changes) {
          const keysToRemove = new Set(changeRecordKeys);
          const updated = changes.filter(
            (c) => !keysToRemove.has(`${c.itemId}|${c.pos}`),
          );
          store.setChanges(updated);
        }
      }

      if (
        event.data.updatedChangeRecords &&
        event.data.updatedChangeRecords.length > 0
      ) {
        const changes = store.rawChanges || [];
        const incomingChanges = (
          event.data.updatedChangeRecords as FlowEventChange[]
        ).map(normalizeChangeDates);

        const changeMap = new Map(
          changes.map((c) => [`${c.schId}|${c.pos}`, c]),
        );

        incomingChanges.forEach((change) => {
          changeMap.set(`${change.schId}|${change.pos}`, change);
        });

        const updated = Array.from(changeMap.values());
        store.setChanges(updated);
      }
    } else {
      const entityLoader = store.getEntityLoader();
      if (!entityLoader) {
        console.warn('[SSE] No entity loader set, cannot fetch');
        return;
      }

      // Fallback refetch counter (C-M3): this path only fires when a
      // composite event arrives WITHOUT an inline data payload; if it shows
      // up in logs at any frequency, the backend emitter is missing data.
      console.warn(
        '[SSE] Composite event without payload; falling back to refetch',
        { flowIds: flowIds?.length ?? 0, accountIds: accountIds?.length ?? 0 },
      );

      const reloadPromises: Promise<void>[] = [];

      if (flowIds && flowIds.length > 0) {
        reloadPromises.push(entityLoader.loadFlows());
      }

      if (accountIds && accountIds.length > 0) {
        reloadPromises.push(entityLoader.loadAccounts());
      }

      // Only refetch changes when the event actually touched change records
      // (C-M3): this previously ran unconditionally, making every
      // payload-less composite event cost a full changes fetch.
      if (changeRecordKeys && changeRecordKeys.length > 0) {
        reloadPromises.push(entityLoader.loadChanges());
      }

      if (reloadPromises.length > 0) {
        Promise.all(reloadPromises)
          .then(() => acknowledgeEvent(event))
          .catch((error) => {
            console.error(
              'Error reloading entities after composite update:',
              error,
            );
          });
        return;
      }
    }
  }

  acknowledgeEvent(event);
}
