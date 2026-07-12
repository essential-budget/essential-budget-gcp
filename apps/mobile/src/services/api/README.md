# API Service - Optimistic Updates Architecture

**Last Updated:** 2025-10-22

## Overview

The API service layer provides optimistic updates with server-authoritative truth. All mutations apply updates to the UI instantly before calling the API, then roll back only if the API fails AND state hasn't changed via SSE events.

## Core Components

### 1. ApiService

**Location:** `ApiService.ts`

Main service handling all entity types (budgets, accounts, categories, flows, changes, history).

**Key Features:**

- Unified service for all entity types (no separate repositories)
- RxJS BehaviorSubjects for reactive state management
- Type-safe SSE event handlers
- Optimistic updates via MutationPipeline (from `@eb-app/sse-client`)

### 2. MutationPipeline

**Location:** `@eb-app/sse-client` (library package)

Orchestrates optimistic updates with:

- **MutationQueue** - Serializes mutations per entity (prevents race conditions)
- **OptimisticUpdateTracker** - Version-based rollback safety
- **ApiErrorHandler** - Sanitizes errors before showing to users

**Flow:**

1. Validate optimistic value (if validator provided)
2. Track optimistic update version
3. Apply optimistic update to UI ← **Instant feedback**
4. Queue and execute API call
5. On success: Confirm update, wait for SSE
6. On failure: Check version, rollback if safe

### 3. MutationQueue

**Location:** `MutationQueue.ts`

Serializes mutations to the same entity while allowing parallel execution for different entities.

**Entity Keys:** MUST include budgetId for proper isolation

- `budget:budget-123:account:456` - Account 456 in Budget 123
- `budget:budget-123:account:789` - Account 789 in Budget 123 (runs in parallel with 456)
- `budget:budget-456:account:456` - Account 456 in Budget 456 (runs in parallel with Budget 123)

### 4. OptimisticUpdateTracker

**Location:** `OptimisticUpdateTracker.ts`

Prevents stale rollbacks when SSE events change state between optimistic update and API failure.

**Problem it solves:**

```typescript
// t=0: User updates account balance: $100 → $200 (optimistic)
const snapshot = { balance: 100 };

// t=50: SSE event from another user updates balance: $200 → $300
// State is now $300

// t=100: API fails, naive rollback to $100 would be WRONG!
// OptimisticUpdateTracker detects version mismatch and prevents rollback
```

### 5. ApiErrorHandler

**Location:** `ApiErrorHandler.ts`

Security layer that sanitizes errors before displaying to users.

**Why needed:** Raw API errors often contain sensitive information:

- Database schema details
- File paths
- Stack traces
- Internal server implementation details

## Usage Pattern

### Basic Mutation

```typescript
async updateBudget(budgetId: string, data: UpdateBudget): Promise<void> {
  const currentBudgets = this.budgetsSubject.value ?? [];

  await this.enhancedMutationService.executeMutation(
    'budget',
    `budget:${budgetId}:budget:${budgetId}`,
    {
      operation: `update-budget:${budgetId}`,

      optimisticUpdate: () => {
        const updated = currentBudgets.map(b =>
          b.id === budgetId ? { ...b, ...data } : b
        );
        this.budgetsSubject.next(updated);
        return undefined;
      },

      apiCall: async () => {
        await this.request('PUT', `/api/budgets/${budgetId}`, data);
      },

      rollback: () => {
        this.budgetsSubject.next(currentBudgets);
      },
    },
  );
}
```

### Multi-Entity Mutation

When a mutation affects multiple entities (e.g., flow + account):

```typescript
async resolveFlowEventAtomic(flowEvent: FlowEvent): Promise<{ success: boolean; historyId: string }> {
  // Capture ALL affected entity states
  const currentFlows = this.flowsSubject.value ?? [];
  const currentAccounts = this.accountsSubject.value ?? [];

  return await this.enhancedMutationService.executeMutation(
    'flow', // optimistic entity type string (matches the SSE wire string)
    `budget:${this.budgetId}:flow:${flowEvent.item.id}`,
    {
      operation: `resolve-flow-event-atomic:${flowEvent.item.id}:${flowEvent.pos}`,

      optimisticUpdate: () => {
        // Update flow's schedule (add position to schedule's resolved array)
        // Positions are stored per-schedule, not per-flow
        const updatedFlows = this.updateSchedulePositions(
          currentFlows, flowEvent.item.id, flowEvent.schId, flowEvent.pos, 'res'
        );
        this.stateManager.setFlows(updatedFlows);

        // Update account balance
        const updatedAccounts = currentAccounts.map(a => {
          if (a.id === accountId) {
            return { ...a, bal: a.bal + balanceChange };
          }
          return a;
        });
        this.accountsSubject.next(updatedAccounts);

        return undefined;
      },

      apiCall: async () => {
        return this.request('POST', `/api/budgets/${this.budgetId}/flows/${flowEvent.item.id}/resolve-event`, { flowEvent });
      },

      rollback: () => {
        // Rollback BOTH entities
        this.flowsSubject.next(currentFlows);
        this.accountsSubject.next(currentAccounts);
      },
    },
  );
}
```

