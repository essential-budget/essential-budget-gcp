# Budget Tracker History System

This document provides comprehensive technical documentation for the resolve, delete, and undo operations in the Budget Tracker's planner and history features.

## Table of Contents

1. [Overview](#overview)
2. [Data Flow Architecture](#data-flow-architecture)
3. [Resolve Operation](#resolve-operation)
4. [Delete Operation](#delete-operation)
5. [Undo Operation](#undo-operation)
6. [Data Models](#data-models)
7. [Security & Validation](#security--validation)
8. [User Interface](#user-interface)
9. [Error Handling](#error-handling)
10. [Performance Considerations](#performance-considerations)

## Overview

The Budget Tracker history system manages the lifecycle of budget items from planning to completion. It provides three primary operations:

- **Resolve**: Marks an item as completed, updates account balances, and creates a history record
- **Delete**: Removes an item from the planner and creates a deletion history record
- **Undo**: Reverses a resolve or delete operation, restoring the item to its previous state

### Key Principles

- **Immutable History**: Once created, history records are never modified, only new records are created
- **Atomic Operations**: All database operations use PostgreSQL transactions to ensure consistency
- **Operation Locking**: Prevents duplicate operations through state tracking
- **Audit Trail**: Every action is recorded with timestamps and full context

## Data Flow Architecture

```mermaid
graph TD
    A[Planner UI] --> B[BudgetTrackerService]
    B --> C[Repository Layer]
    C --> D[API Backend]
    D --> E[PostgreSQL Database]

    B --> F[Account Balance Updates]
    B --> G[History Record Creation]
    B --> H[Item State Updates]

    I[History UI] --> B
    B --> J[Undo Validation]
    J --> K[Reverse Operations]
```

### Components

- **PlannerToolbar**: UI controls for resolve/delete actions
- **HistoryToolbar**: UI controls for undo actions
- **BudgetTrackerService**: Business logic and coordination
- **Repository Layer**: Data access abstraction (API calls)
- **API Backend**: Hono API with PostgreSQL

## Resolve Operation

The resolve operation marks a budget item as completed and updates the associated account balance.

### Technical Flow

#### 1. User Interaction
- User selects an item in the planner
- User clicks the resolve button (green checkmark icon)
- Operation begins in `PlannerToolbar.tsx:94`

#### 2. Service Layer Processing
**File**: `BudgetTrackerService.ts:873-931`

```typescript
async resolveItemEvent(): Promise<void> {
  // Prevent duplicate operations
  if (this.isOperationInProgress) {
    return;
  }

  const itemEvent = this.selectedItemEventSubject.value;
  // ... validation and processing
}
```

#### 3. Database Operations (Atomic Transaction)

The resolve operation performs these steps in a single PostgreSQL transaction via the API:

1. **Account Balance Update**
   ```typescript
   const newBalance = itemEvent.item.account.bal + 
     (itemEvent.item.category.typ === INCOME_CATEGORY 
       ? itemEvent.amt 
       : -itemEvent.amt);
   
   await this.accountRepository.updateBalance(
     itemEvent.item.account.id, 
     newBalance, 
     batch
   );
   ```

2. **Item State Update**
   ```typescript
   if (!itemEvent.item.res) {
     itemEvent.item.res = [];
   }
   itemEvent.item.res.push(itemEvent.pos);
   await this.itemRepository.saveItem(itemEvent.item, batch, false);
   ```

3. **History Record Creation**
   ```typescript
   await this.historyRepository.createHistoryItem(
     await this.createHistoryItemFromEvent(itemEvent),
     batch,
   );
   ```

4. **Change Cleanup**
   ```typescript
   if (itemEvent.change) {
     await this.itemChangeRepository.deleteChangeForPosition(
       itemEvent.item.id,
       itemEvent.pos,
     );
   }
   ```

#### 4. Post-Operation Actions
- Clear selected item: `this.selectedItemEventSubject.next(null)`
- Reset operation lock: `this.isOperationInProgress = false`
- UI updates automatically through reactive subscriptions

### Data Transformations

#### Before Resolve
```json
{
  "item": {
    "id": "item123",
    "res": [],
    "account": { "bal": 1000.00 }
  },
  "pos": 1,
  "amt": 250.00,
  "status": "S" // Scheduled
}
```

#### After Resolve
```json
{
  "item": {
    "id": "item123", 
    "res": [1],
    "account": { "bal": 750.00 }  // Updated balance
  },
  "historyRecord": {
    "id": "hist456",
    "sts": "R",  // Resolved
    "dt": "2024-01-15T14:30:00Z",
    "amt": 250.00,
    "nm": "Grocery Shopping"
  }
}
```

## Delete Operation

The delete operation removes an item from the planner without affecting account balances.

### Technical Flow

#### 1. User Interaction
- User selects an item in the planner
- User clicks the delete button (red trash icon)
- Operation begins in `PlannerToolbar.tsx:110-112`

#### 2. Service Layer Processing
**File**: `BudgetTrackerService.ts:1048-1099`

```typescript
async deleteItemEvent(event: ItemEvent): Promise<void> {
  // Prevent duplicate operations
  if (this.isOperationInProgress) {
    return;
  }
  // ... validation and processing
}
```

#### 3. Database Operations (Atomic Transaction)

1. **Item State Update**
   ```typescript
   if (!event.item.del) {
     event.item.del = [];
   }
   event.item.del.push(event.pos);
   await this.itemRepository.saveItem(event.item, batch);
   ```

2. **Change Cleanup**
   ```typescript
   if (event.change) {
     await this.itemChangeRepository.deleteChangeForPosition(
       event.item.id,
       event.pos,
     );
   }
   ```

3. **History Record Creation**
   ```typescript
   await this.historyRepository.createHistoryItem(
     await this.createHistoryItemFromEvent(event, true), // true = deletion
     batch,
   );
   ```

### Key Differences from Resolve
- **No Account Balance Update**: Deletes don't affect financial balances
- **Deletion Flag**: Item marked in `del` array instead of `res` array
- **History Status**: Record created with `sts: 'D'` (Deleted)

## Undo Operation

The undo operation reverses a previous resolve or delete action, restoring the item to its original state.

### Technical Flow

#### 1. User Interaction
- User views history in the History tab
- User selects a history item
- User clicks the undo button (available in toolbar or view modal)
- Operation begins in `HistoryPage.tsx:243` or `HistoryViewModal.tsx:76`

#### 2. Undo Validation
**File**: `BudgetTrackerService.ts` (canUndoHistoryItem method)

The system validates if an undo operation is possible:

```typescript
async canUndoHistoryItem(historyItem: HistoryItem): Promise<{
  canUndo: boolean;
  reason?: string;
}> {
  // Check if item still exists
  // Verify no conflicting changes occurred
  // Ensure account balance changes are reversible
}
```

#### 3. Service Layer Processing
**File**: `BudgetTrackerService.ts` (undoHistoryItem method)

#### 4. Database Operations (Atomic Transaction)

For **Resolved Item Undo**:
1. **Reverse Account Balance**
   ```typescript
   const newBalance = account.bal - (isIncome ? amount : -amount);
   await this.accountRepository.updateBalance(accountId, newBalance, batch);
   ```

2. **Remove from Resolved Array**
   ```typescript
   item.res = item.res.filter(pos => pos !== position);
   await this.itemRepository.saveItem(item, batch);
   ```

3. **Update History Status**
   ```typescript
   historyItem.sts = 'U'; // Undone
   await this.historyRepository.updateHistoryItem(historyItem, batch);
   ```

For **Deleted Item Undo**:
1. **Remove from Deleted Array**
   ```typescript
   item.del = item.del.filter(pos => pos !== position);
   await this.itemRepository.saveItem(item, batch);
   ```

2. **Update History Status**
   ```typescript
   historyItem.sts = 'U'; // Undone
   await this.historyRepository.updateHistoryItem(historyItem, batch);
   ```

### Undo Validation Rules

An item **can be undone** if:
- The original item still exists
- No conflicting operations occurred on the same position
- Account balance changes can be safely reversed
- The history record hasn't been undone already

An item **cannot be undone** if:
- The original item was permanently deleted
- Account balance would become negative (for expense undos)
- The item has been modified since the operation
- The history record is already marked as undone

## Data Models

### HistoryItem
```typescript
interface HistoryItem {
  id: string;           // Unique identifier
  nm: string;           // Item name
  catNm?: string;       // Category name
  actNm?: string;       // Account name
  amt: number;          // Amount
  sts: 'R' | 'D' | 'U'; // Status: Resolved, Deleted, Undone
  due: Timestamp;       // Due date
  pd?: Timestamp;       // Paid date (if applicable)
  dt: Timestamp;        // Action timestamp
  des?: string;         // Description/notes
  pos: number;          // Position in recurring series
  
  // Internal fields for undo processing
  itemId: string;       // Reference to original item
  accountId: string;    // Reference to account
  categoryId: string;   // Reference to category
}
```

### ItemEvent
```typescript
interface ItemEvent {
  item: Item;           // Full item data
  pos: number;          // Position in series
  amt: number;          // Amount for this occurrence
  due: Date;            // Due date
  change?: ItemEventChange; // Any modifications
  header?: boolean;     // Group header flag
}
```

### Item State Arrays
```typescript
interface Item {
  id: string;
  // ... other fields
  res?: number[];       // Resolved positions
  del?: number[];       // Deleted positions
}
```

## Security & Validation

### Operation Locking
```typescript
private isOperationInProgress = false;

async resolveItemEvent(): Promise<void> {
  if (this.isOperationInProgress) {
    return; // Prevent duplicate operations
  }
  this.isOperationInProgress = true;
  try {
    // ... operation logic
  } finally {
    this.isOperationInProgress = false;
  }
}
```

### Input Validation
- All operations validate budget ID is set
- Selected item existence is verified
- Account balance constraints are enforced
- Position validity is checked

### Database Constraints
- PostgreSQL transactions ensure atomicity
- API backend handles all database operations
- Repository pattern abstracts data access
- Type safety enforced through TypeScript interfaces and Zod schemas

## User Interface

### Planner Toolbar
**File**: `PlannerToolbar.tsx`

```tsx
{/* Resolve Button */}
<IonButton
  disabled={!selectedItemEvent}
  onClick={() => budgetTrackerService.resolveItemEvent()}
>
  <IonIcon slot="icon-only" icon={checkmarkCircle} />
</IonButton>

{/* Delete Button */}
<IonButton
  disabled={!selectedItemEvent}
  onClick={() => budgetTrackerService.deleteItemEvent(selectedItemEvent!)}
>
  <IonIcon slot="icon-only" icon={trash} />
</IonButton>
```

### History Toolbar
**File**: `HistoryToolbar.tsx`

```tsx
{/* Undo Button */}
<IonButton
  disabled={!selectedHistoryItem || !canUndo}
  onClick={() => onUndoItem && selectedHistoryItem && onUndoItem(selectedHistoryItem)}
>
  <IonIcon slot="icon-only" icon={arrowUndoOutline} />
</IonButton>
```

### Visual Indicators
- **Action Column**: Green checkmark () for resolved, red X () for deleted
- **Action Date**: Formatted date when the item was resolved or deleted
- **Status Filtering**: Filter menu to show resolved/deleted items

## Error Handling

### Service Layer
```typescript
try {
  // Operation logic
} catch (error) {
  await this.handleError(error as Error, {
    operation: 'resolveItemEvent',
    entity: 'ItemEvent',
    data: { itemId: itemEvent?.item.id, position: itemEvent?.pos },
  });
}
```

### UI Layer
- Buttons disabled when no item selected
- Loading states during operations
- Error messages displayed to user
- Graceful fallbacks for network issues

### Common Error Scenarios
1. **Network Failures**: Operations retry with exponential backoff
2. **Concurrent Modifications**: Optimistic locking prevents conflicts
3. **Invalid State**: Validation prevents impossible operations
4. **Permission Errors**: User feedback and graceful degradation

## Performance Considerations

### Database Optimization
- **Transaction Operations**: Multiple updates in single PostgreSQL transaction
- **Infinite Scroll**: History loads incrementally via API pagination
- **Index Usage**: Queries optimized for PostgreSQL indexes
- **Connection Pooling**: Backend API manages database connections

### UI Optimization
- **React Memoization**: Prevents unnecessary re-renders
- **Virtual Scrolling**: Handles large history lists efficiently
- **CSS Visibility**: Grid hidden rather than unmounted
- **Debounced Operations**: Operation state prevents rapid-fire clicks

### Memory Management
- **Observable Cleanup**: Subscriptions properly disposed
- **Batch Size Limits**: Prevents memory exhaustion
- **Cached Results**: Recent history kept in memory
- **Garbage Collection**: Weak references where appropriate

### Network Efficiency
- **Query Optimization**: Minimal data transfer
- **Offline Support**: Cached operations for offline use
- **Request Throttling**: Prevents API rate limiting
- **Connection Monitoring**: Adapts to network conditions

---

## Implementation Notes

This system is designed to be:
- **Reliable**: Atomic operations prevent data corruption
- **Performant**: Optimized for large datasets and frequent operations
- **User-Friendly**: Clear visual feedback and intuitive interactions
- **Maintainable**: Clean separation of concerns and comprehensive error handling

For implementation details, refer to the source files referenced throughout this documentation.