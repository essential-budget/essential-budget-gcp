/**
 * SSEEntitySync - Individual entity CRUD event handlers.
 *
 * Pure functions. Each receives EntityStateStore as parameter.
 * Pattern: shouldProcessEvent → optimistic dedup → switch(operation) → acknowledgeEvent.
 */

import type {
  Budget,
  Account,
  Category,
  Flow,
  FlowEventChange,
} from '@my-eb-app/shared/types/budget-tracker';
import type {
  BudgetChangeEvent,
  AccountChangeEvent,
  CategoryChangeEvent,
  FlowChangeEvent,
  FlowEventChangeEvent,
} from '../../DataSyncSSEService';
import { normalizeFlowDates, normalizeChangeDates } from '../dateNormalizers';
import type { EntityStateStore } from '../EntityStateStore';
import { acknowledgeEvent } from './SSESystemSync';

/**
 * Budget ID guard + out-of-order timestamp detection.
 * Returns false if event should be skipped.
 *
 * Deliberate skips still ACK the event: un-ACKed events replay on every
 * reconnect until the server-side TTL, and replaying them would hit the
 * exact same skip. Recovery for skipped data is refetch (out-of-order
 * triggers one; budget switches reload everything).
 */
export function shouldProcessEvent(
  store: EntityStateStore,
  event: {
    budgetId?: string;
    timestamp?: string;
    metadata?: { eventId?: string };
  },
  _eventType: string,
): boolean {
  if (event.budgetId !== store.budgetId) {
    acknowledgeEvent(event);
    return false;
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
      acknowledgeEvent(event);
      return false;
    }

    store.lastEventTimestamp = Math.max(store.lastEventTimestamp, eventTime);
  }

  return true;
}

export function handleBudgetUpdate(
  store: EntityStateStore,
  event: BudgetChangeEvent,
): void {
  const budgets = store.currentBudgets;
  if (!budgets) {
    // Deliberate skip: budgets not loaded yet; the initial load fetches
    // current data, so replaying this event would never apply. ACK it.
    acknowledgeEvent(event);
    return;
  }

  const data = event.data as Budget | null;

  const correlationId = (event as { correlationId?: string }).correlationId;
  if (correlationId && store.hasPendingOptimistic(correlationId)) {
    store.confirmOptimistic(correlationId, data);
    if (event.operation === 'updated' && data) {
      const existingBudget = budgets.find((b) => b.id === data.id);
      if (existingBudget) {
        const updatedBudgets = budgets.map((b) =>
          b.id === data.id ? { ...b, ...data } : b,
        );
        store.setBudgets(updatedBudgets);
        if (store.currentSelectedBudget?.id === data.id) {
          store.setSelectedBudget({
            ...store.currentSelectedBudget,
            ...data,
          });
        }
      }
    }
    acknowledgeEvent(event);
    return;
  }

  switch (event.operation) {
    case 'created':
      if (data && !budgets.find((b) => b.id === data.id)) {
        store.setBudgets([...budgets, data]);
      }
      break;

    case 'updated':
      if (data) {
        const existingBudget = budgets.find((b) => b.id === data.id);

        if (existingBudget) {
          if (store.isStaleVersion(data.ver, existingBudget.ver)) {
            console.debug(
              `[SSE] Skipping stale budget update: event v${data.ver} <= local v${existingBudget.ver}`,
            );
            acknowledgeEvent(event);
            return;
          }

          const updatedBudgets = budgets.map((b) =>
            b.id === data.id ? { ...b, ...data } : b,
          );
          store.setBudgets(updatedBudgets);

          if (store.currentSelectedBudget?.id === data.id) {
            store.setSelectedBudget({
              ...store.currentSelectedBudget,
              ...data,
            });
          }
        } else {
          store.setBudgets([...budgets, data]);
        }
      }
      break;

    case 'deleted':
      store.setBudgets(budgets.filter((b) => b.id !== event.entityId));
      if (store.currentSelectedBudget?.id === event.entityId) {
        store.setSelectedBudget(null);
        store.emitBudgetAccessRevoked(event.entityId);
      }
      break;
  }

  acknowledgeEvent(event);
}

