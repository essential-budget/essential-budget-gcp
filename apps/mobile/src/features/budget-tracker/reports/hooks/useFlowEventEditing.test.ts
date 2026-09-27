import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { Flow, FlowEvent } from '@my-eb-app/shared/types/budget-tracker';
import type { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useFlowEventEditing } from './useFlowEventEditing';

function makeService() {
  return {
    selectFlowEvent: vi.fn(),
  } as unknown as IBudgetTrackerService & {
    selectFlowEvent: ReturnType<typeof vi.fn>;
  };
}

const makeEvent = (overrides: Partial<FlowEvent> = {}): FlowEvent =>
  ({
    id: 'e1',
    pos: 0,
    item: { id: 'item1', nm: 'Rent (stale)' },
    ...overrides,
  }) as FlowEvent;

const makeItem = (overrides: Partial<Flow> = {}): Flow =>
  ({ id: 'item1', nm: 'Rent', ...overrides }) as unknown as Flow;

describe('useFlowEventEditing', () => {
  describe('editFlowEvent', () => {
    it('selects the event in the service and opens the RAW event unchanged', () => {
      const service = makeService();
      const { result } = renderHook(() =>
        useFlowEventEditing({
          budgetTrackerService: service,
          fullFlows: [],
        }),
      );

      const event = makeEvent();
      act(() => result.current.editFlowEvent(event));

      // Service selection happens (resolve/pay depend on it)
      expect(service.selectFlowEvent).toHaveBeenCalledWith(event);
      // The event is opened by reference - item is NOT swapped for a fullFlows copy
      expect(result.current.editingFlowEvent).toBe(event);
      expect(result.current.editingFlowEvent?.item).toBe(event.item);
      // The event path never opens the item modal
      expect(result.current.editingFlow).toBeNull();
    });

    it('does not hydrate the event item even when a richer fullFlows copy exists', () => {
      const service = makeService();
      const richItem = {
        id: 'item1',
        nm: 'Rent',
        schId: 'sch1',
      } as unknown as Flow;
      const { result } = renderHook(() =>
        useFlowEventEditing({
          budgetTrackerService: service,
          fullFlows: [richItem],
        }),
      );

      const event = makeEvent();
      act(() => result.current.editFlowEvent(event));

      // The pristine event.item the modal diffs against must be left intact.
      expect(result.current.editingFlowEvent?.item).toBe(event.item);
      expect(result.current.editingFlowEvent?.item).not.toBe(richItem);
    });
  });

  describe('editFlowEvent intent', () => {
    it('opens a plain editor (no intent) for a one-argument call', () => {
      const service = makeService();
      const { result } = renderHook(() =>
        useFlowEventEditing({ budgetTrackerService: service, fullFlows: [] }),
      );

      act(() => result.current.editFlowEvent(makeEvent()));

      expect(result.current.editingFlowEventIntent).toBeUndefined();
    });

    it('carries the add-transaction intent and still selects the raw event', () => {
      const service = makeService();
      const { result } = renderHook(() =>
        useFlowEventEditing({ budgetTrackerService: service, fullFlows: [] }),
      );

      const event = makeEvent();
      act(() =>
        result.current.editFlowEvent(event, { intent: 'addTransaction' }),
      );

      expect(result.current.editingFlowEvent).toBe(event);
      expect(result.current.editingFlowEventIntent).toBe('addTransaction');
      expect(service.selectFlowEvent).toHaveBeenCalledWith(event);
    });

    it('resets the intent on the next plain open and clears it on close', () => {
      const service = makeService();
      const { result } = renderHook(() =>
        useFlowEventEditing({ budgetTrackerService: service, fullFlows: [] }),
      );

      act(() =>
        result.current.editFlowEvent(makeEvent(), { intent: 'addTransaction' }),
      );
      act(() => result.current.editFlowEvent(makeEvent({ id: 'e2' })));
      expect(result.current.editingFlowEventIntent).toBeUndefined();

      act(() =>
        result.current.editFlowEvent(makeEvent(), { intent: 'addTransaction' }),
      );
      act(() => result.current.closeFlowEvent());
      expect(result.current.editingFlowEvent).toBeNull();
      expect(result.current.editingFlowEventIntent).toBeUndefined();
    });
  });

  describe('editFlow', () => {
    it('hydrates the item from fullFlows by id before opening', () => {
      const service = makeService();
      const hydrated = {
        id: 'item1',
        nm: 'Rent',
        schId: 'sch1',
      } as unknown as Flow;
      const { result } = renderHook(() =>
        useFlowEventEditing({
          budgetTrackerService: service,
          fullFlows: [hydrated],
        }),
      );

      // Pass a thin copy (no schedule) - the hook should swap in the full one
      act(() =>
        result.current.editFlow({
          id: 'item1',
          nm: 'Rent',
        } as unknown as Flow),
      );

      expect(result.current.editingFlow).toBe(hydrated);
    });

    it('falls back to the raw item when it is not in fullFlows', () => {
      const service = makeService();
      const raw = makeItem();
      const { result } = renderHook(() =>
        useFlowEventEditing({
          budgetTrackerService: service,
          fullFlows: [{ id: 'other', nm: 'Other' } as Flow],
        }),
      );

      act(() => result.current.editFlow(raw));

      expect(result.current.editingFlow).toBe(raw);
    });

    it('no-ops on a falsy item so the bridge can never open an empty editor', () => {
      const service = makeService();
      const { result } = renderHook(() =>
        useFlowEventEditing({
          budgetTrackerService: service,
          fullFlows: [],
        }),
      );

      act(() => result.current.editFlow(null as unknown as Flow));

      expect(result.current.editingFlow).toBeNull();
    });
  });

  describe('close handlers', () => {
    it('closeFlowEvent and closeFlow clear their respective state', () => {
      const service = makeService();
      const { result } = renderHook(() =>
        useFlowEventEditing({
          budgetTrackerService: service,
          fullFlows: [makeItem()],
        }),
      );

      act(() => result.current.editFlowEvent(makeEvent()));
      act(() => result.current.editFlow(makeItem()));
      expect(result.current.editingFlowEvent).not.toBeNull();
      expect(result.current.editingFlow).not.toBeNull();

      act(() => result.current.closeFlowEvent());
      expect(result.current.editingFlowEvent).toBeNull();
      expect(result.current.editingFlow).not.toBeNull();

      act(() => result.current.closeFlow());
      expect(result.current.editingFlow).toBeNull();
    });
  });

  describe('callback stability', () => {
    it('keeps editFlowEvent / close handlers stable across renders', () => {
      const service = makeService();
      const { result, rerender } = renderHook(
        ({ items }: { items: Flow[] }) =>
          useFlowEventEditing({
            budgetTrackerService: service,
            fullFlows: items,
          }),
        { initialProps: { items: [] as Flow[] } },
      );

      const first = result.current;
      rerender({ items: [] as Flow[] });
      const second = result.current;

      expect(second.editFlowEvent).toBe(first.editFlowEvent);
      expect(second.closeFlowEvent).toBe(first.closeFlowEvent);
      expect(second.closeFlow).toBe(first.closeFlow);
    });

    it('recreates editFlow only when fullFlows changes', () => {
      const service = makeService();
      const itemsA: Flow[] = [];
      const { result, rerender } = renderHook(
        ({ items }: { items: Flow[] }) =>
          useFlowEventEditing({
            budgetTrackerService: service,
            fullFlows: items,
          }),
        { initialProps: { items: itemsA } },
      );

      const firstEditItem = result.current.editFlow;
      // Same array reference -> stable
      rerender({ items: itemsA });
      expect(result.current.editFlow).toBe(firstEditItem);

      // New array reference -> recreated (it closes over fullFlows)
      rerender({ items: [makeItem()] });
      expect(result.current.editFlow).not.toBe(firstEditItem);
    });
  });
});