### AG-Grid Infinite Scroll Pattern

For infinite scroll tables (history), increment refresh trigger instead of updating subject:

```typescript
async createHistoryEntry(entry: CreateHistoryEntry): Promise<string> {
  const currentRefreshCount = this.historyRefreshTriggerSubject.value;

  return await this.enhancedMutationService.executeMutation(
    'history',
    `budget:${this.budgetId}:history:create`,
    {
      operation: 'create-history-entry',

      optimisticUpdate: () => {
        // Increment trigger → AG-Grid fetches new data
        this.historyRefreshTriggerSubject.next(currentRefreshCount + 1);
        return undefined;
      },

      apiCall: async () => {
        const response = await this.request('POST', `/api/budgets/${this.budgetId}/history`, entry);
        return response.id;
      },

      rollback: () => {
        // Roll back trigger increment
        this.historyRefreshTriggerSubject.next(currentRefreshCount);
      },
    },
  );
}
```

## SSE Event Handling

### Type-Safe Handlers

All SSE handlers use strongly-typed events from `DataSyncSSEService`:

```typescript
private handleBudgetUpdate(event: BudgetChangeEvent): void {
  const budgets = this.budgetsSubject.value;
  if (!budgets) return;

  const convertedData = event.data ? this.convertDatesToObjects<Budget>(event.data) : null;

  switch (event.operation) {
    case 'created':
      if (convertedData && !budgets.find(b => b.id === convertedData.id)) {
        this.budgetsSubject.next([...budgets, convertedData]);
      }
      break;
    case 'updated':
      if (convertedData) {
        this.budgetsSubject.next(
          budgets.map(b => b.id === convertedData.id ? convertedData : b)
        );
      }
      break;
    case 'deleted':
      this.budgetsSubject.next(budgets.filter(b => b.id !== event.entityId));
      break;
  }
}
```

### SSE is Authoritative

**Important:** SSE events are NOT filtered based on correlationId. They are the authoritative source of truth and will update state even for self-generated mutations.

**Why this works:**

1. User clicks "Update Budget Name"
2. Optimistic update shows new name instantly
3. API call executes
4. SSE event arrives with confirmed data
5. If optimistic data matched SSE data → No visual change (already showing correct data)
6. If optimistic data differed → SSE corrects it automatically

**Benefits:**

- Instant UI feedback (optimistic update)
- Always correct final state (SSE is authoritative)
- Multi-tab sync works automatically
- Collaborative editing works automatically

## Budget Isolation

When switching budgets, clear pending mutations for the old budget:

```typescript
async selectBudget(budgetId: string): Promise<void> {
  const oldBudgetId = this.budgetId;

  // Clear pending mutations for old budget
  if (oldBudgetId) {
    this.enhancedMutationService.getMutationQueue().clearBudget(oldBudgetId);
  }

  this.budgetId = budgetId;
  await this.loadBudgetData();
}
```

## Error Handling

All errors are sanitized before displaying to users:

```typescript
try {
  await this.updateBudget(budgetId, data);
} catch (error) {
  // error is SanitizedError with user-safe message
  showToast(error.message); // "Server error. Please try again later."
  // Never: "PostgreSQL error: duplicate key violates constraint budgets_user_id_name_key"
}
```

## Testing Strategies

### 1. Optimistic Update Scenarios

- **Success:** Optimistic update → API success → SSE confirms → No visual change
- **Failure:** Optimistic update → API fails → Rollback to previous state
- **Race:** Optimistic update → SSE event (from another tab) → API fails → No rollback (version mismatch)

### 2. Multi-Tab Sync

- Open two tabs with same user
- Perform mutation in tab 1
- Verify tab 2 updates within 1-2 seconds

### 3. Error Scenarios

- Network offline → Mutation → Verify rollback + error message
- Invalid data → Mutation → Verify validation error
- Permission denied → Mutation → Verify 403 error sanitized

### 4. Performance

- Rapid mutations to same entity → Should queue (not race)
- Mutations to different entities → Should run in parallel

