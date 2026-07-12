import { describe, it, expect } from 'vitest';
import {
  mergeResolvedItemsIntoEvents,
  shouldQueryHistory,
  normalizeDateRange,
  filterScheduledEvents,
} from './chartDataMerger';
import type {
  FlowEvent,
  HistoryItem,
  Category,
  Account,
  GridFlowEvent,
} from '@my-eb-app/shared/types/budget-tracker';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';

// Helper to create a minimal FlowEvent for testing
function createItemEvent(
  overrides: Partial<FlowEvent> & { item: Partial<FlowEvent['item']> },
): FlowEvent {
  return {
    header: false,
    id: 'event-1',
    index: 0,
    schId: 'sch1',
    pos: 0,
    nm: 'Test Event',
    displayName: 'Test Event',
    sort: 0,
    amt: 100,
    effAmt: 100,
    remAmt: 100,
    actAmt: 100,
    txTotal: 0,
    sts: FlowEventStatus.Scheduled,
    stsFormatted: 'Scheduled',
    dueOn: new Date('2025-09-01'),
    payOn: new Date('2025-09-01'),
    adj: 0,
    totals: [],
    schedule: {} as any,
    ...overrides,
    item: {
      id: 'item1',
      nm: 'Test Item',
      cat: 'cat1',
      bgt: 'budget1',
      category: {
        id: 'cat1',
        nm: 'Test Category',
        typ: 'E',
        bgt: '',
        upd: new Date().toISOString(),
      } as Category,
      ...overrides.item,
    } as any,
  };
}

// Helper to create a minimal HistoryItem for testing
function createHistoryItem(overrides: Partial<HistoryItem>): HistoryItem {
  return {
    id: 'history1',
    flowId: 'item1',
    pos: 0,
    nm: 'Test Item',
    amt: 100,
    due: new Date('2025-09-01'),
    catId: 'cat1',
    catNm: 'Test Category',
    catTyp: 'E',
    sts: FlowEventStatus.Resolved,
    bgtId: 'budget1',
    dt: new Date('2025-09-01'),
    upd: new Date('2025-09-01').toISOString(),
    ...overrides,
  } as HistoryItem;
}

