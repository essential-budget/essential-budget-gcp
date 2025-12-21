import { describe, it, expect } from 'vitest';
import { mergeResolvedItemsIntoEvents } from './chartDataMerger';
import type {
  ItemEvent,
  HistoryItem,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { ItemEventStatus } from '@my-eb-app/shared/types/budget-tracker';

describe('chartDataMerger', () => {
  describe('mergeResolvedItemsIntoEvents', () => {
    it('should return original events when no history items', () => {
      const itemEvents: ItemEvent[] = [
        {
          header: false,
          id: '1',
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
          item: {
            id: 'item1',
            nm: 'Test Item',
            cat: 'cat1',
            category: {
              id: 'cat1',
              nm: 'Test Category',
              typ: 'E',
              bgt: '',
              upd: new Date().toISOString(),
            } as Category,
            bgt: 'budget1',
          } as any,
          totals: [],
          schedule: {} as any,
        },
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, []);
      expect(result).toEqual(itemEvents);
    });

    it('should update existing event with matching history', () => {
      const itemEvents: ItemEvent[] = [
        {
          header: false,
          id: '1',
          index: 0,
          schId: 'sch1',
          pos: 0,
          nm: 'Mortgage Payment',
          displayName: 'Mortgage Payment',
          sort: 0,
          amt: 2500,
          sts: ItemEventStatus.Scheduled,
          stsFormatted: 'Scheduled',
          dueOn: new Date('2025-09-01'),
          payOn: new Date('2025-09-01'),
          adj: 0,
          item: {
            id: 'item1',
            nm: 'Mortgage Payment',
            cat: 'cat1',
            category: {
              id: 'cat1',
              nm: 'Housing',
              typ: 'E',
              bgt: '',
              upd: new Date().toISOString(),
            } as Category,
            bgt: 'budget1',
          } as any,
          totals: [],
          schedule: {} as any,
        },
      ];

      const historyItems: HistoryItem[] = [
        {
          id: 'history1',
          itmId: 'item1',
          pos: 0,
          nm: 'Mortgage Payment',
          amt: 2850, // Different actual amount
          due: new Date('2025-09-01'),
          pd: new Date('2025-09-03'),
          catId: 'cat1',
          catNm: 'Housing',
          catTyp: 'E',
          actId: 'acc1',
          actNm: 'Checking',
          sts: ItemEventStatus.Resolved,
          bgtId: 'budget1',
          usrId: 'user1',
          dt: new Date('2025-09-03'),
          upd: new Date('2025-09-03').toISOString(),
        } as HistoryItem,
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result).toHaveLength(1);
      expect(result[0].amt).toBe(2850); // Should use history amount
      expect(result[0].sts).toBe(ItemEventStatus.Resolved);
    });

    it('should ADD new events for fully resolved events not in calculated events', () => {
      // This is the critical test case for Housing items
      const itemEvents: ItemEvent[] = [
        // Some other event, but NO Housing events because they were resolved
        {
          header: false,
          id: '1',
          index: 0,
          schId: 'sch1',
          pos: 0,
          nm: 'Groceries',
          displayName: 'Groceries',
          sort: 0,
          amt: 200,
          sts: ItemEventStatus.Scheduled,
          stsFormatted: 'Scheduled',
          dueOn: new Date('2025-09-05'),
          payOn: new Date('2025-09-05'),
          adj: 0,
          item: {
            id: 'item2',
            nm: 'Groceries',
            cat: 'cat2',
            category: {
              id: 'cat2',
              nm: 'Groceries',
              typ: 'E',
              bgt: '',
              upd: new Date().toISOString(),
            } as Category,
            bgt: 'budget1',
          } as any,
          totals: [],
          schedule: {} as any,
        },
      ];

      // Housing items that are fully resolved - NOT in itemEvents
      const historyItems: HistoryItem[] = [
        {
          id: 'history1',
          itmId: 'mortgage',
          pos: 0,
          nm: 'Mortgage Payment',
          amt: 2850,
          due: new Date('2025-09-01'),
          pd: new Date('2025-09-03'),
          catId: 'housing',
          catNm: 'Housing',
          catTyp: 'E',
          actId: 'acc1',
          actNm: 'Checking',
          sts: ItemEventStatus.Resolved,
          bgtId: 'budget1',
          usrId: 'user1',
          dt: new Date('2025-09-03'),
          upd: new Date('2025-09-03').toISOString(),
        } as HistoryItem,
        {
          id: 'history2',
          itmId: 'hoa',
          pos: 0,
          nm: 'HOA Fees',
          amt: 250,
          due: new Date('2025-09-01'),
          pd: new Date('2025-09-03'),
          catId: 'housing',
          catNm: 'Housing',
          catTyp: 'E',
          actId: 'acc1',
          actNm: 'Checking',
          sts: ItemEventStatus.Resolved,
          bgtId: 'budget1',
          usrId: 'user1',
          dt: new Date('2025-09-03'),
          upd: new Date('2025-09-03').toISOString(),
        } as HistoryItem,
      ];

      const categories: Category[] = [
        {
          id: 'cat2',
          nm: 'Groceries',
          typ: 'E',
          bgt: '',
          sort: 100,
          upd: new Date().toISOString(),
        },
        // Note: Housing category is NOT in current categories (deleted)
      ];

      const result = mergeResolvedItemsIntoEvents(
        itemEvents,
        historyItems,
        [],
        categories,
      );

      // Should have original grocery event PLUS the two new Housing events
      expect(result).toHaveLength(3);

      // Find the added Housing events
      const mortgageEvent = result.find((e) => e.nm === 'Mortgage Payment');
      const hoaEvent = result.find((e) => e.nm === 'HOA Fees');

      expect(mortgageEvent).toBeDefined();
      expect(mortgageEvent?.amt).toBe(2850);
      expect(mortgageEvent?.sts).toBe(ItemEventStatus.Resolved);
      expect(mortgageEvent?.item.category?.nm).toBe('Housing');
      expect(mortgageEvent?.item.category?.typ).toBe('E');

      expect(hoaEvent).toBeDefined();
      expect(hoaEvent?.amt).toBe(250);
      expect(hoaEvent?.sts).toBe(ItemEventStatus.Resolved);
      expect(hoaEvent?.item.category?.nm).toBe('Housing');
      expect(hoaEvent?.item.category?.typ).toBe('E');

      // Events should be sorted by date
      expect(result[0].nm).toBe('Mortgage Payment'); // Sep 1
      expect(result[1].nm).toBe('HOA Fees'); // Sep 1
      expect(result[2].nm).toBe('Groceries'); // Sep 5
    });

    it('should handle deleted categories by creating placeholder category data', () => {
      const itemEvents: ItemEvent[] = [];

      const historyItems: HistoryItem[] = [
        {
          id: 'history1',
          itmId: 'item1',
          pos: 0,
          nm: 'Old Category Item',
          amt: 100,
          due: new Date('2025-09-01'),
          catId: 'deleted-cat',
          catNm: 'Deleted Category',
          catTyp: 'E',
          // palIdx/isInc/isSub used for dynamic color resolution (clr is deprecated)
          palIdx: 0,
          isInc: false,
          isSub: false,
          icn: 'home',
          sts: ItemEventStatus.Resolved,
          bgtId: 'budget1',
          usrId: 'user1',
          dt: new Date('2025-09-01'),
          upd: new Date('2025-09-01').toISOString(),
        } as HistoryItem,
      ];

      const categories: Category[] = [
        // Deleted Category is NOT here
      ];

      const result = mergeResolvedItemsIntoEvents(
        itemEvents,
        historyItems,
        [],
        categories,
      );

      expect(result).toHaveLength(1);
      const event = result[0];

      // Should create placeholder category from history data
      // Note: clr is no longer stored - colors are computed dynamically from theme palette
      expect(event.item.category).toBeDefined();
      expect(event.item.category?.nm).toBe('Deleted Category');
      expect(event.item.category?.typ).toBe('E');
      expect(event.item.category?.icn).toBe('home');
    });

    it('should handle mix of updated and new events', () => {
      const itemEvents: ItemEvent[] = [
        {
          header: false,
          id: '1',
          index: 0,
          schId: 'sch1',
          pos: 0,
          nm: 'Scheduled Event',
          displayName: 'Scheduled Event',
          sort: 0,
          amt: 100,
          sts: ItemEventStatus.Scheduled,
          stsFormatted: 'Scheduled',
          dueOn: new Date('2025-09-02'),
          payOn: new Date('2025-09-02'),
          adj: 0,
          item: {
            id: 'item1',
            nm: 'Scheduled Event',
            cat: 'cat1',
            category: {
              id: 'cat1',
              nm: 'Category 1',
              typ: 'E',
              bgt: '',
              upd: new Date().toISOString(),
            } as Category,
            bgt: 'budget1',
          } as any,
          totals: [],
          schedule: {} as any,
        },
      ];

      const historyItems: HistoryItem[] = [
        // Matches existing event
        {
          id: 'history1',
          itmId: 'item1',
          pos: 0,
          nm: 'Scheduled Event',
          amt: 110, // Different amount
          due: new Date('2025-09-02'),
          catId: 'cat1',
          catNm: 'Category 1',
          catTyp: 'E',
          sts: ItemEventStatus.Resolved,
          bgtId: 'budget1',
          usrId: 'user1',
          dt: new Date('2025-09-02'),
          upd: new Date('2025-09-02').toISOString(),
        } as HistoryItem,
        // New resolved event not in events
        {
          id: 'history2',
          itmId: 'item2',
          pos: 0,
          nm: 'Fully Resolved Event',
          amt: 200,
          due: new Date('2025-09-01'),
          catId: 'cat2',
          catNm: 'Category 2',
          catTyp: 'E',
          sts: ItemEventStatus.Resolved,
          bgtId: 'budget1',
          usrId: 'user1',
          dt: new Date('2025-09-01'),
          upd: new Date('2025-09-01').toISOString(),
        } as HistoryItem,
      ];

      const result = mergeResolvedItemsIntoEvents(itemEvents, historyItems);

      expect(result).toHaveLength(2);

      // Should be sorted by date
      expect(result[0].nm).toBe('Fully Resolved Event'); // Sep 1
      expect(result[0].amt).toBe(200);

      expect(result[1].nm).toBe('Scheduled Event'); // Sep 2
      expect(result[1].amt).toBe(110); // Updated amount from history
    });
  });
});