## Debugging

### Check Pending Mutations

```typescript
// Get total pending count
apiService.enhancedMutationService.getPendingCount();

// Get pending count for specific budget
apiService.enhancedMutationService
  .getMutationQueue()
  .getPendingCount('budget-123');
```

### Check Optimistic Update Tracking

```typescript
// Get tracked update count
apiService.enhancedMutationService
  .getOptimisticUpdateTracker()
  .getTrackedCount();
```

### Enable Detailed Logging

All mutations log:

- `[OPTIMISTIC:operation]` - Optimistic update applied
- `[API:operation]` - API call executing/succeeded/failed
- `[ROLLBACK:operation]` - Rollback attempted/succeeded/prevented

## Common Pitfalls

### 1. ❌ Forgetting Budget ID in Entity Key

```typescript
// WRONG - Will cause cross-budget contamination
await this.enhancedMutationService.executeMutation(
  'account',
  `account:${accountId}`, // Missing budgetId!
  { ... }
);

// CORRECT - Includes budgetId for proper isolation
await this.enhancedMutationService.executeMutation(
  'account',
  `budget:${this.budgetId}:account:${accountId}`,
  { ... }
);
```

### 2. ❌ Not Capturing State Before Mutation

```typescript
// WRONG - Captures state AFTER optimistic update
await this.enhancedMutationService.executeMutation('budget', key, {
  optimisticUpdate: () => {
    const updated = budgets.map(...);
    this.budgetsSubject.next(updated);
  },
  rollback: () => {
    // BUG: currentBudgets was captured after optimistic update!
    const currentBudgets = this.budgetsSubject.value;
    this.budgetsSubject.next(currentBudgets);
  }
});

// CORRECT - Captures state BEFORE mutation
const currentBudgets = this.budgetsSubject.value ?? [];
await this.enhancedMutationService.executeMutation('budget', key, {
  optimisticUpdate: () => { ... },
  rollback: () => {
    this.budgetsSubject.next(currentBudgets); // Correct original state
  }
});
```

### 3. ❌ Using Different Entity Type for Queue Key

```typescript
// WRONG - Entity type doesn't match queue key entity
await this.enhancedMutationService.executeMutation(
  'budget',  // Says this is a budget mutation
  `budget:${budgetId}:account:${accountId}`,  // But key is for an account!
  { ... }
);

// CORRECT - Entity type matches the actual entity being mutated
await this.enhancedMutationService.executeMutation(
  'account',  // Matches the entity being mutated
  `budget:${budgetId}:account:${accountId}`,
  { ... }
);
```

## Migration from Old Pattern

### Old Pattern (API First)

```typescript
// ❌ OLD: API call first, then optimistic update
async updateBudget(id: string, data: UpdateBudget) {
  const result = await this.request('PUT', `/api/budgets/${id}`, data);
  // Then manually update BehaviorSubject
  this.budgetsSubject.next(updatedBudgets);
  return result;
}
```

### New Pattern (Optimistic First)

```typescript
// ✅ NEW: Optimistic update first, then API call
async updateBudget(id: string, data: UpdateBudget): Promise<void> {
  const currentBudgets = this.budgetsSubject.value ?? [];

  await this.enhancedMutationService.executeMutation('budget', key, {
    optimisticUpdate: () => {
      this.budgetsSubject.next(updatedBudgets);
    },
    apiCall: async () => {
      await this.request('PUT', `/api/budgets/${id}`, data);
    },
    rollback: () => {
      this.budgetsSubject.next(currentBudgets);
    }
  });
}
```

## Architecture Benefits

1. **Instant UI Feedback** - Users see changes immediately
2. **Race Condition Free** - MutationQueue serializes mutations per entity
3. **Safe Rollbacks** - OptimisticUpdateTracker prevents stale rollbacks
4. **Multi-Tab Sync** - SSE events sync all tabs automatically
5. **Type Safety** - Strong typing catches errors at compile time
6. **Security** - ApiErrorHandler prevents sensitive data leaks
7. **Budget Isolation** - Cross-budget operations can't interfere
8. **Predictable State** - SSE is always authoritative

## See Also

- [SSE Message Handling](../../../../docs/architecture/sse-message-handling.md) - Complete SSE flow
- [Optimistic Updates Implementation Guide](../../../../docs/plans/optimistic-updates-implementation-guide.md) - Full refactoring plan
- `@eb-app/sse-client` MutationPipeline - Comprehensive JSDoc examples
- `MutationQueue.ts` - Entity-based queueing details
- `OptimisticUpdateTracker.ts` - Version-based rollback logic
