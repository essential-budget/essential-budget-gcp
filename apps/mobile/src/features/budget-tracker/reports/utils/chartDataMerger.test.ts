import { describe, it, expect } from 'vitest';
import { mergeResolvedItemsIntoEvents, shouldQueryHistory, normalizeDateRange } from './chartDataMerger';
import type {
  ItemEvent,
  HistoryItem,
  Category,
  Account,
} from '@my-eb-app/shared/types/budget-tracker';
import { ItemEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';

// Helper to create a minimal ItemEvent for testing
function createItemEvent(overrides: Partial<ItemEvent> & { item: Partial<ItemEvent['item']> }): ItemEvent {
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
    sts: ItemEventStatus.Scheduled,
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
    itmId: 'item1',
    pos: 0,
    nm: 'Test Item',
    amt: 100,
    due: new Date('2025-09-01'),
    catId: 'cat1',
    catNm: 'Test Category',
    catTyp: 'E',
    sts: ItemEventStatus.Resolved,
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
          sts: ItemEventStatus.Scheduled,
        }),
      ];

      const historyItems = [
        createHistoryItem({
          itmId: 'item1',
          pos: 0,
          amt: 150, // Different amount
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result).toHaveLength(1);
      expect(result[0].amt).toBe(150);
      expect(result[0].sts).toBe(ItemEventStatus.Resolved);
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
          itmId: 'item1',
          pos: 0,
          payOn: new Date('2025-09-05'), // Effective/displayed date changed
          pd: new Date('2025-09-05'), // Paid date (separate from payOn)
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      // payOn is normalized to local noon for consistent period boundary comparison
      expect(result[0].payOn).toEqual(DateUtils.toDateAtNoon(new Date('2025-09-05')));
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
          itmId: 'item1',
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
        createItemEvent({ item: { id: 'item1' }, pos: 1, amt: 200, id: 'event-2' }),
      ];

      const historyItems = [
        createHistoryItem({ itmId: 'item1', pos: 1, amt: 250 }), // Only matches pos: 1
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result).toHaveLength(2);
      expect(result.find(e => e.pos === 0)?.amt).toBe(100); // Unchanged
      expect(result.find(e => e.pos === 1)?.amt).toBe(250); // Updated
    });

    // ===================
    // Adding new events from history
    // ===================
    // When ItemEventGenerator skips a position (because it's in item.res or item.del),
    // the history item has no matching calculated event and is added as a new event.
    // Note: The API (getResolvedForDateRange) only returns resolved items - deleted
    // history items are never fetched, so we only test resolved items here.

    it('should ADD new events for history items not matching any calculated events', () => {
      const itemEvents: ItemEvent[] = [];

      const historyItems = [
        createHistoryItem({
          id: 'history1',
          itmId: 'orphan-item',
          nm: 'Orphan Event',
          amt: 500,
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result).toHaveLength(1);
      expect(result[0].nm).toBe('Orphan Event');
      expect(result[0].amt).toBe(500);
      expect(result[0].sts).toBe(ItemEventStatus.Resolved);
      expect(result[0].fromHistory).toBe(true);
    });

    it('should handle mix of updated and new events', () => {
      const itemEvents = [
        createItemEvent({ item: { id: 'item1' }, pos: 0, amt: 100 }),
      ];

      const historyItems = [
        createHistoryItem({ itmId: 'item1', pos: 0, amt: 150 }), // Updates existing
        createHistoryItem({ itmId: 'item2', pos: 0, amt: 200, id: 'history2' }), // Adds new
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result).toHaveLength(2);
      expect(result.find(e => e.item.id === 'item1')?.amt).toBe(150);
      expect(result.find(e => e.item.id === 'item2')?.amt).toBe(200);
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
          itmId: 'item2',
          id: 'history2',
          due: new Date('2025-09-01'),
        }),
        createHistoryItem({
          itmId: 'item3',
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
          itmId: 'item-a', // 'item-a' < 'item-b' alphabetically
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

      const result = mergeResolvedItemsIntoEvents([], historyItems, [], categories);

      // Should use the current category from lookup, not history data
      expect(result[0].item.category?.id).toBe('cat1');
      expect(result[0].item.category?.nm).toBe('Groceries');
      expect(result[0].item.category?.typ).toBe('E');
    });

    it('should fall back to name+type lookup when ID not found', () => {
      const categories: Category[] = [
        { id: 'new-cat-id', nm: 'Groceries', typ: 'E', bgt: '', upd: '', sort: 0 },
      ];

      const historyItems = [
        createHistoryItem({
          catId: 'old-cat-id', // ID doesn't match
          catNm: 'Groceries',
          catTyp: 'E', // But name+type matches
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems, [], categories);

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
        { id: 'acc1', nm: 'Checking', bal: 1000, bgt: '', des: '', sort: 0, typ: 'checking', upd: '' },
      ];

      const itemEvents = [
        createItemEvent({ item: { id: 'item1' } }),
      ];

      const historyItems = [
        createHistoryItem({
          itmId: 'item1',
          actId: 'acc1',
          actNm: 'Old Account Name',
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems, accounts, []);

      expect(result[0].item.account?.id).toBe('acc1');
      expect(result[0].item.account?.nm).toBe('Checking'); // Uses current name
    });

    it('should create placeholder account when not found', () => {
      const itemEvents = [
        createItemEvent({ item: { id: 'item1' } }),
      ];

      const historyItems = [
        createHistoryItem({
          itmId: 'item1',
          actId: 'deleted-acc',
          actNm: 'Deleted Account',
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems, [], []);

      expect(result[0].item.account?.id).toBe('deleted-acc');
      expect(result[0].item.account?.nm).toBe('Deleted Account');
    });

    it('should use "Deleted Account" when actNm is missing for deleted account', () => {
      const itemEvents = [
        createItemEvent({ item: { id: 'item1' } }),
      ];

      const historyItems = [
        createHistoryItem({
          itmId: 'item1',
          actId: 'deleted-acc',
          actNm: undefined,
        }),
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems, [], []);

      expect(result[0].item.account?.nm).toBe('Deleted Account');
    });

    // ===================
    // New events - account handling
    // ===================

    it('should find existing account for new events from history', () => {
      const accounts: Account[] = [
        { id: 'acc1', nm: 'Checking', bal: 1000, bgt: '', des: '', sort: 0, typ: 'checking', upd: '' },
      ];

      const historyItems = [
        createHistoryItem({
          itmId: 'new-item',
          actId: 'acc1',
          actNm: 'Old Name',
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems, accounts, []);

      expect(result[0].item.account?.id).toBe('acc1');
      expect(result[0].item.account?.nm).toBe('Checking');
    });

    it('should create placeholder account for new events when not found', () => {
      const historyItems = [
        createHistoryItem({
          itmId: 'new-item',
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
          itmId: 'new-item',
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
      const historyItems = [createHistoryItem({ itmId: 'item1', pos: 0 })];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result[0].fromHistory).toBe(true);
    });

    it('should set fromHistory flag on new events from history', () => {
      const historyItems = [createHistoryItem({ itmId: 'new-item' })];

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
          itmId: 'item1',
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
          itmId: 'new-item',
          due: new Date('2025-09-01'),
          pd: undefined,
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems);

      // payOn is normalized to local noon for consistent period boundary comparison
      expect(result[0].payOn).toEqual(DateUtils.toDateAtNoon(new Date('2025-09-01')));
    });

    it('should use payOn for new events when payOn is provided', () => {
      const historyItems = [
        createHistoryItem({
          itmId: 'new-item',
          due: new Date('2025-09-01'),
          payOn: new Date('2025-09-05'), // Effective/displayed date
          pd: new Date('2025-09-05'), // Paid date (separate from payOn)
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems);

      // payOn is normalized to local noon for consistent period boundary comparison
      expect(result[0].payOn).toEqual(DateUtils.toDateAtNoon(new Date('2025-09-05')));
    });

    it('should handle history item with schId', () => {
      const historyItems = [
        createHistoryItem({
          itmId: 'new-item',
          schId: 'schedule-123',
        }),
      ];

      const result = mergeResolvedItemsIntoEvents([], historyItems);

      expect(result[0].schId).toBe('schedule-123');
    });

    it('should handle history item without schId (legacy records)', () => {
      const historyItems = [
        createHistoryItem({
          itmId: 'new-item',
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
});
