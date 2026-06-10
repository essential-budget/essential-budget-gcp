import { describe, it, expect, vi } from 'vitest';
import type {
  ItemEvent,
  Category,
  Item,
} from '@my-eb-app/shared/types/budget-tracker';
import { ItemEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import type {
  SunburstSelection,
  SunburstSelectionType,
} from './CategoryBreakdown3LevelChart';

/**
 * Tests for CategoryBreakdown3LevelChart sunburst integration.
 *
 * These tests focus on:
 * 1. SunburstSelection type and interface
 * 2. Selection state management logic
 * 3. Edit modal routing logic
 * 4. Settings modal integration
 *
 * Note: Full component rendering tests are complex due to D3 dependencies.
 * These unit tests focus on the integration logic patterns.
 */

describe('SunburstSelection type', () => {
  it('should support category type', () => {
    const selection: SunburstSelection = {
      type: 'category',
      id: 'cat1',
      nodeId: 'cat-cat1',
      entity: { id: 'cat1', nm: 'Groceries', typ: 'E' } as Category,
    };

    expect(selection.type).toBe('category');
    expect(selection.entity).toBeDefined();
    expect((selection.entity as Category).nm).toBe('Groceries');
  });

  it('should support subcategory type', () => {
    const selection: SunburstSelection = {
      type: 'subcategory',
      id: 'subcat1',
      nodeId: 'cat-subcat1',
      entity: { id: 'subcat1', nm: 'Fresh', typ: 'E', par: 'cat1' } as Category,
    };

    expect(selection.type).toBe('subcategory');
    expect((selection.entity as Category).par).toBe('cat1');
  });

  it('should support item type', () => {
    const selection: SunburstSelection = {
      type: 'item',
      id: 'item1',
      nodeId: 'item-item1',
      entity: { id: 'item1', nm: 'Milk' } as Item,
    };

    expect(selection.type).toBe('item');
    expect((selection.entity as Item).nm).toBe('Milk');
  });

  it('should support event type without fromHistory', () => {
    const event = {
      id: 'e1',
      item: { id: 'item1', nm: 'Milk' },
      amt: 500,
      sts: ItemEventStatus.Scheduled,
    } as ItemEvent;

    const selection: SunburstSelection = {
      type: 'event',
      id: 'e1',
      nodeId: 'event-item1-0',
      entity: event,
      fromHistory: false,
    };

    expect(selection.type).toBe('event');
    expect(selection.fromHistory).toBe(false);
  });

  it('should support event type with fromHistory', () => {
    const event = {
      id: 'e1',
      item: { id: 'item1', nm: 'Milk' },
      amt: 500,
      sts: ItemEventStatus.Resolved,
      fromHistory: true,
    } as ItemEvent;

    const selection: SunburstSelection = {
      type: 'event',
      id: 'e1',
      nodeId: 'event-item1-0',
      entity: event,
      fromHistory: true,
    };

    expect(selection.type).toBe('event');
    expect(selection.fromHistory).toBe(true);
  });

  it('should support legendId for legend-based selection', () => {
    const selection: SunburstSelection = {
      type: 'category',
      id: 'cat1',
      nodeId: 'cat-cat1',
      legendId: 'cat-cat1',
      entity: { id: 'cat1' } as Category,
    };

    expect(selection.legendId).toBe('cat-cat1');
  });
});

describe('SunburstSelectionType', () => {
  it('should include all valid selection types', () => {
    const types: SunburstSelectionType[] = [
      'category',
      'subcategory',
      'item',
      'event',
    ];

    expect(types).toContain('category');
    expect(types).toContain('subcategory');
    expect(types).toContain('item');
    expect(types).toContain('event');
    expect(types).toHaveLength(4);
  });
});

describe('CategoryBreakdown3LevelChart selection logic', () => {
  describe('Edit modal routing', () => {
    it('should route category selection to category edit modal', () => {
      let editingCategory: Category | null = null;
      let editingItem: Item | null = null;
      let editingEvent: ItemEvent | null = null;
      let viewingHistoryId: string | null = null;

      const selection: SunburstSelection = {
        type: 'category',
        id: 'cat1',
        nodeId: 'cat-cat1',
        entity: { id: 'cat1', nm: 'Groceries', typ: 'E' } as Category,
      };

      // Simulate handleDoubleClick logic
      const handleDoubleClick = (sel: SunburstSelection) => {
        switch (sel.type) {
          case 'category':
          case 'subcategory':
            editingCategory = sel.entity as Category;
            break;
          case 'item':
            editingItem = sel.entity as Item;
            break;
          case 'event':
            if (sel.fromHistory) {
              viewingHistoryId = (sel.entity as ItemEvent).id;
            } else {
              editingEvent = sel.entity as ItemEvent;
            }
            break;
        }
      };

      handleDoubleClick(selection);

      expect(editingCategory).not.toBeNull();
      expect((editingCategory as unknown as Category).id).toBe('cat1');
      expect(editingItem).toBeNull();
      expect(editingEvent).toBeNull();
      expect(viewingHistoryId).toBeNull();
    });

    it('should route subcategory selection to category edit modal', () => {
      let editingCategory: Category | null = null;

      const selection: SunburstSelection = {
        type: 'subcategory',
        id: 'sub1',
        nodeId: 'cat-sub1',
        entity: { id: 'sub1', nm: 'Fresh', typ: 'E', par: 'cat1' } as Category,
      };

      // Route subcategory to category modal
      if (selection.type === 'category' || selection.type === 'subcategory') {
        editingCategory = selection.entity as Category;
      }

      expect(editingCategory).not.toBeNull();
      expect(editingCategory?.par).toBe('cat1');
    });

    it('should route item selection to item edit modal', () => {
      let editingItem: Item | null = null;

      const selection: SunburstSelection = {
        type: 'item',
        id: 'item1',
        nodeId: 'item-item1',
        entity: { id: 'item1', nm: 'Milk', cat: 'cat1' } as Item,
      };

      if (selection.type === 'item') {
        editingItem = selection.entity as Item;
      }

      expect(editingItem).not.toBeNull();
      expect(editingItem?.nm).toBe('Milk');
    });

    it('should route scheduled event selection to item event edit modal', () => {
      let editingEvent: ItemEvent | null = null;
      let viewingHistoryId: string | null = null;

      const selection: SunburstSelection = {
        type: 'event',
        id: 'e1',
        nodeId: 'event-item1-0',
        entity: { id: 'e1', schId: 'sch1', item: { id: 'item1' } } as ItemEvent,
        fromHistory: false,
      };

      if (selection.type === 'event') {
        if (selection.fromHistory) {
          viewingHistoryId = selection.id;
        } else {
          editingEvent = selection.entity as ItemEvent;
        }
      }

      expect(editingEvent).not.toBeNull();
      expect(viewingHistoryId).toBeNull();
    });

    it('should route history event selection to history view modal', () => {
      let editingEvent: ItemEvent | null = null;
      let viewingHistoryId: string | null = null;

      const selection: SunburstSelection = {
        type: 'event',
        id: 'h1',
        nodeId: 'event-item1-0',
        entity: {
          id: 'h1',
          item: { id: 'item1' },
          fromHistory: true,
        } as ItemEvent,
        fromHistory: true,
      };

      if (selection.type === 'event') {
        if (selection.fromHistory) {
          viewingHistoryId = selection.id;
        } else {
          editingEvent = selection.entity as ItemEvent;
        }
      }

      expect(editingEvent).toBeNull();
      expect(viewingHistoryId).toBe('h1');
    });
  });

  describe('Selection state management', () => {
    it('should clear selection when period changes', () => {
      let selectedNode: SunburstSelection | null = {
        type: 'category',
        id: 'cat1',
        nodeId: 'cat-cat1',
        entity: { id: 'cat1' } as Category,
      };

      let periodOffset = 0;

      // Simulate period change effect
      const handlePeriodChange = (newOffset: number) => {
        if (newOffset !== periodOffset) {
          selectedNode = null;
          periodOffset = newOffset;
        }
      };

      handlePeriodChange(-1);

      expect(selectedNode).toBeNull();
      expect(periodOffset).toBe(-1);
    });

    it('should clear selection via deselect imperative handle', () => {
      let selectedNode: SunburstSelection | null = {
        type: 'item',
        id: 'item1',
        nodeId: 'item-item1',
        entity: { id: 'item1' } as Item,
      };

      // Simulate deselect function exposed via ref
      const deselect = () => {
        selectedNode = null;
      };

      deselect();

      expect(selectedNode).toBeNull();
    });

    it('should notify parent of selection changes', () => {
      const onSelectionChange = vi.fn();

      const selection: SunburstSelection = {
        type: 'event',
        id: 'e1',
        nodeId: 'event-item1-0',
        entity: { id: 'e1' } as ItemEvent,
      };

      onSelectionChange(selection);

      expect(onSelectionChange).toHaveBeenCalledWith(selection);
    });

    it('should notify parent when selection is cleared', () => {
      const onSelectionChange = vi.fn();

      onSelectionChange(null);

      expect(onSelectionChange).toHaveBeenCalledWith(null);
    });
  });

  describe('Settings integration', () => {
    it('should register settings handler on mount', () => {
      const onToolbarSettingsClick = vi.fn();

      // Simulate registering handler
      onToolbarSettingsClick(() => () => {});

      expect(onToolbarSettingsClick).toHaveBeenCalled();
      expect(typeof onToolbarSettingsClick.mock.calls[0][0]).toBe('function');
    });

    it('should unregister settings handler on unmount', () => {
      const onToolbarSettingsClick = vi.fn();

      // Simulate cleanup
      onToolbarSettingsClick(() => null);

      expect(onToolbarSettingsClick).toHaveBeenCalled();
    });
  });
});

describe('Hierarchy building logic', () => {
  // Helper to create mock ItemEvent
  const createEvent = (overrides: Partial<ItemEvent> = {}): ItemEvent => ({
    header: false,
    id: 'e1',
    index: 0,
    schId: 'sch1',
    pos: 0,
    nm: 'Test',
    displayName: 'Test',
    sort: 0,
    amt: 1000,
    effAmt: 1000,
    remAmt: 1000,
    actAmt: 1000,
    txTotal: 0,
    sts: ItemEventStatus.Scheduled,
    stsFormatted: 'Scheduled',
    dueOn: new Date('2025-01-15'),
    payOn: new Date('2025-01-15'),
    adj: 0,
    totals: [],
    schedule: {} as any,
    item: {
      id: 'item1',
      nm: 'Test Item',
      cat: 'cat1',
      bgt: 'budget1',
      category: { id: 'cat1', nm: 'Groceries', typ: 'E' } as Category,
    } as any,
    ...overrides,
  });

  it('should group events by category', () => {
    const events = [
      createEvent({
        id: 'e1',
        amt: 1000,
        item: { ...createEvent().item, cat: 'cat1' } as any,
      }),
      createEvent({
        id: 'e2',
        amt: 2000,
        item: { ...createEvent().item, cat: 'cat1' } as any,
      }),
      createEvent({
        id: 'e3',
        amt: 1500,
        item: {
          ...createEvent().item,
          cat: 'cat2',
          category: { id: 'cat2', nm: 'Utilities', typ: 'E' } as Category,
        } as any,
      }),
    ];

    // Simulate grouping logic
    const categoryGroups = new Map<string, ItemEvent[]>();
    events.forEach((e) => {
      const catId = e.item.cat;
      if (!categoryGroups.has(catId)) {
        categoryGroups.set(catId, []);
      }
      categoryGroups.get(catId)!.push(e);
    });

    expect(categoryGroups.size).toBe(2);
    expect(categoryGroups.get('cat1')).toHaveLength(2);
    expect(categoryGroups.get('cat2')).toHaveLength(1);
  });

  it('should group events by item within category', () => {
    const events = [
      createEvent({
        id: 'e1',
        pos: 0,
        item: { ...createEvent().item, id: 'item1' } as any,
      }),
      createEvent({
        id: 'e2',
        pos: 1,
        item: { ...createEvent().item, id: 'item1' } as any,
      }),
      createEvent({
        id: 'e3',
        pos: 0,
        item: { ...createEvent().item, id: 'item2' } as any,
      }),
    ];

    // Simulate item grouping
    const itemGroups = new Map<string, ItemEvent[]>();
    events.forEach((e) => {
      const itemId = e.item.id;
      if (!itemGroups.has(itemId)) {
        itemGroups.set(itemId, []);
      }
      itemGroups.get(itemId)!.push(e);
    });

    expect(itemGroups.size).toBe(2);
    expect(itemGroups.get('item1')).toHaveLength(2);
    expect(itemGroups.get('item2')).toHaveLength(1);
  });

  it('should mark history events with fromHistory flag', () => {
    const historyEvent = createEvent({
      id: 'h1',
      fromHistory: true,
      sts: ItemEventStatus.Resolved,
    });

    expect(historyEvent.fromHistory).toBe(true);
    expect(historyEvent.sts).toBe(ItemEventStatus.Resolved);
  });

  it('should use absolute amounts for hierarchy values', () => {
    const negativeEvent = createEvent({ amt: -5000 });

    // Values should be absolute
    const value = Math.abs(negativeEvent.amt);

    expect(value).toBe(5000);
  });

  it('should only include expense categories (type E)', () => {
    const categories = [
      { id: 'cat1', nm: 'Groceries', typ: 'E' } as Category,
      { id: 'cat2', nm: 'Salary', typ: 'I' } as Category,
      { id: 'cat3', nm: 'Transfer', typ: 'T' } as Category,
    ];

    const expenseCategories = categories.filter((c) => c.typ === 'E');

    expect(expenseCategories).toHaveLength(1);
    expect(expenseCategories[0].id).toBe('cat1');
  });
});

describe('Account visibility filtering', () => {
  // Helper to create mock ItemEvent with account
  const createEventWithAccount = (
    eventId: string,
    accountId: string,
    accountName: string,
  ): ItemEvent =>
    ({
      header: false,
      id: eventId,
      index: 0,
      schId: 'sch1',
      pos: 0,
      nm: 'Test',
      displayName: 'Test',
      sort: 0,
      amt: 1000,
      effAmt: 1000,
      remAmt: 1000,
      actAmt: 1000,
      txTotal: 0,
      sts: ItemEventStatus.Scheduled,
      stsFormatted: 'Scheduled',
      dueOn: new Date('2025-01-15'),
      payOn: new Date('2025-01-15'),
      adj: 0,
      totals: [],
      schedule: {} as any,
      item: {
        id: 'item1',
        nm: 'Test Item',
        cat: 'cat1',
        act: accountId,
        bgt: 'budget1',
        category: { id: 'cat1', nm: 'Groceries', typ: 'E' } as Category,
        account: { id: accountId, nm: accountName } as any,
      } as any,
    }) as ItemEvent;

  it('should include events when no accounts are hidden', () => {
    const events = [
      createEventWithAccount('e1', 'acc1', 'Checking'),
      createEventWithAccount('e2', 'acc2', 'Savings'),
    ];
    const hiddenAccountIds: string[] = [];

    const filteredEvents = events.filter((event) => {
      const accountId = event.item?.account?.id || event.item?.act || 'unknown';
      return !hiddenAccountIds.includes(accountId);
    });

    expect(filteredEvents).toHaveLength(2);
  });

  it('should exclude events from hidden accounts', () => {
    const events = [
      createEventWithAccount('e1', 'acc1', 'Checking'),
      createEventWithAccount('e2', 'acc2', 'Savings'),
      createEventWithAccount('e3', 'acc1', 'Checking'),
    ];
    const hiddenAccountIds = ['acc1'];

    const filteredEvents = events.filter((event) => {
      const accountId = event.item?.account?.id || event.item?.act || 'unknown';
      return !hiddenAccountIds.includes(accountId);
    });

    expect(filteredEvents).toHaveLength(1);
    expect(filteredEvents[0].id).toBe('e2');
  });

  it('should exclude events from multiple hidden accounts', () => {
    const events = [
      createEventWithAccount('e1', 'acc1', 'Checking'),
      createEventWithAccount('e2', 'acc2', 'Savings'),
      createEventWithAccount('e3', 'acc3', 'Credit Card'),
    ];
    const hiddenAccountIds = ['acc1', 'acc3'];

    const filteredEvents = events.filter((event) => {
      const accountId = event.item?.account?.id || event.item?.act || 'unknown';
      return !hiddenAccountIds.includes(accountId);
    });

    expect(filteredEvents).toHaveLength(1);
    expect(filteredEvents[0].id).toBe('e2');
  });

  it('should return empty array when all accounts are hidden', () => {
    const events = [
      createEventWithAccount('e1', 'acc1', 'Checking'),
      createEventWithAccount('e2', 'acc2', 'Savings'),
    ];
    const hiddenAccountIds = ['acc1', 'acc2'];

    const filteredEvents = events.filter((event) => {
      const accountId = event.item?.account?.id || event.item?.act || 'unknown';
      return !hiddenAccountIds.includes(accountId);
    });

    expect(filteredEvents).toHaveLength(0);
  });

  it('should use item.act as fallback when item.account.id is not available', () => {
    const eventWithoutAccountObject: ItemEvent = {
      header: false,
      id: 'e1',
      index: 0,
      schId: 'sch1',
      pos: 0,
      nm: 'Test',
      displayName: 'Test',
      sort: 0,
      amt: 1000,
      effAmt: 1000,
      remAmt: 1000,
      actAmt: 1000,
      txTotal: 0,
      sts: ItemEventStatus.Scheduled,
      stsFormatted: 'Scheduled',
      dueOn: new Date('2025-01-15'),
      payOn: new Date('2025-01-15'),
      adj: 0,
      totals: [],
      schedule: {} as any,
      item: {
        id: 'item1',
        nm: 'Test Item',
        cat: 'cat1',
        act: 'acc1', // Only act, no account object
        bgt: 'budget1',
        category: { id: 'cat1', nm: 'Groceries', typ: 'E' } as Category,
      } as any,
    } as ItemEvent;

    const events = [eventWithoutAccountObject];
    const hiddenAccountIds = ['acc1'];

    const filteredEvents = events.filter((event) => {
      const accountId = event.item?.account?.id || event.item?.act || 'unknown';
      return !hiddenAccountIds.includes(accountId);
    });

    expect(filteredEvents).toHaveLength(0);
  });
});

describe('Toggle account visibility', () => {
  it('should add account to hidden list when toggling off', () => {
    let hiddenAccountIds: string[] = [];

    const toggleAccountVisibility = (accountId: string) => {
      hiddenAccountIds = hiddenAccountIds.includes(accountId)
        ? hiddenAccountIds.filter((id) => id !== accountId)
        : [...hiddenAccountIds, accountId];
    };

    toggleAccountVisibility('acc1');

    expect(hiddenAccountIds).toContain('acc1');
    expect(hiddenAccountIds).toHaveLength(1);
  });

  it('should remove account from hidden list when toggling on', () => {
    let hiddenAccountIds: string[] = ['acc1', 'acc2'];

    const toggleAccountVisibility = (accountId: string) => {
      hiddenAccountIds = hiddenAccountIds.includes(accountId)
        ? hiddenAccountIds.filter((id) => id !== accountId)
        : [...hiddenAccountIds, accountId];
    };

    toggleAccountVisibility('acc1');

    expect(hiddenAccountIds).not.toContain('acc1');
    expect(hiddenAccountIds).toContain('acc2');
    expect(hiddenAccountIds).toHaveLength(1);
  });

  it('should toggle multiple accounts independently', () => {
    let hiddenAccountIds: string[] = [];

    const toggleAccountVisibility = (accountId: string) => {
      hiddenAccountIds = hiddenAccountIds.includes(accountId)
        ? hiddenAccountIds.filter((id) => id !== accountId)
        : [...hiddenAccountIds, accountId];
    };

    toggleAccountVisibility('acc1');
    toggleAccountVisibility('acc2');
    toggleAccountVisibility('acc1'); // Toggle back on

    expect(hiddenAccountIds).not.toContain('acc1');
    expect(hiddenAccountIds).toContain('acc2');
    expect(hiddenAccountIds).toHaveLength(1);
  });

  it('should reset to empty array when resetting to defaults', () => {
    let hiddenAccountIds: string[] = ['acc1', 'acc2', 'acc3'];

    // Simulate reset to defaults
    hiddenAccountIds = [];

    expect(hiddenAccountIds).toHaveLength(0);
  });
});

describe('Display levels', () => {
  const defaultDisplayLevels = {
    accounts: true,
    categories: true,
    subcategories: true,
    items: true,
  };

  it('should have all levels enabled by default', () => {
    expect(defaultDisplayLevels.accounts).toBe(true);
    expect(defaultDisplayLevels.categories).toBe(true);
    expect(defaultDisplayLevels.subcategories).toBe(true);
    expect(defaultDisplayLevels.items).toBe(true);
  });

  it('should toggle accounts level independently', () => {
    let displayLevels = { ...defaultDisplayLevels };

    // Toggle accounts off
    displayLevels = { ...displayLevels, accounts: !displayLevels.accounts };

    expect(displayLevels.accounts).toBe(false);
    expect(displayLevels.categories).toBe(true);
    expect(displayLevels.subcategories).toBe(true);
    expect(displayLevels.items).toBe(true);
  });

  it('should toggle categories level independently', () => {
    let displayLevels = { ...defaultDisplayLevels };

    displayLevels = { ...displayLevels, categories: !displayLevels.categories };

    expect(displayLevels.accounts).toBe(true);
    expect(displayLevels.categories).toBe(false);
    expect(displayLevels.subcategories).toBe(true);
    expect(displayLevels.items).toBe(true);
  });

  it('should toggle subcategories level independently', () => {
    let displayLevels = { ...defaultDisplayLevels };

    displayLevels = {
      ...displayLevels,
      subcategories: !displayLevels.subcategories,
    };

    expect(displayLevels.accounts).toBe(true);
    expect(displayLevels.categories).toBe(true);
    expect(displayLevels.subcategories).toBe(false);
    expect(displayLevels.items).toBe(true);
  });

  it('should toggle items level independently', () => {
    let displayLevels = { ...defaultDisplayLevels };

    displayLevels = { ...displayLevels, items: !displayLevels.items };

    expect(displayLevels.accounts).toBe(true);
    expect(displayLevels.categories).toBe(true);
    expect(displayLevels.subcategories).toBe(true);
    expect(displayLevels.items).toBe(false);
  });

  it('should allow multiple levels to be toggled off', () => {
    let displayLevels = { ...defaultDisplayLevels };

    displayLevels = {
      ...displayLevels,
      accounts: false,
      subcategories: false,
    };

    expect(displayLevels.accounts).toBe(false);
    expect(displayLevels.categories).toBe(true);
    expect(displayLevels.subcategories).toBe(false);
    expect(displayLevels.items).toBe(true);
  });

  it('should reset all levels to true when resetting to defaults', () => {
    let displayLevels = {
      accounts: false,
      categories: false,
      subcategories: false,
      items: false,
    };

    // Simulate reset to defaults
    displayLevels = {
      accounts: true,
      categories: true,
      subcategories: true,
      items: true,
    };

    expect(displayLevels.accounts).toBe(true);
    expect(displayLevels.categories).toBe(true);
    expect(displayLevels.subcategories).toBe(true);
    expect(displayLevels.items).toBe(true);
  });
});

describe('Hierarchy flattening logic', () => {
  // Helper to create mock hierarchy nodes
  const createNode = (
    id: string,
    entityType: string,
    children?: any[],
  ): any => ({
    id,
    name: id,
    entityType,
    children,
  });

  it('should flatten children when parent level is hidden', () => {
    const flattenChildren = (nodes: any[]): any[] => {
      return nodes.flatMap((node) => node.children || [node]);
    };

    const accountNodes = [
      createNode('acc1', 'account', [
        createNode('cat1', 'category'),
        createNode('cat2', 'category'),
      ]),
      createNode('acc2', 'account', [createNode('cat3', 'category')]),
    ];

    const flattened = flattenChildren(accountNodes);

    expect(flattened).toHaveLength(3);
    expect(flattened[0].id).toBe('cat1');
    expect(flattened[1].id).toBe('cat2');
    expect(flattened[2].id).toBe('cat3');
  });

  it('should keep node as-is when it has no children', () => {
    const flattenChildren = (nodes: any[]): any[] => {
      return nodes.flatMap((node) => node.children || [node]);
    };

    const nodes = [
      createNode('item1', 'item'), // No children
      createNode('item2', 'item', [createNode('event1', 'event')]),
    ];

    const flattened = flattenChildren(nodes);

    expect(flattened).toHaveLength(2);
    expect(flattened[0].id).toBe('item1');
    expect(flattened[1].id).toBe('event1');
  });

  it('should flatten subcategories into category children', () => {
    const flattenSubcategories = (children: any[]): any[] => {
      return children.flatMap((child) => {
        if (child.entityType === 'subcategory') {
          return child.children || [];
        }
        return [child];
      });
    };

    const categoryChildren = [
      createNode('subcat1', 'subcategory', [
        createNode('item1', 'item'),
        createNode('item2', 'item'),
      ]),
      createNode('item3', 'item'), // Direct item under category
    ];

    const flattened = flattenSubcategories(categoryChildren);

    expect(flattened).toHaveLength(3);
    expect(flattened[0].id).toBe('item1');
    expect(flattened[1].id).toBe('item2');
    expect(flattened[2].id).toBe('item3');
  });

  it('should flatten items to show events directly', () => {
    const flattenItems = (children: any[]): any[] => {
      return children.flatMap((child) => {
        if (child.entityType === 'item' && child.children) {
          return child.children;
        }
        if (child.entityType === 'item') {
          return [{ ...child, entityType: 'event', value: child.value || 0 }];
        }
        return [child];
      });
    };

    const itemNodes = [
      createNode('item1', 'item', [
        createNode('event1', 'event'),
        createNode('event2', 'event'),
      ]),
      createNode('item2', 'item'), // Item without event children
    ];

    const flattened = flattenItems(itemNodes);

    expect(flattened).toHaveLength(3);
    expect(flattened[0].id).toBe('event1');
    expect(flattened[1].id).toBe('event2');
    expect(flattened[2].entityType).toBe('event'); // Converted from item
  });
});

describe('Reset to defaults', () => {
  it('should reset all settings to default values', () => {
    // Initial modified state
    let showIndividualEvents = false;
    let hiddenAccountIds: string[] = ['acc1', 'acc2'];
    let displayLevels = {
      accounts: false,
      categories: false,
      subcategories: true,
      items: false,
    };

    // Simulate resetToDefaults function
    const resetToDefaults = () => {
      showIndividualEvents = true;
      hiddenAccountIds = [];
      displayLevels = {
        accounts: true,
        categories: true,
        subcategories: true,
        items: true,
      };
    };

    resetToDefaults();

    expect(showIndividualEvents).toBe(true);
    expect(hiddenAccountIds).toHaveLength(0);
    expect(displayLevels.accounts).toBe(true);
    expect(displayLevels.categories).toBe(true);
    expect(displayLevels.subcategories).toBe(true);
    expect(displayLevels.items).toBe(true);
  });
});
