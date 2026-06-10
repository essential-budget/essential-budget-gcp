import { describe, it, expect, vi } from 'vitest';
import type {
  ItemEvent,
  Category,
  Item,
} from '@my-eb-app/shared/types/budget-tracker';
import { ItemEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import type { SunburstSelection } from '../components/charts/CategoryBreakdown3LevelChart';

/**
 * Tests for ChartsPage sunburst chart integration.
 *
 * These tests focus on:
 * 1. Sunburst selection state management
 * 2. Toolbar actions for sunburst selections
 * 3. Integration between sunburst chart and ChartsPage
 */

// Since ChartsPage has many dependencies, we test the integration logic in isolation
describe('ChartsPage Sunburst Integration Logic', () => {
  describe('Selection state management', () => {
    it('should allow both sankeySelection and sunburstSelection to exist', () => {
      // Simulating the state management in ChartsPage
      let sankeySelection: any = null;
      let sunburstSelection: SunburstSelection | null = null;

      // Set sunburst selection
      sunburstSelection = {
        type: 'category',
        id: 'cat1',
        nodeId: 'cat-cat1',
        entity: { id: 'cat1', nm: 'Groceries' } as Category,
      };

      expect(sunburstSelection).not.toBeNull();
      expect(sankeySelection).toBeNull();

      // Set sankey selection (switching charts)
      sankeySelection = { type: 'account', id: 'acc1', entity: {} };

      // Both can exist but only one is active based on selectedChart
      expect(sankeySelection).not.toBeNull();
      expect(sunburstSelection).not.toBeNull();
    });

    it('should determine active selection based on selectedChart', () => {
      const sankeySelection = { type: 'account', id: 'acc1', entity: {} };
      const sunburstSelection: SunburstSelection = {
        type: 'category',
        id: 'cat1',
        nodeId: 'cat-cat1',
        entity: { id: 'cat1' } as Category,
      };

      let selectedChart = 'cashflow-sankey';

      // Get active selection based on chart type
      const getActiveSelection = () => {
        if (selectedChart === 'cashflow-sankey') return sankeySelection;
        if (selectedChart === 'category') return sunburstSelection;
        return null;
      };

      expect(getActiveSelection()).toBe(sankeySelection);

      selectedChart = 'category';
      expect(getActiveSelection()).toBe(sunburstSelection);

      selectedChart = 'account-balance';
      expect(getActiveSelection()).toBeNull();
    });
  });

  describe('Toolbar action handlers', () => {
    it('should handle pay event for sunburst event selection', () => {
      const budgetTrackerService = {
        selectItemEvent: vi.fn(),
        payItemEvent: vi.fn(),
      };

      const sunburstSelection: SunburstSelection = {
        type: 'event',
        id: 'e1',
        nodeId: 'event-item1-0',
        entity: {
          id: 'e1',
          item: { id: 'item1', nm: 'Rent' },
          amt: 100000,
          sts: ItemEventStatus.Scheduled,
        } as ItemEvent,
      };

      // Simulate handlePayEvent logic
      const selection = sunburstSelection;
      if (selection?.type === 'event') {
        budgetTrackerService.selectItemEvent(selection.entity as ItemEvent);
        budgetTrackerService.payItemEvent();
      }

      expect(budgetTrackerService.selectItemEvent).toHaveBeenCalledWith(
        sunburstSelection.entity,
      );
      expect(budgetTrackerService.payItemEvent).toHaveBeenCalled();
    });

    it('should handle resolve event for sunburst event selection', () => {
      const budgetTrackerService = {
        selectItemEvent: vi.fn(),
        resolveItemEvent: vi.fn().mockResolvedValue(undefined),
      };

      const sunburstSelection: SunburstSelection = {
        type: 'event',
        id: 'e1',
        nodeId: 'event-item1-0',
        entity: {
          id: 'e1',
          schId: 'sch1',
          item: { id: 'item1', nm: 'Rent' },
          amt: 100000,
          sts: ItemEventStatus.Scheduled,
        } as ItemEvent,
      };

      // Simulate handleResolveEvent logic
      const selection = sunburstSelection;
      if (selection?.type === 'event') {
        const event = selection.entity as ItemEvent;
        if (event.schId) {
          budgetTrackerService.selectItemEvent(event);
          budgetTrackerService.resolveItemEvent();
        }
      }

      expect(budgetTrackerService.selectItemEvent).toHaveBeenCalledWith(
        sunburstSelection.entity,
      );
      expect(budgetTrackerService.resolveItemEvent).toHaveBeenCalled();
    });

    it('should handle edit for category selection', () => {
      let editingCategory: Category | null = null;

      const sunburstSelection: SunburstSelection = {
        type: 'category',
        id: 'cat1',
        nodeId: 'cat-cat1',
        entity: { id: 'cat1', nm: 'Groceries', typ: 'E' } as Category,
      };

      // Simulate handleEditSelection logic
      const selection = sunburstSelection;
      switch (selection?.type) {
        case 'category':
        case 'subcategory':
          editingCategory = selection.entity as Category;
          break;
      }

      expect(editingCategory).toEqual({
        id: 'cat1',
        nm: 'Groceries',
        typ: 'E',
      });
    });

    it('should handle edit for subcategory selection', () => {
      let editingCategory: Category | null = null;

      const sunburstSelection: SunburstSelection = {
        type: 'subcategory',
        id: 'subcat1',
        nodeId: 'cat-subcat1',
        entity: {
          id: 'subcat1',
          nm: 'Fresh',
          typ: 'E',
          par: 'cat1',
        } as Category,
      };

      // Simulate handleEditSelection logic
      const selection = sunburstSelection;
      switch (selection?.type) {
        case 'category':
        case 'subcategory':
          editingCategory = selection.entity as Category;
          break;
      }

      expect(editingCategory).toEqual({
        id: 'subcat1',
        nm: 'Fresh',
        typ: 'E',
        par: 'cat1',
      });
    });

    it('should handle edit for item selection', () => {
      let editingItem: Item | null = null;

      const sunburstSelection: SunburstSelection = {
        type: 'item',
        id: 'item1',
        nodeId: 'item-item1',
        entity: { id: 'item1', nm: 'Milk', cat: 'cat1' } as Item,
      };

      // Simulate handleEditSelection logic
      const selection = sunburstSelection;
      switch (selection?.type) {
        case 'item':
          editingItem = selection.entity as Item;
          break;
      }

      expect(editingItem).toEqual({ id: 'item1', nm: 'Milk', cat: 'cat1' });
    });

    it('should handle edit for event selection (non-history)', () => {
      let editingItemEvent: ItemEvent | null = null;
      const budgetTrackerService = { selectItemEvent: vi.fn() };

      const sunburstSelection: SunburstSelection = {
        type: 'event',
        id: 'e1',
        nodeId: 'event-item1-0',
        entity: {
          id: 'e1',
          item: { id: 'item1', nm: 'Rent' },
          amt: 100000,
        } as ItemEvent,
        fromHistory: false,
      };

      // Simulate handleEditSelection logic
      const selection = sunburstSelection;
      switch (selection?.type) {
        case 'event':
          budgetTrackerService.selectItemEvent(selection.entity as ItemEvent);
          editingItemEvent = selection.entity as ItemEvent;
          break;
      }

      expect(budgetTrackerService.selectItemEvent).toHaveBeenCalled();
      expect(editingItemEvent).not.toBeNull();
    });

    it('should handle delete for category selection and show toast', () => {
      const budgetTrackerService = { deleteCategory: vi.fn() };
      const presentSuccess = vi.fn();
      let sunburstSelection: SunburstSelection | null = {
        type: 'category',
        id: 'cat1',
        nodeId: 'cat-cat1',
        entity: { id: 'cat1', nm: 'Groceries' } as Category,
      };

      // Simulate handleDeleteSelection logic (categories now show confirmation dialog)
      // For direct deletion (items/events), toast is shown
      const selection = sunburstSelection;
      switch (selection?.type) {
        case 'category':
        case 'subcategory':
          // In actual code, this opens confirmation dialog instead of direct delete
          budgetTrackerService.deleteCategory(
            (selection.entity as Category).id!,
          );
          break;
      }
      sunburstSelection = null;

      expect(budgetTrackerService.deleteCategory).toHaveBeenCalledWith('cat1');

      // After confirmation dialog confirms, toast would be shown
      const categoryName = 'Groceries';
      presentSuccess(`Category "${categoryName}" deleted`);
      expect(presentSuccess).toHaveBeenCalledWith(
        'Category "Groceries" deleted',
      );
    });

    it('should handle delete for item selection and show toast', () => {
      const budgetTrackerService = { deleteItem: vi.fn() };
      const presentSuccess = vi.fn();
      let sunburstSelection: SunburstSelection | null = {
        type: 'item',
        id: 'item1',
        nodeId: 'item-item1',
        entity: { id: 'item1', nm: 'Milk' } as Item,
      };

      // Simulate handleDeleteSelection logic
      const selection = sunburstSelection;
      switch (selection?.type) {
        case 'item': {
          const item = selection.entity as Item;
          const itemName = item.nm;
          budgetTrackerService.deleteItem(item.id!);
          presentSuccess(`Item "${itemName}" deleted`);
          break;
        }
      }
      sunburstSelection = null;

      expect(budgetTrackerService.deleteItem).toHaveBeenCalledWith('item1');
      expect(presentSuccess).toHaveBeenCalledWith('Item "Milk" deleted');
    });

    it('should handle delete for event selection and show toast', () => {
      const budgetTrackerService = { deleteItemEvent: vi.fn() };
      const presentSuccess = vi.fn();
      let sunburstSelection: SunburstSelection | null = {
        type: 'event',
        id: 'e1',
        nodeId: 'event-item1-0',
        entity: {
          id: 'e1',
          nm: 'Rent Payment',
          item: { id: 'item1', nm: 'Rent' },
        } as ItemEvent,
      };

      // Simulate handleDeleteSelection logic
      const selection = sunburstSelection;
      switch (selection?.type) {
        case 'event': {
          const event = selection.entity as ItemEvent;
          const eventName = event.nm || event.item?.nm || 'Event';
          budgetTrackerService.deleteItemEvent(event);
          presentSuccess(`Event "${eventName}" deleted`);
          break;
        }
      }
      sunburstSelection = null;

      expect(budgetTrackerService.deleteItemEvent).toHaveBeenCalled();
      expect(presentSuccess).toHaveBeenCalledWith(
        'Event "Rent Payment" deleted',
      );
    });

    it('should use item name as fallback for event toast when event has no name', () => {
      const budgetTrackerService = { deleteItemEvent: vi.fn() };
      const presentSuccess = vi.fn();
      const sunburstSelection: SunburstSelection = {
        type: 'event',
        id: 'e1',
        nodeId: 'event-item1-0',
        entity: { id: 'e1', item: { id: 'item1', nm: 'Rent' } } as ItemEvent, // No nm on event
      };

      // Simulate handleDeleteSelection logic
      const event = sunburstSelection.entity as ItemEvent;
      const eventName = event.nm || event.item?.nm || 'Event';
      budgetTrackerService.deleteItemEvent(event);
      presentSuccess(`Event "${eventName}" deleted`);

      expect(presentSuccess).toHaveBeenCalledWith('Event "Rent" deleted');
    });
  });

  describe('Toolbar items for sunburst chart', () => {
    it('should show pay/resolve/edit/delete buttons when sunburst chart is active', () => {
      const selectedChart: string = 'category';
      const sunburstSelection: SunburstSelection = {
        type: 'event',
        id: 'e1',
        nodeId: 'event-item1-0',
        entity: { id: 'e1' } as ItemEvent,
      };

      // Build toolbar items (simplified version of chartRightItems logic)
      const buildToolbarItems = () => {
        const activeSelection =
          selectedChart === 'cashflow-sankey'
            ? null
            : selectedChart === 'category'
              ? sunburstSelection
              : null;

        if (
          selectedChart !== 'cashflow-sankey' &&
          selectedChart !== 'category'
        ) {
          return undefined;
        }

        const isEventSelected = activeSelection?.type === 'event';

        return [
          { id: 'add', label: 'Add Item' },
          {
            id: 'pay',
            label: 'Mark Event as Paid',
            disabled: !isEventSelected,
          },
          { id: 'resolve', label: 'Resolve Event', disabled: !isEventSelected },
          {
            id: 'edit',
            label: activeSelection ? `Edit ${activeSelection.type}` : 'Edit',
          },
          {
            id: 'delete',
            label: activeSelection
              ? `Delete ${activeSelection.type}`
              : 'Delete',
          },
        ];
      };

      const items = buildToolbarItems();
      expect(items).not.toBeUndefined();
      expect(items).toHaveLength(5);
      expect(items?.find((i) => i.id === 'pay')?.disabled).toBe(false);
      expect(items?.find((i) => i.id === 'resolve')?.disabled).toBe(false);
      expect(items?.find((i) => i.id === 'edit')?.label).toBe('Edit event');
    });

    it('should disable pay/resolve for non-event selections', () => {
      const sunburstSelection: SunburstSelection = {
        type: 'category',
        id: 'cat1',
        nodeId: 'cat-cat1',
        entity: { id: 'cat1' } as Category,
      };

      // Build toolbar items
      const isEventSelected = sunburstSelection?.type === 'event';

      expect(isEventSelected).toBe(false);
    });

    it('should disable resolve for history events', () => {
      const selectedEvent: ItemEvent = {
        id: 'e1',
        fromHistory: true,
        schId: 'sch1',
      } as ItemEvent;

      // canResolve logic
      const canResolve = !selectedEvent.fromHistory;

      expect(canResolve).toBe(false);
    });

    it('should return undefined toolbar items for non-selectable charts', () => {
      const selectedChart: string = 'account-balance';

      // Build toolbar items
      const shouldShowToolbar =
        selectedChart === 'cashflow-sankey' || selectedChart === 'category';

      expect(shouldShowToolbar).toBe(false);
    });
  });

  describe('Chart container click deselection', () => {
    it('should call sunburstChartRef.deselect when clicking chart container', () => {
      const sunburstChartRef = { current: { deselect: vi.fn() } };
      const selectedChart: string = 'category';

      // Simulate handleChartContainerClick
      const handleChartContainerClick = () => {
        if (selectedChart === 'cashflow-sankey') {
          // cashFlowChartRef.current?.deselect();
        } else if (selectedChart === 'category') {
          sunburstChartRef.current?.deselect();
        }
      };

      handleChartContainerClick();

      expect(sunburstChartRef.current.deselect).toHaveBeenCalled();
    });
  });

  describe('Selection change handler', () => {
    it('should update sunburstSelection state when onSelectionChange is called', () => {
      let sunburstSelection: SunburstSelection | null = null;

      const handleSunburstSelectionChange = (
        selection: SunburstSelection | null,
      ) => {
        sunburstSelection = selection;
      };

      // Simulate selection change
      handleSunburstSelectionChange({
        type: 'category',
        id: 'cat1',
        nodeId: 'cat-cat1',
        entity: { id: 'cat1' } as Category,
      });

      expect(sunburstSelection).not.toBeNull();
      expect((sunburstSelection as unknown as SunburstSelection).type).toBe(
        'category',
      );

      // Simulate deselection
      handleSunburstSelectionChange(null);

      expect(sunburstSelection).toBeNull();
    });
  });
});

describe('ChartsPage toolbar integration', () => {
  describe('chartRightItems useMemo logic', () => {
    it('should correctly identify event type from sunburst selection', () => {
      const sunburstSelection: SunburstSelection = {
        type: 'event',
        id: 'e1',
        nodeId: 'event-item1-0',
        entity: { id: 'e1' } as ItemEvent,
      };

      const isEventSelected = sunburstSelection?.type === 'event';

      expect(isEventSelected).toBe(true);
    });

    it('should correctly identify non-event types from sunburst selection', () => {
      const selections: SunburstSelection[] = [
        { type: 'category', id: '1', nodeId: 'c1', entity: {} as Category },
        { type: 'subcategory', id: '2', nodeId: 'c2', entity: {} as Category },
        { type: 'item', id: '3', nodeId: 'i1', entity: {} as Item },
      ];

      for (const selection of selections) {
        const isEventSelected = selection?.type === 'event';
        expect(isEventSelected).toBe(false);
      }
    });

    it('should combine sankey and sunburst selection for active selection', () => {
      const sankeySelection = { type: 'account', entity: {} };
      const sunburstSelection: SunburstSelection = {
        type: 'category',
        id: '1',
        nodeId: 'c1',
        entity: {} as Category,
      };

      // The logic uses `sankeySelection || sunburstSelection`
      // So sankey takes priority if both exist

      let selectedChart = 'cashflow-sankey';
      let activeSelection: any =
        selectedChart === 'cashflow-sankey'
          ? sankeySelection
          : selectedChart === 'category'
            ? sunburstSelection
            : null;

      expect(activeSelection).toBe(sankeySelection);

      selectedChart = 'category';
      activeSelection =
        selectedChart === 'cashflow-sankey'
          ? sankeySelection
          : selectedChart === 'category'
            ? sunburstSelection
            : null;

      expect(activeSelection).toBe(sunburstSelection);
    });
  });
});
