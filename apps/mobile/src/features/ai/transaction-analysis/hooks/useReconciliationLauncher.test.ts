import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';

const { mockResolveFlowEvents, mockUseTransactionResolver } = vi.hoisted(
  () => ({
    mockResolveFlowEvents: vi.fn(),
    mockUseTransactionResolver: vi.fn(),
  }),
);

vi.mock(
  '@/features/budget-tracker/planner/hooks/useTransactionResolver',
  () => ({
    useTransactionResolver: mockUseTransactionResolver,
  }),
);

import { useReconciliationLauncher } from './useReconciliationLauncher';

const event = (id: string): FlowEvent =>
  ({ id, item: { id: `flow-${id}` }, pos: 0 }) as unknown as FlowEvent;

describe('useReconciliationLauncher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseTransactionResolver.mockReturnValue({
      resolveFlowEvents: mockResolveFlowEvents,
      updateFlowSchedule: vi.fn(),
    });
  });

  it('starts closed with default mode auto-resolve', () => {
    const { result } = renderHook(() =>
      useReconciliationLauncher({ plannerFlowEvents: [] }),
    );

    expect(result.current.isOpen).toBe(false);
    expect(result.current.defaultMode).toBe('auto-resolve');
    expect(result.current.aiLoading).toBe(false);
    expect(result.current.aiLoadingMessage).toBe('');
  });

  it('honors initialDefaultMode option', () => {
    const { result } = renderHook(() =>
      useReconciliationLauncher({
        plannerFlowEvents: [],
        initialDefaultMode: 'compare-budget',
      }),
    );

    expect(result.current.defaultMode).toBe('compare-budget');
  });

  it('open() sets isOpen and close() clears it', () => {
    const { result } = renderHook(() =>
      useReconciliationLauncher({ plannerFlowEvents: [] }),
    );

    act(() => result.current.open());
    expect(result.current.isOpen).toBe(true);

    act(() => result.current.close());
    expect(result.current.isOpen).toBe(false);
  });

  it('open(mode) overrides defaultMode', () => {
    const { result } = renderHook(() =>
      useReconciliationLauncher({
        plannerFlowEvents: [],
        initialDefaultMode: 'compare-budget',
      }),
    );

    act(() => result.current.open('auto-resolve'));
    expect(result.current.defaultMode).toBe('auto-resolve');

    act(() => result.current.close());
    act(() => result.current.open('compare-budget'));
    expect(result.current.defaultMode).toBe('compare-budget');
  });

  it('keeps isOpen=true while aiLoading even after close()', () => {
    // Mirrors PlannerPage's existing semantics: closing the dialog while AI is
    // still working should not unmount it; it stays open until AI finishes.
    const { result } = renderHook(() =>
      useReconciliationLauncher({ plannerFlowEvents: [] }),
    );

    act(() => result.current.open());
    act(() => result.current.onLoadingChange(true, 'matching', 'Working...'));

    act(() => result.current.close());
    expect(result.current.isOpen).toBe(true); // still open due to aiLoading
    expect(result.current.aiLoading).toBe(true);
    expect(result.current.aiLoadingMessage).toBe('Working...');

    act(() => result.current.onLoadingChange(false));
    expect(result.current.isOpen).toBe(false);
  });

  it('onLoadingChange updates state; missing stage/message do not clobber prior values', () => {
    const { result } = renderHook(() =>
      useReconciliationLauncher({ plannerFlowEvents: [] }),
    );

    act(() => result.current.onLoadingChange(true, 'matching', 'Step 1'));
    expect(result.current.aiLoadingStage).toBe('matching');
    expect(result.current.aiLoadingMessage).toBe('Step 1');

    // Caller passes only isLoading — prior stage/message remain.
    act(() => result.current.onLoadingChange(true));
    expect(result.current.aiLoadingStage).toBe('matching');
    expect(result.current.aiLoadingMessage).toBe('Step 1');
  });

  it('onConfirm forwards resolutions and the LATEST plannerFlowEvents to resolveFlowEvents', async () => {
    mockResolveFlowEvents.mockResolvedValue({
      successCount: 1,
      errorCount: 0,
      errors: [],
      transactionsAdded: 0,
    });

    const initialEvents = [event('a')];
    const { result, rerender } = renderHook(
      ({ items }: { items: FlowEvent[] }) =>
        useReconciliationLauncher({ plannerFlowEvents: items }),
      { initialProps: { items: initialEvents } },
    );

    const onConfirmRef1 = result.current.onConfirm;

    // Update events — onConfirm identity should remain stable (ref-based)
    const updatedEvents = [event('a'), event('b')];
    rerender({ items: updatedEvents });

    expect(result.current.onConfirm).toBe(onConfirmRef1);

    // When confirm fires, latest events are used
    const resolutions = [{ itemId: 'flow-a', eventPos: 0 }];
    await act(async () => {
      await result.current.onConfirm(resolutions);
    });

    expect(mockResolveFlowEvents).toHaveBeenCalledTimes(1);
    expect(mockResolveFlowEvents).toHaveBeenCalledWith(
      resolutions,
      updatedEvents,
    );
  });
});