describe('chartDataMerger', () => {
  describe('mergeResolvedItemsIntoEvents', () => {
    // ===================
    // Basic functionality
    // ===================

    it('should return original events when no history items provided', () => {
      const itemEvents = [createItemEvent({ item: { id: 'item1' } })];
      const result = mergeResolvedItemsIntoEvents(itemEvents, []);
      expect(result).toEqual(itemEvents);
    });

    it('should return original events when history items is null', () => {
      const itemEvents = [createItemEvent({ item: { id: 'item1' } })];
      const result = mergeResolvedItemsIntoEvents(itemEvents, null as any);
      expect(result).toEqual(itemEvents);
    });

    it('should return original events when history items is undefined', () => {
      const itemEvents = [createItemEvent({ item: { id: 'item1' } })];
      const result = mergeResolvedItemsIntoEvents(itemEvents, undefined as any);
      expect(result).toEqual(itemEvents);
    });

    it('should return empty array when both inputs are empty', () => {
      const result = mergeResolvedItemsIntoEvents([], []);
      expect(result).toEqual([]);
    });

    // ===================
    // Updating existing SCHEDULED events
    // ===================
    // Note: ItemEventGenerator only generates events for SCHEDULED positions.
    // It does NOT generate events for positions in item.res (resolved) or item.del (deleted).
    // Therefore, itemEvents passed to this function only contain scheduled events.
    // History items for resolved/deleted positions are handled in the "adding new events" pass.

    it('should update scheduled event with matching resolved history (matched by itemId + pos)', () => {
      const itemEvents = [
        createItemEvent({
          item: { id: 'item1' },
          amt: 100,
          sts: FlowEventStatus.Scheduled,
        }),
      ];

      const historyItems = [
        createHistoryItem({
          flowId: 'item1',
          pos: 0,
          amt: 150, // Different amount
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result).toHaveLength(1);
      expect(result[0].amt).toBe(150);
      expect(result[0].sts).toBe(FlowEventStatus.Resolved);
      expect(result[0].fromHistory).toBe(true);
    });

    it('should update payOn date from history payOn field', () => {
      const itemEvents = [
        createItemEvent({
          item: { id: 'item1' },
          payOn: new Date('2025-09-01'),
        }),
      ];

      const historyItems = [
        createHistoryItem({
          flowId: 'item1',
          pos: 0,
          payOn: new Date('2025-09-05'), // Effective/displayed date changed
          pd: new Date('2025-09-05'), // Paid date (separate from payOn)
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      // payOn is normalized to local noon for consistent period boundary comparison
      expect(result[0].payOn).toEqual(
        DateUtils.toDateAtNoon(new Date('2025-09-05')),
      );
      expect(result[0].pdOn).toEqual(new Date('2025-09-05'));
    });

    it('should update name and description from history', () => {
      const itemEvents = [
        createItemEvent({
          item: { id: 'item1' },
          nm: 'Original Name',
          des: 'Original Description',
        }),
      ];

      const historyItems = [
        createHistoryItem({
          flowId: 'item1',
          pos: 0,
          nm: 'Updated Name',
          des: 'Updated Description',
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result[0].nm).toBe('Updated Name');
      expect(result[0].displayName).toBe('Updated Name');
      expect(result[0].des).toBe('Updated Description');
    });

    it('should match by itemId AND position (different positions are different events)', () => {
      const itemEvents = [
        createItemEvent({ item: { id: 'item1' }, pos: 0, amt: 100 }),
        createItemEvent({
          item: { id: 'item1' },
          pos: 1,
          amt: 200,
          id: 'event-2',
        }),
      ];

      const historyItems = [
        createHistoryItem({ flowId: 'item1', pos: 1, amt: 250 }), // Only matches pos: 1
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result).toHaveLength(2);
      expect(result.find((e) => e.pos === 0)?.amt).toBe(100); // Unchanged
      expect(result.find((e) => e.pos === 1)?.amt).toBe(250); // Updated
    });

    it('should match by itemId, schId, AND position (one-time schedules with same pos but different schId)', () => {
      // This test covers the bug where multiple one-time schedules for the same item
      // all have pos=1, causing key collisions when only using itemId_pos.
      // The fix uses itemId_schId_pos to distinguish them.
      const itemEvents = [
        createItemEvent({
          item: { id: 'income-item' },
          schId: 'schedule-A',
          pos: 1,
          amt: 1000,
          id: 'event-A',
          payOn: new Date('2025-01-15'),
        }),
        createItemEvent({
          item: { id: 'income-item' },
          schId: 'schedule-B',
          pos: 1, // Same pos as above (both one-time)
          amt: 2000,
          id: 'event-B',
          payOn: new Date('2025-01-20'),
        }),
      ];

      const historyItems = [
        createHistoryItem({
          flowId: 'income-item',
          schId: 'schedule-A', // Matches first event
          pos: 1,
          amt: 1100, // Resolved with different amount
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result).toHaveLength(2);

      const eventA = result.find((e) => e.schId === 'schedule-A');
      const eventB = result.find((e) => e.schId === 'schedule-B');

      // Event A should be updated from history (resolved)
      expect(eventA?.amt).toBe(1100);
      expect(eventA?.sts).toBe(FlowEventStatus.Resolved);
      expect(eventA?.fromHistory).toBe(true);

      // Event B should remain unchanged (no matching history)
      expect(eventB?.amt).toBe(2000);
      expect(eventB?.sts).toBe(FlowEventStatus.Scheduled);
      expect(eventB?.fromHistory).toBeUndefined();
    });

    it('should not create duplicates when multiple one-time schedules have same itemId_pos', () => {
      // Regression test for duplicate resolved events bug:
      // When two history items had the same itemId_pos but different schId,
      // the old code would match both to the same event, causing duplicates.
      const itemEvents = [
        createItemEvent({
          item: { id: 'income-item' },
          schId: 'schedule-A',
          pos: 1,
          amt: 1000,
          id: 'event-A',
        }),
        createItemEvent({
          item: { id: 'income-item' },
          schId: 'schedule-B',
          pos: 1,
          amt: 2000,
          id: 'event-B',
        }),
      ];

      const historyItems = [
        createHistoryItem({
          id: 'history-A',
          flowId: 'income-item',
          schId: 'schedule-A',
          pos: 1,
          amt: 1100,
        }),
        createHistoryItem({
          id: 'history-B',
          flowId: 'income-item',
          schId: 'schedule-B',
          pos: 1,
          amt: 2100,
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      // Should have exactly 2 events, not 4 (no duplicates)
      expect(result).toHaveLength(2);

      // Each event should be updated with its corresponding history
      const eventA = result.find((e) => e.schId === 'schedule-A');
      const eventB = result.find((e) => e.schId === 'schedule-B');

      expect(eventA?.amt).toBe(1100);
      expect(eventB?.amt).toBe(2100);
    });

    // ===================
    // Adding new events from history
    // ===================
    // When ItemEventGenerator skips a position (because it's in item.res or item.del),
    // the history item has no matching calculated event and is added as a new event.
    // Note: The API (getResolvedForDateRange) only returns resolved items - deleted
    // history items are never fetched, so we only test resolved items here.

    it('should ADD new events for history items not matching any calculated events', () => {
      const itemEvents: FlowEvent[] = [];

      const historyItems = [
        createHistoryItem({
          id: 'history1',
          flowId: 'orphan-item',
          nm: 'Orphan Event',
          amt: 500,
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result).toHaveLength(1);
      expect(result[0].nm).toBe('Orphan Event');
      expect(result[0].amt).toBe(500);
      expect(result[0].sts).toBe(FlowEventStatus.Resolved);
      expect(result[0].fromHistory).toBe(true);
    });

    it('should handle mix of updated and new events', () => {
      const itemEvents = [
        createItemEvent({ item: { id: 'item1' }, pos: 0, amt: 100 }),
      ];

      const historyItems = [
        createHistoryItem({ flowId: 'item1', pos: 0, amt: 150 }), // Updates existing
        createHistoryItem({
          flowId: 'item2',
          pos: 0,
          amt: 200,
          id: 'history2',
        }), // Adds new
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result).toHaveLength(2);
      expect(result.find((e) => e.item.id === 'item1')?.amt).toBe(150);
      expect(result.find((e) => e.item.id === 'item2')?.amt).toBe(200);
    });

    it('should sort results by payOn date', () => {
      const itemEvents = [
        createItemEvent({
          item: { id: 'item1' },
          payOn: new Date('2025-09-15'),
        }),
      ];

      const historyItems = [
        createHistoryItem({
          flowId: 'item2',
          id: 'history2',
          due: new Date('2025-09-01'),
        }),
        createHistoryItem({
          flowId: 'item3',
          id: 'history3',
          due: new Date('2025-09-10'),
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result).toHaveLength(3);
      expect(result[0].item.id).toBe('item2'); // Sep 1
      expect(result[1].item.id).toBe('item3'); // Sep 10
      expect(result[2].item.id).toBe('item1'); // Sep 15
    });

    it('should use itemId_pos as secondary sort key for stability (not event.id)', () => {
      // Two events with same payOn date but different item IDs
      // The order should be stable based on itemId_pos, not event.id
      const itemEvents = [
        createItemEvent({
          id: 'z-event-id', // event.id starts with 'z' (would sort last alphabetically)
          item: { id: 'a-item' }, // item.id starts with 'a' (should sort first)
          pos: 0,
          payOn: new Date('2025-09-15'),
        }),
        createItemEvent({
          id: 'a-event-id', // event.id starts with 'a' (would sort first alphabetically)
          item: { id: 'z-item' }, // item.id starts with 'z' (should sort last)
          pos: 0,
          payOn: new Date('2025-09-15'),
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, []);

      // Should sort by itemId_pos, so a-item comes before z-item
      expect(result[0].item.id).toBe('a-item');
      expect(result[1].item.id).toBe('z-item');
    });

    it('should maintain stable sort across different event sources (history vs calculated)', () => {
      // One event from itemEvents, one from history, same payOn date
      // Sort should be consistent regardless of where the event came from
      // Use DateUtils.toDateAtNoon to ensure both dates have the same time component
      const sameDate = DateUtils.toDateAtNoon(new Date('2025-09-15'));

      const itemEvents = [
        createItemEvent({
          id: 'calculated-event',
          item: { id: 'item-b' },
          pos: 0,
          payOn: sameDate,
        }),
      ];

      const historyItems = [
        createHistoryItem({
          id: 'history-event',
          flowId: 'item-a', // 'item-a' < 'item-b' alphabetically
          pos: 0,
          due: new Date('2025-09-15'),
          payOn: new Date('2025-09-15'), // Same date - will be normalized to noon
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      // item-a should come before item-b due to itemId_pos sorting
      expect(result[0].item.id).toBe('item-a');
      expect(result[1].item.id).toBe('item-b');
    });

    // ===================
    // Category handling
    // ===================

    it('should find existing category by ID (primary lookup)', () => {
      const categories: Category[] = [
        { id: 'cat1', nm: 'Groceries', typ: 'E', bgt: '', upd: '', sort: 0 },
      ];

      const historyItems = [
        createHistoryItem({
          catId: 'cat1',
          catNm: 'Old Name', // Different name
          catTyp: 'I', // Different type in history
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(
        [],
        historyItems,
        [],
        categories,
      );

      // Should use the current category from lookup, not history data
      expect(result[0].item.category?.id).toBe('cat1');
      expect(result[0].item.category?.nm).toBe('Groceries');
      expect(result[0].item.category?.typ).toBe('E');
    });

    it('should fall back to name+type lookup when ID not found', () => {
      const categories: Category[] = [
        {
          id: 'new-cat-id',
          nm: 'Groceries',
          typ: 'E',
          bgt: '',
          upd: '',
          sort: 0,
        },
      ];

      const historyItems = [
        createHistoryItem({
          catId: 'old-cat-id', // ID doesn't match
          catNm: 'Groceries',
          catTyp: 'E', // But name+type matches
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(
        [],
        historyItems,
        [],
        categories,
      );

      // Should find by name+type and use current category
      expect(result[0].item.category?.id).toBe('new-cat-id');
    });

    it('should create placeholder category when not found (with catTyp from history)', () => {
      const historyItems = [
        createHistoryItem({
          catId: 'deleted-cat',
          catNm: 'Deleted Category',
          catTyp: 'E',
          icn: 'trash',
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems, [], []);

      expect(result[0].item.category?.id).toBe('deleted-cat');
      expect(result[0].item.category?.nm).toBe('Deleted Category');
      expect(result[0].item.category?.typ).toBe('E');
      expect(result[0].item.category?.icn).toBe('trash');
    });

    it('should handle Income category type (I)', () => {
      const historyItems = [
        createHistoryItem({
          catId: 'income-cat',
          catNm: 'Salary',
          catTyp: 'I',
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems, [], []);

      expect(result[0].item.category?.typ).toBe('I');
    });

    it('should handle Transfer category type (T)', () => {
      const historyItems = [
        createHistoryItem({
          catId: 'transfer-cat',
          catNm: 'Transfer',
          catTyp: 'T',
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems, [], []);

      expect(result[0].item.category?.typ).toBe('T');
    });

    it('should default to E when catTyp is missing and category not found', () => {
      const historyItems = [
        createHistoryItem({
          catId: 'unknown-cat',
          catNm: 'Unknown',
          catTyp: undefined as any,
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems, [], []);

      expect(result[0].item.category?.typ).toBe('E');
    });

    it('should default to E when catTyp is null and category not found', () => {
      const historyItems = [
        createHistoryItem({
          catId: 'unknown-cat',
          catNm: 'Unknown',
          catTyp: null as any,
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems, [], []);

      expect(result[0].item.category?.typ).toBe('E');
    });

    it('should default to E when catTyp is empty string and category not found', () => {
      const historyItems = [
        createHistoryItem({
          catId: 'unknown-cat',
          catNm: 'Unknown',
          catTyp: '' as any,
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems, [], []);

      expect(result[0].item.category?.typ).toBe('E');
    });

    it('should use "Unknown Category" when catNm is missing', () => {
      const historyItems = [
        createHistoryItem({
          catId: 'cat1',
          catNm: undefined as any,
          catTyp: 'E',
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems, [], []);

      expect(result[0].item.category?.nm).toBe('Unknown Category');
    });

    // ===================
    // Account handling
    // ===================

    it('should find existing account by ID', () => {
      const accounts: Account[] = [
        {
          id: 'acc1',
          nm: 'Checking',
          bal: 1000,
          bgt: '',
          des: '',
          sort: 0,
          typ: 'checking',
          upd: '',
        },
      ];

      const itemEvents = [createItemEvent({ item: { id: 'item1' } })];

      const historyItems = [
        createHistoryItem({
          flowId: 'item1',
          actId: 'acc1',
          actNm: 'Old Account Name',
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(
        itemEvents,
        historyItems,
        accounts,
        [],
      );

      expect(result[0].item.account?.id).toBe('acc1');
      expect(result[0].item.account?.nm).toBe('Checking'); // Uses current name
    });

    it('should create placeholder account when not found', () => {
      const itemEvents = [createItemEvent({ item: { id: 'item1' } })];

      const historyItems = [
        createHistoryItem({
          flowId: 'item1',
          actId: 'deleted-acc',
          actNm: 'Deleted Account',
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(
        itemEvents,
        historyItems,
        [],
        [],
      );

      expect(result[0].item.account?.id).toBe('deleted-acc');
      expect(result[0].item.account?.nm).toBe('Deleted Account');
    });

    it('should use "Deleted Account" when actNm is missing for deleted account', () => {
      const itemEvents = [createItemEvent({ item: { id: 'item1' } })];

      const historyItems = [
        createHistoryItem({
          flowId: 'item1',
          actId: 'deleted-acc',
          actNm: undefined,
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(
        itemEvents,
        historyItems,
        [],
        [],
      );

      expect(result[0].item.account?.nm).toBe('Deleted Account');
    });

    // ===================
    // New events - account handling
    // ===================

    it('should find existing account for new events from history', () => {
      const accounts: Account[] = [
        {
          id: 'acc1',
          nm: 'Checking',
          bal: 1000,
          bgt: '',
          des: '',
          sort: 0,
          typ: 'checking',
          upd: '',
        },
      ];

      const historyItems = [
        createHistoryItem({
          flowId: 'new-item',
          actId: 'acc1',
          actNm: 'Old Name',
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(
        [],
        historyItems,
        accounts,
        [],
      );

      expect(result[0].item.account?.id).toBe('acc1');
      expect(result[0].item.account?.nm).toBe('Checking');
    });

    it('should create placeholder account for new events when not found', () => {
      const historyItems = [
        createHistoryItem({
          flowId: 'new-item',
          actId: 'deleted-acc',
          actNm: 'Old Savings',
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems, [], []);

      expect(result[0].item.account?.id).toBe('deleted-acc');
      expect(result[0].item.account?.nm).toBe('Old Savings');
    });

    it('should handle missing actId for new events', () => {
      const historyItems = [
        createHistoryItem({
          flowId: 'new-item',
          actId: undefined,
          actNm: undefined,
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems, [], []);

      expect(result[0].item.account?.id).toBe('');
      expect(result[0].item.account?.nm).toBe('Unknown Account');
    });

    // ===================
    // Edge cases
    // ===================

    it('should set fromHistory flag on updated events', () => {
      const itemEvents = [createItemEvent({ item: { id: 'item1' } })];
      const historyItems = [createHistoryItem({ flowId: 'item1', pos: 0 })];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result[0].fromHistory).toBe(true);
    });

    it('should set fromHistory flag on new events from history', () => {
      const historyItems = [createHistoryItem({ flowId: 'new-item' })];

      const result = mergeResolvedItemsIntoEvents([], historyItems);

      expect(result[0].fromHistory).toBe(true);
    });

    it('should preserve original dueOn for updated events', () => {
      const itemEvents = [
        createItemEvent({
          item: { id: 'item1' },
          dueOn: new Date('2025-09-01'),
        }),
      ];

      const historyItems = [
        createHistoryItem({
          flowId: 'item1',
          pos: 0,
          due: new Date('2025-09-05'), // Different due date in history
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      // dueOn should NOT change - it's the original scheduled date
      expect(result[0].dueOn).toEqual(new Date('2025-09-01'));
    });

    it('should use due date as payOn for new events when pd is missing', () => {
      const historyItems = [
        createHistoryItem({
          flowId: 'new-item',
          due: new Date('2025-09-01'),
          pd: undefined,
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems);

      // payOn is normalized to local noon for consistent period boundary comparison
      expect(result[0].payOn).toEqual(
        DateUtils.toDateAtNoon(new Date('2025-09-01')),
      );
    });

    it('should use payOn for new events when payOn is provided', () => {
      const historyItems = [
        createHistoryItem({
          flowId: 'new-item',
          due: new Date('2025-09-01'),
          payOn: new Date('2025-09-05'), // Effective/displayed date
          pd: new Date('2025-09-05'), // Paid date (separate from payOn)
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems);

      // payOn is normalized to local noon for consistent period boundary comparison
      expect(result[0].payOn).toEqual(
        DateUtils.toDateAtNoon(new Date('2025-09-05')),
      );
    });

    it('should handle history item with schId', () => {
      const historyItems = [
        createHistoryItem({
          flowId: 'new-item',
          schId: 'schedule-123',
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems);

      expect(result[0].schId).toBe('schedule-123');
    });

    it('should handle history item without schId (legacy records)', () => {
      const historyItems = [
        createHistoryItem({
          flowId: 'new-item',
          schId: undefined,
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems);

      expect(result[0].schId).toBe('');
    });
  });

  describe('shouldQueryHistory', () => {
    it('should always return true (query history for all periods)', () => {
      expect(shouldQueryHistory(new Date('2020-01-01'))).toBe(true);
      expect(shouldQueryHistory(new Date('2025-01-01'))).toBe(true);
      expect(shouldQueryHistory(new Date('2030-01-01'))).toBe(true);
    });
  });

  describe('normalizeDateRange', () => {
    it('should set start date to beginning of day', () => {
      const { start } = normalizeDateRange(
        new Date('2025-09-15T14:30:00'),
        new Date('2025-09-20T10:00:00'),
      );

      expect(start.getHours()).toBe(0);
      expect(start.getMinutes()).toBe(0);
      expect(start.getSeconds()).toBe(0);
    });

    it('should set end date to beginning of next day when not at midnight', () => {
      const { end } = normalizeDateRange(
        new Date('2025-09-15T00:00:00'),
        new Date('2025-09-20T10:00:00'),
      );

      expect(end.getDate()).toBe(21); // Next day
      expect(end.getHours()).toBe(0);
      expect(end.getMinutes()).toBe(0);
    });

    it('should keep end date as-is when already at midnight', () => {
      const { end } = normalizeDateRange(
        new Date('2025-09-15T00:00:00'),
        new Date('2025-09-20T00:00:00'),
      );

      expect(end.getDate()).toBe(20); // Same day
      expect(end.getHours()).toBe(0);
    });
  });

  describe('mergeResolvedItemsIntoEvents - deleted status handling', () => {
    it('should set status to Deleted when history item has sts=D', () => {
      const itemEvents = [
        createItemEvent({
          item: { id: 'item1' },
          pos: 0,
          sts: FlowEventStatus.Scheduled,
        }),
      ];

      const historyItems = [
        createHistoryItem({
          flowId: 'item1',
          pos: 0,
          sts: FlowEventStatus.Deleted, // Deleted status
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result).toHaveLength(1);
      expect(result[0].sts).toBe(FlowEventStatus.Deleted);
      expect(result[0].stsFormatted).toBe('Deleted');
    });

    it('should populate item.del array for deleted history items (not item.res)', () => {
      // When adding NEW events from history with deleted status,
      // the item.del should contain the position, not item.res
      const historyItems = [
        createHistoryItem({
          flowId: 'deleted-item',
          pos: 3,
          sts: FlowEventStatus.Deleted,
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems);

      expect(result).toHaveLength(1);
      expect(result[0].item.del).toContain(3);
      expect(result[0].item.res).toEqual([]);
    });

    it('should populate item.res array for resolved history items (not item.del)', () => {
      const historyItems = [
        createHistoryItem({
          flowId: 'resolved-item',
          pos: 5,
          sts: FlowEventStatus.Resolved,
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems);

      expect(result).toHaveLength(1);
      expect(result[0].item.res).toContain(5);
      expect(result[0].item.del).toEqual([]);
    });

    it('should handle mix of resolved and deleted history items', () => {
      const historyItems = [
        createHistoryItem({
          id: 'h1',
          flowId: 'item1',
          pos: 1,
          sts: FlowEventStatus.Resolved,
          due: new Date('2025-09-01'),
        }),
        createHistoryItem({
          id: 'h2',
          flowId: 'item2',
          pos: 2,
          sts: FlowEventStatus.Deleted,
          due: new Date('2025-09-02'),
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems);

      expect(result).toHaveLength(2);

      const resolvedEvent = result.find((e) => e.item.id === 'item1');
      const deletedEvent = result.find((e) => e.item.id === 'item2');

      expect(resolvedEvent?.sts).toBe(FlowEventStatus.Resolved);
      expect(resolvedEvent?.item.res).toContain(1);
      expect(resolvedEvent?.item.del).toEqual([]);

      expect(deletedEvent?.sts).toBe(FlowEventStatus.Deleted);
      expect(deletedEvent?.item.del).toContain(2);
      expect(deletedEvent?.item.res).toEqual([]);
    });
  });

  describe('mergeResolvedItemsIntoEvents - allHistoryLookup (cross-period payOn correction)', () => {
    // ===================
    // Cross-period payOn correction
    // ===================
    // When an event is moved (dragged) to a different period and then resolved:
    // 1. Change record stores new payOn date
    // 2. Event is resolved → history created with correct payOn
    // 3. Change record archived → FlowEventCalculator sets payOn = dueOn (wrong)
    // 4. History is filtered by period → history in different period not found
    // 5. Solution: allHistoryLookup spans all cached years to correct payOn

    it('should correct payOn from allHistoryLookup when resolved event has no matching period-filtered history', () => {
      // Event appears in September with payOn = dueOn (wrong, because change archived)
      // But history is in August (correct period after drag)
      const itemEvents = [
        createItemEvent({
          item: { id: 'item1' },
          pos: 0,
          sts: FlowEventStatus.Resolved, // Marked as resolved by FlowEventCalculator
          payOn: new Date('2025-09-15'), // Wrong - reverted to dueOn
          dueOn: new Date('2025-09-15'),
        }),
      ];

      // Period-filtered history is empty (history is in August, not September)
      const historyItems: HistoryItem[] = [];

      // But allHistoryLookup has the history from August with correct payOn
      const allHistoryLookup = new Map<string, HistoryItem>([
        [
          'item1_0',
          createHistoryItem({
            id: 'history-aug',
            flowId: 'item1',
            pos: 0,
            payOn: new Date('2025-08-20'), // Correct payOn after drag
            due: new Date('2025-09-15'),
          }),
        ],
      ]);

      const result = mergeResolvedItemsIntoEvents(
        itemEvents,
        historyItems,
        [],
        [],
        allHistoryLookup,
      );

      expect(result).toHaveLength(1);
      // payOn should be corrected from allHistoryLookup
      expect(result[0].payOn).toEqual(
        DateUtils.toDateAtNoon(new Date('2025-08-20')),
      );
      expect(result[0].fromHistory).toBe(true);
      expect(result[0].historyId).toBe('history-aug');
    });

    it('should correct payOn for deleted events from allHistoryLookup', () => {
      const itemEvents = [
        createItemEvent({
          item: { id: 'item1' },
          pos: 0,
          sts: FlowEventStatus.Deleted, // Deleted status
          payOn: new Date('2025-09-15'), // Wrong - reverted to dueOn
        }),
      ];

      const allHistoryLookup = new Map<string, HistoryItem>([
        [
          'item1_0',
          createHistoryItem({
            id: 'history-deleted',
            flowId: 'item1',
            pos: 0,
            sts: FlowEventStatus.Deleted,
            payOn: new Date('2025-08-10'), // Correct payOn
          }),
        ],
      ]);

      const result = mergeResolvedItemsIntoEvents(
        itemEvents,
        [],
        [],
        [],
        allHistoryLookup,
      );

      expect(result).toHaveLength(1);
      expect(result[0].payOn).toEqual(
        DateUtils.toDateAtNoon(new Date('2025-08-10')),
      );
      expect(result[0].fromHistory).toBe(true);
    });

    it('should NOT correct payOn for scheduled events from allHistoryLookup', () => {
      // Scheduled events should not be affected by allHistoryLookup
      const itemEvents = [
        createItemEvent({
          item: { id: 'item1' },
          pos: 0,
          sts: FlowEventStatus.Scheduled, // Still scheduled
          payOn: new Date('2025-09-15'),
        }),
      ];

      const allHistoryLookup = new Map<string, HistoryItem>([
        [
          'item1_0',
          createHistoryItem({
            id: 'history-wrong',
            flowId: 'item1',
            pos: 0,
            payOn: new Date('2025-08-20'),
          }),
        ],
      ]);

      const result = mergeResolvedItemsIntoEvents(
        itemEvents,
        [],
        [],
        [],
        allHistoryLookup,
      );

      expect(result).toHaveLength(1);
      // payOn should NOT be changed for scheduled events
      expect(result[0].payOn).toEqual(new Date('2025-09-15'));
      expect(result[0].fromHistory).toBeUndefined();
    });

    it('should prefer period-filtered history over allHistoryLookup', () => {
      // When history IS found in period-filtered list, use that (not allHistoryLookup)
      const itemEvents = [
        createItemEvent({
          item: { id: 'item1' },
          pos: 0,
          sts: FlowEventStatus.Scheduled,
          payOn: new Date('2025-09-15'),
          amt: 100,
        }),
      ];

      // Period-filtered history has the match
      const historyItems = [
        createHistoryItem({
          id: 'history-correct',
          flowId: 'item1',
          pos: 0,
          payOn: new Date('2025-09-18'),
          amt: 150,
        }),
      ];

      // allHistoryLookup also has data (but should be ignored)
      const allHistoryLookup = new Map<string, HistoryItem>([
        [
          'item1_0',
          createHistoryItem({
            id: 'history-ignored',
            flowId: 'item1',
            pos: 0,
            payOn: new Date('2025-08-01'),
            amt: 999,
          }),
        ],
      ]);

      const result = mergeResolvedItemsIntoEvents(
        itemEvents,
        historyItems,
        [],
        [],
        allHistoryLookup,
      );

      expect(result).toHaveLength(1);
      // Should use period-filtered history, not allHistoryLookup
      expect(result[0].payOn).toEqual(
        DateUtils.toDateAtNoon(new Date('2025-09-18')),
      );
      expect(result[0].amt).toBe(150);
      expect(result[0].historyId).toBe('history-correct');
    });

    it('should work when allHistoryLookup is undefined (original behavior)', () => {
      const itemEvents = [
        createItemEvent({
          item: { id: 'item1' },
          pos: 0,
          sts: FlowEventStatus.Resolved,
          payOn: new Date('2025-09-15'),
        }),
      ];

      // No period-filtered history, no allHistoryLookup
      const result = mergeResolvedItemsIntoEvents(
        itemEvents,
        [],
        [],
        [],
        undefined,
      );

      expect(result).toHaveLength(1);
      // Should keep original payOn
      expect(result[0].payOn).toEqual(new Date('2025-09-15'));
      expect(result[0].fromHistory).toBeUndefined();
    });

    it('should not modify event when allHistoryLookup entry has no payOn', () => {
      const itemEvents = [
        createItemEvent({
          item: { id: 'item1' },
          pos: 0,
          sts: FlowEventStatus.Resolved,
          payOn: new Date('2025-09-15'),
        }),
      ];

      // allHistoryLookup entry exists but has no payOn
      const allHistoryLookup = new Map<string, HistoryItem>([
        [
          'item1_0',
          createHistoryItem({
            id: 'history-no-payOn',
            flowId: 'item1',
            pos: 0,
            payOn: undefined as any,
          }),
        ],
      ]);

      const result = mergeResolvedItemsIntoEvents(
        itemEvents,
        [],
        [],
        [],
        allHistoryLookup,
      );

      expect(result).toHaveLength(1);
      // Should keep original payOn when history has no payOn
      expect(result[0].payOn).toEqual(new Date('2025-09-15'));
    });

    it('should handle multiple events with cross-period corrections', () => {
      const itemEvents = [
        createItemEvent({
          id: 'e1',
          item: { id: 'item1' },
          pos: 0,
          sts: FlowEventStatus.Resolved,
          payOn: new Date('2025-09-15'), // Wrong
        }),
        createItemEvent({
          id: 'e2',
          item: { id: 'item2' },
          pos: 0,
          sts: FlowEventStatus.Resolved,
          payOn: new Date('2025-09-20'), // Wrong
        }),
        createItemEvent({
          id: 'e3',
          item: { id: 'item3' },
          pos: 0,
          sts: FlowEventStatus.Scheduled, // Should not be corrected
          payOn: new Date('2025-09-25'),
        }),
      ];

      const allHistoryLookup = new Map<string, HistoryItem>([
        [
          'item1_0',
          createHistoryItem({
            id: 'h1',
            flowId: 'item1',
            pos: 0,
            payOn: new Date('2025-08-10'), // Correct
          }),
        ],
        [
          'item2_0',
          createHistoryItem({
            id: 'h2',
            flowId: 'item2',
            pos: 0,
            payOn: new Date('2025-08-15'), // Correct
          }),
        ],
        [
          'item3_0',
          createHistoryItem({
            id: 'h3',
            flowId: 'item3',
            pos: 0,
            payOn: new Date('2025-08-20'), // Should be ignored (scheduled event)
          }),
        ],
      ]);

      const result = mergeResolvedItemsIntoEvents(
        itemEvents,
        [],
        [],
        [],
        allHistoryLookup,
      );

      // Results are sorted by payOn date
      expect(result).toHaveLength(3);

      const item1Event = result.find((e) => e.item.id === 'item1');
      const item2Event = result.find((e) => e.item.id === 'item2');
      const item3Event = result.find((e) => e.item.id === 'item3');

      expect(item1Event?.payOn).toEqual(
        DateUtils.toDateAtNoon(new Date('2025-08-10')),
      );
      expect(item1Event?.fromHistory).toBe(true);

      expect(item2Event?.payOn).toEqual(
        DateUtils.toDateAtNoon(new Date('2025-08-15')),
      );
      expect(item2Event?.fromHistory).toBe(true);

      // Scheduled event should NOT be corrected
      expect(item3Event?.payOn).toEqual(new Date('2025-09-25'));
      expect(item3Event?.fromHistory).toBeUndefined();
    });
  });

  describe('filterScheduledEvents', () => {
    it('should filter out header events', () => {
      const events: GridFlowEvent[] = [
        { header: true, payOn: new Date('2025-01-15') } as GridFlowEvent,
        createItemEvent({ id: 'event1', item: {} }),
      ];

      const result = filterScheduledEvents(events);

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('event1');
    });

    it('should filter out resolved events', () => {
      const events: GridFlowEvent[] = [
        createItemEvent({
          id: 'scheduled',
          sts: FlowEventStatus.Scheduled,
          item: {},
        }),
        createItemEvent({
          id: 'resolved',
          sts: FlowEventStatus.Resolved,
          item: {},
        }),
      ];

      const result = filterScheduledEvents(events);

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('scheduled');
    });

    it('should filter out both headers and resolved events', () => {
      const events: GridFlowEvent[] = [
        { header: true, payOn: new Date('2025-01-15') } as GridFlowEvent,
        createItemEvent({
          id: 'scheduled',
          sts: FlowEventStatus.Scheduled,
          item: {},
        }),
        createItemEvent({
          id: 'resolved',
          sts: FlowEventStatus.Resolved,
          item: {},
        }),
        createItemEvent({ id: 'paid', sts: FlowEventStatus.Paid, item: {} }),
      ];

      const result = filterScheduledEvents(events);

      expect(result).toHaveLength(2);
      expect(result.map((e) => e.id)).toEqual(['scheduled', 'paid']);
    });

    it('should return empty array when all events are headers or resolved', () => {
      const events: GridFlowEvent[] = [
        { header: true, payOn: new Date('2025-01-15') } as GridFlowEvent,
        createItemEvent({
          id: 'resolved',
          sts: FlowEventStatus.Resolved,
          item: {},
        }),
      ];

      const result = filterScheduledEvents(events);

      expect(result).toHaveLength(0);
    });

    it('should return empty array for empty input', () => {
      const result = filterScheduledEvents([]);

      expect(result).toHaveLength(0);
    });

    it('should preserve event properties in filtered results', () => {
      const event = createItemEvent({
        id: 'test-event',
        nm: 'Test Name',
        amt: 500,
        sts: FlowEventStatus.Scheduled,
        item: { id: 'item1', nm: 'Test Item' },
      });

      const result = filterScheduledEvents([event]);

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('test-event');
      expect(result[0].nm).toBe('Test Name');
      expect(result[0].amt).toBe(500);
      expect(result[0].item.nm).toBe('Test Item');
    });
  });

  /**
   * Pin down the per-field contract for events overlaid with history. The
   * planner cell, the calendar tile, and every chart now read these
   * fields directly — if the merge layer sets them wrong, every view
   * downstream goes wrong with it.
   *
   * Resolved events:
   *   amt    = history.bgtAmt ?? history.amt    (budget reference)
   *   effAmt = history.amt                      (period-aggregation: actuals)
   *   remAmt = 0                                (nothing left to project)
   *   actAmt = history.amt                      (real balance impact)
   *   For a resolved event effAmt === actAmt by construction.
   */
  describe('Resolved-event amount fields (effAmt / remAmt / actAmt) on history-merged events', () => {
    it('matched event with history: effAmt = actAmt = history.amt; remAmt = 0', () => {
      // Tracking event $300 budget, $400 actuals (overspend) — resolved
      const event = createItemEvent({
        id: 'event-1',
        amt: 30000, // $300 budget
        effAmt: 30000,
        remAmt: 30000,
        actAmt: 30000,
        item: { id: 'item-1' },
      });
      const history = createHistoryItem({
        flowId: 'item-1',
        pos: 0,
        amt: 40000, // $400 actuals (sum of resolved txs)
        bgtAmt: 30000, // $300 budget
        sts: FlowEventStatus.Resolved,
      });

      const [merged] = mergeResolvedItemsIntoEvents([event], [history]);

      expect(merged.sts).toBe(FlowEventStatus.Resolved);
      expect(merged.amt).toBe(30000); // budget reference (bgtAmt)
      expect(merged.effAmt).toBe(40000); // period spending = actuals (overspend visible)
      expect(merged.remAmt).toBe(0); // nothing left to project
      expect(merged.actAmt).toBe(40000); // real balance impact = actuals
    });

    it('under-budget resolved event: effAmt = actAmt = actuals (NOT max of budget/actuals)', () => {
      // Regression guard. Earlier iterations of this branch used
      // `max(history.amt, history.bgtAmt)` for effAmt, which inflated
      // under-budget resolved events in spending charts ($30 actuals on
      // a $100 budget would show as $100). The contract is now actuals.
      const event = createItemEvent({
        id: 'event-1',
        amt: 10000,
        effAmt: 10000,
        remAmt: 10000,
        actAmt: 10000,
        item: { id: 'item-1' },
      });
      const history = createHistoryItem({
        flowId: 'item-1',
        pos: 0,
        amt: 3000, // $30 actuals — UNDER budget
        bgtAmt: 10000, // $100 budget
        sts: FlowEventStatus.Resolved,
      });

      const [merged] = mergeResolvedItemsIntoEvents([event], [history]);

      expect(merged.effAmt).toBe(3000); // actuals, NOT max($30, $100) = $100
      expect(merged.actAmt).toBe(3000);
      expect(merged.remAmt).toBe(0);
    });

    it('synthetic event from history (no matching calculated event): same field contract', () => {
      // When ALL positions of a schedule have resolved, the calculator
      // skips the schedule entirely. chartDataMerger's second pass adds
      // a fresh FlowEvent from each unmatched history item.
      const history = createHistoryItem({
        id: 'h-orphan',
        flowId: 'item-orphan',
        pos: 0,
        amt: 5000, // $50 actuals
        bgtAmt: 7500, // $75 budget
        sts: FlowEventStatus.Resolved,
      });

      const merged = mergeResolvedItemsIntoEvents([], [history]);

      expect(merged).toHaveLength(1);
      expect(merged[0].amt).toBe(7500); // bgtAmt — budget reference
      expect(merged[0].effAmt).toBe(5000); // history.amt — actuals
      expect(merged[0].remAmt).toBe(0);
      expect(merged[0].actAmt).toBe(5000);
      expect(merged[0].fromHistory).toBe(true);
    });

    it('synthetic event with no bgtAmt falls back to history.amt for the budget reference', () => {
      // Older history records may not have bgtAmt populated. The merge
      // layer falls back to history.amt for `amt` (budget reference)
      // while still using history.amt for effAmt/actAmt.
      const history = createHistoryItem({
        id: 'h-old',
        flowId: 'item-old',
        pos: 0,
        amt: 4200,
        bgtAmt: undefined,
        sts: FlowEventStatus.Resolved,
      });

      const merged = mergeResolvedItemsIntoEvents([], [history]);

      expect(merged).toHaveLength(1);
      expect(merged[0].amt).toBe(4200);
      expect(merged[0].effAmt).toBe(4200);
      expect(merged[0].remAmt).toBe(0);
      expect(merged[0].actAmt).toBe(4200);
    });

    it('unmatched calculated event (no history) preserves its calculator-set fields', () => {
      // The merge pass should leave non-resolved events alone. Their
      // effAmt/remAmt/actAmt/txTotal were already populated by
      // FlowEventCalculator.createEvent.
      const event = createItemEvent({
        id: 'event-unmatched',
        amt: 8000,
        effAmt: 8000,
        remAmt: 5000, // mid-period: some txs already inserted
        actAmt: 5000,
        txTotal: 3000,
        item: { id: 'item-unmatched' },
      });

      const [merged] = mergeResolvedItemsIntoEvents([event], []);

      expect(merged.amt).toBe(8000);
      expect(merged.effAmt).toBe(8000);
      expect(merged.remAmt).toBe(5000);
      expect(merged.actAmt).toBe(5000);
      expect(merged.txTotal).toBe(3000);
      expect(merged.fromHistory).toBeUndefined();
    });
  });
});