export function handleAccountUpdate(
  store: EntityStateStore,
  event: AccountChangeEvent,
): void {
  if (!shouldProcessEvent(store, event, 'account')) {
    return;
  }

  const accounts = store.currentAccounts;
  if (!accounts) {
    // Deliberate skip: accounts not loaded yet; the initial load fetches
    // current data, so replaying this event would never apply. ACK it.
    acknowledgeEvent(event);
    return;
  }

  const data = event.data as Account | null;

  const correlationId = (event as { correlationId?: string }).correlationId;
  if (correlationId && store.hasPendingOptimistic(correlationId)) {
    store.confirmOptimistic(correlationId, data);
    if (event.operation === 'updated' && data) {
      store.setAccounts(accounts.map((a) => (a.id === data.id ? data : a)));
      if (store.currentSelectedAccount?.id === data.id) {
        store.setSelectedAccount(data);
      }
    }
    acknowledgeEvent(event);
    return;
  }

  switch (event.operation) {
    case 'created':
      if (data && !accounts.find((a) => a.id === data.id)) {
        store.setAccounts([...accounts, data]);
      }
      break;

    case 'updated':
      if (data) {
        const localAccount = accounts.find((a) => a.id === data.id);
        if (localAccount && store.isStaleVersion(data.ver, localAccount.ver)) {
          console.debug(
            `[SSE] Skipping stale account update: event v${data.ver} <= local v${localAccount.ver}`,
          );
          acknowledgeEvent(event);
          return;
        }

        store.setAccounts(accounts.map((a) => (a.id === data.id ? data : a)));
        if (store.currentSelectedAccount?.id === data.id) {
          store.setSelectedAccount(data);
        }
      }
      break;

    case 'deleted':
      store.setAccounts(accounts.filter((a) => a.id !== event.entityId));
      if (store.currentSelectedAccount?.id === event.entityId) {
        store.setSelectedAccount(null);
      }
      break;
  }

  acknowledgeEvent(event);
}

export function handleCategoryUpdate(
  store: EntityStateStore,
  event: CategoryChangeEvent,
): void {
  if (!shouldProcessEvent(store, event, 'category')) {
    return;
  }

  const categories = store.currentCategories;
  if (!categories) {
    // Deliberate skip: categories not loaded yet; the initial load fetches
    // current data, so replaying this event would never apply. ACK it.
    acknowledgeEvent(event);
    return;
  }

  const data = event.data as Category | null;

  const correlationId = (event as { correlationId?: string }).correlationId;
  if (correlationId && store.hasPendingOptimistic(correlationId)) {
    store.confirmOptimistic(correlationId, data);
    if (event.operation === 'updated' && data) {
      const updated = categories.map((c) =>
        c.id === data.id
          ? { ...data, children: [] as Category[] }
          : { ...c, children: [] as Category[] },
      );
      store.rebuildCategoryHierarchy(updated);
      store.setCategories(updated);
      if (store.currentSelectedCategory?.id === data.id) {
        store.setSelectedCategory(data);
      }
    }
    acknowledgeEvent(event);
    return;
  }

  switch (event.operation) {
    case 'created':
      if (data) {
        const hasTempId = categories.some((c) => c.id.startsWith('temp-'));
        const alreadyExists = categories.find((c) => c.id === data.id);

        if (hasTempId && !alreadyExists) {
          const tempCategory = categories.find((c) => c.id.startsWith('temp-'));
          const updated = categories.map((c) =>
            c.id === tempCategory?.id
              ? { ...data, children: [] as Category[] }
              : { ...c, children: [] as Category[] },
          );

          store.rebuildCategoryHierarchy(updated);
          store.setCategories(updated);
        } else if (!alreadyExists) {
          const updated = [
            ...categories,
            { ...data, children: [] as Category[] },
          ].map((c) => ({ ...c, children: [] as Category[] }));

          store.rebuildCategoryHierarchy(updated);
          store.setCategories(updated);
        }
      }
      break;

    case 'updated':
      if (data) {
        const localCategory = categories.find((c) => c.id === data.id);
        if (
          localCategory &&
          store.isStaleVersion(data.ver, localCategory.ver)
        ) {
          console.debug(
            `[SSE] Skipping stale category update: event v${data.ver} <= local v${localCategory.ver}`,
          );
          acknowledgeEvent(event);
          return;
        }

        const updated = categories.map((c) =>
          c.id === data.id
            ? { ...data, children: [] as Category[] }
            : { ...c, children: [] as Category[] },
        );

        store.rebuildCategoryHierarchy(updated);
        store.setCategories(updated);

        if (store.currentSelectedCategory?.id === data.id) {
          store.setSelectedCategory(data);
        }
      }
      break;

    case 'deleted': {
      const updated = categories
        .filter((c) => c.id !== event.entityId)
        .map((c) => ({ ...c, children: [] as Category[] }));

      store.rebuildCategoryHierarchy(updated);
      store.setCategories(updated);

      if (store.currentSelectedCategory?.id === event.entityId) {
        store.setSelectedCategory(null);
      }
      break;
    }
  }

  acknowledgeEvent(event);
}

