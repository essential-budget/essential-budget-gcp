import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { Item, ItemEvent } from '@my-eb-app/shared/types/budget-tracker';
import type { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useItemEventEditing } from './useItemEventEditing';

function makeService() {
  return {
    selectItemEvent: vi.fn(),
  } as unknown as IBudgetTrackerService & {
    selectItemEvent: ReturnType<typeof vi.fn>;
  };
}

const makeEvent = (overrides: Partial<ItemEvent> = {}): ItemEvent =>
  ({
    id: 'e1',
    pos: 0,
    item: { id: 'item1', nm: 'Rent (stale)' },
    ...overrides,
  }) as ItemEvent;

const makeItem = (overrides: Partial<Item> = {}): Item =>
  ({ id: 'item1', nm: 'Rent', ...overrides }) as unknown as Item;

describe('useItemEventEditing', () => {
  describe('editItemEvent', () => {
    it('selects the event in the service and opens the RAW event unchanged', () => {
      const service = makeService();
      const { result } = renderHook(() =>
        useItemEventEditing({
          budgetTrackerService: service,
          fullItems: [],
        }),
      );

      const event = makeEvent();
      act(() => result.current.editItemEvent(event));

      // Service selection happens (resolve/pay depend on it)
      expect(service.selectItemEvent).toHaveBeenCalledWith(event);
      // The event is opened by reference - item is NOT swapped for a fullItems copy
      expect(result.current.editingItemEvent).toBe(event);
      expect(result.current.editingItemEvent?.item).toBe(event.item);
      // The event path never opens the item modal
      expect(result.current.editingItem).toBeNull();
    });

    it('does not hydrate the event item even when a richer fullItems copy exists', () => {
      const service = makeService();
      const richItem = {
        id: 'item1',
        nm: 'Rent',
        schId: 'sch1',
      } as unknown as Item;
      const { result } = renderHook(() =>
        useItemEventEditing({
          budgetTrackerService: service,
          fullItems: [richItem],
        }),
      );

      const event = makeEvent();
      act(() => result.current.editItemEvent(event));

      // The pristine event.item the modal diffs against must be left intact.
      expect(result.current.editingItemEvent?.item).toBe(event.item);
      expect(result.current.editingItemEvent?.item).not.toBe(richItem);
    });
  });

  describe('editItem', () => {
    it('hydrates the item from fullItems by id before opening', () => {
      const service = makeService();
      const hydrated = {
        id: 'item1',
        nm: 'Rent',
        schId: 'sch1',
      } as unknown as Item;
      const { result } = renderHook(() =>
        useItemEventEditing({
          budgetTrackerService: service,
          fullItems: [hydrated],
        }),
      );

      // Pass a thin copy (no schedule) - the hook should swap in the full one
      act(() =>
        result.current.editItem({
          id: 'item1',
          nm: 'Rent',
        } as unknown as Item),
      );

      expect(result.current.editingItem).toBe(hydrated);
    });

    it('falls back to the raw item when it is not in fullItems', () => {
      const service = makeService();
      const raw = makeItem();
      const { result } = renderHook(() =>
        useItemEventEditing({
          budgetTrackerService: service,
          fullItems: [{ id: 'other', nm: 'Other' } as Item],
        }),
      );

      act(() => result.current.editItem(raw));

      expect(result.current.editingItem).toBe(raw);
    });

    it('no-ops on a falsy item so the bridge can never open an empty editor', () => {
      const service = makeService();
      const { result } = renderHook(() =>
        useItemEventEditing({
          budgetTrackerService: service,
          fullItems: [],
        }),
      );

      act(() => result.current.editItem(null as unknown as Item));

      expect(result.current.editingItem).toBeNull();
    });
  });

  describe('close handlers', () => {
    it('closeItemEvent and closeItem clear their respective state', () => {
      const service = makeService();
      const { result } = renderHook(() =>
        useItemEventEditing({
          budgetTrackerService: service,
          fullItems: [makeItem()],
        }),
      );

      act(() => result.current.editItemEvent(makeEvent()));
      act(() => result.current.editItem(makeItem()));
      expect(result.current.editingItemEvent).not.toBeNull();
      expect(result.current.editingItem).not.toBeNull();

      act(() => result.current.closeItemEvent());
      expect(result.current.editingItemEvent).toBeNull();
      expect(result.current.editingItem).not.toBeNull();

      act(() => result.current.closeItem());
      expect(result.current.editingItem).toBeNull();
    });
  });

  describe('callback stability', () => {
    it('keeps editItemEvent / close handlers stable across renders', () => {
      const service = makeService();
      const { result, rerender } = renderHook(
        ({ items }: { items: Item[] }) =>
          useItemEventEditing({
            budgetTrackerService: service,
            fullItems: items,
          }),
        { initialProps: { items: [] as Item[] } },
      );

      const first = result.current;
      rerender({ items: [] as Item[] });
      const second = result.current;

      expect(second.editItemEvent).toBe(first.editItemEvent);
      expect(second.closeItemEvent).toBe(first.closeItemEvent);
      expect(second.closeItem).toBe(first.closeItem);
    });

    it('recreates editItem only when fullItems changes', () => {
      const service = makeService();
      const itemsA: Item[] = [];
      const { result, rerender } = renderHook(
        ({ items }: { items: Item[] }) =>
          useItemEventEditing({
            budgetTrackerService: service,
            fullItems: items,
          }),
        { initialProps: { items: itemsA } },
      );

      const firstEditItem = result.current.editItem;
      // Same array reference -> stable
      rerender({ items: itemsA });
      expect(result.current.editItem).toBe(firstEditItem);

      // New array reference -> recreated (it closes over fullItems)
      rerender({ items: [makeItem()] });
      expect(result.current.editItem).not.toBe(firstEditItem);
    });
  });
});