export function handleFlowUpdate(
  store: EntityStateStore,
  event: FlowChangeEvent,
): void {
  if (!shouldProcessEvent(store, event, 'flow')) {
    return;
  }

  const items = store.currentFlows;
  if (!items) {
    // Deliberate skip: items not loaded yet; the initial load fetches
    // current data, so replaying this event would never apply. ACK it.
    acknowledgeEvent(event);
    return;
  }

  const rawData = event.data as Flow | null;
  const data = rawData ? normalizeFlowDates(rawData) : null;

  const correlationId = (event as { correlationId?: string }).correlationId;
  if (correlationId && store.hasPendingOptimistic(correlationId)) {
    store.confirmOptimistic(correlationId, data);
    if (event.operation === 'updated' && data) {
      store.setFlows(items.map((i) => (i.id === data.id ? data : i)));
      if (store.currentSelectedFlow?.id === data.id) {
        store.setSelectedFlow(data);
      }
    }
    acknowledgeEvent(event);
    return;
  }

  switch (event.operation) {
    case 'created':
      if (data && !items.find((i) => i.id === data.id)) {
        store.setFlows([...items, data]);
      }
      break;

    case 'updated':
      if (data) {
        const localItem = items.find((i) => i.id === data.id);
        if (localItem && store.isStaleVersion(data.ver, localItem.ver)) {
          console.debug(
            `[SSE] Skipping stale flow update: event v${data.ver} <= local v${localItem.ver}`,
          );
          acknowledgeEvent(event);
          return;
        }

        store.setFlows(items.map((i) => (i.id === data.id ? data : i)));
        if (store.currentSelectedFlow?.id === data.id) {
          store.setSelectedFlow(data);
        }
      }
      break;

    case 'deleted':
      store.setFlows(items.filter((i) => i.id !== event.entityId));
      if (store.currentSelectedFlow?.id === event.entityId) {
        store.setSelectedFlow(null);
      }
      store.emitFlowDeleted(event.entityId);
      break;
  }

  acknowledgeEvent(event);
}

/**
 * Handles SSE 'flow-event' events: changes to FlowEventChange records
 * (FLOW_EVENT_CHANGE_SSE_TYPE).
 */
export function handleFlowEventChangeUpdate(
  store: EntityStateStore,
  event: FlowEventChangeEvent,
): void {
  if (!shouldProcessEvent(store, event, 'flow-event')) {
    return;
  }

  const changes = store.rawChanges;
  if (!changes) {
    // Deliberate skip: changes not loaded yet; the initial load fetches
    // current data, so replaying this event would never apply. ACK it.
    acknowledgeEvent(event);
    return;
  }

  const data = normalizeChangeDates(event.data as FlowEventChange);

  const correlationId = (event as { correlationId?: string }).correlationId;
  if (correlationId && store.hasPendingOptimistic(correlationId)) {
    store.confirmOptimistic(correlationId, data);
    if (event.operation === 'updated') {
      store.setChanges(
        changes.map((c) =>
          c.schId === data.schId && c.pos === data.pos ? data : c,
        ),
      );
    }
    acknowledgeEvent(event);
    return;
  }

  switch (event.operation) {
    case 'created':
      if (!changes.find((c) => c.schId === data.schId && c.pos === data.pos)) {
        store.setChanges([...changes, data]);
      }
      break;

    case 'updated': {
      const existingIndex = changes.findIndex(
        (c) => c.schId === data.schId && c.pos === data.pos,
      );

      if (existingIndex >= 0) {
        const existing = changes[existingIndex];

        if (store.isStaleVersion(data.ver, existing.ver)) {
          console.debug(
            `[SSE] Skipping stale flow-event update: event v${data.ver} <= local v${existing.ver}`,
          );
          acknowledgeEvent(event);
          return;
        }

        store.setChanges(
          changes.map((c) =>
            c.schId === data.schId && c.pos === data.pos ? data : c,
          ),
        );
      } else {
        store.setChanges([...changes, data]);
      }
      break;
    }

    case 'deleted':
      store.setChanges(
        changes.filter((c) => !(c.schId === data.schId && c.pos === data.pos)),
      );
      break;
  }

  acknowledgeEvent(event);
}

export function handleHistoryUpdate(
  store: EntityStateStore,
  event: {
    budgetId?: string;
    timestamp?: string;
    operation: string;
    entityId: string;
    metadata?: { eventId?: string };
  },
): void {
  if (!shouldProcessEvent(store, event, 'history')) {
    return;
  }

  store.triggerHistoryRefresh();
  acknowledgeEvent(event);
}
