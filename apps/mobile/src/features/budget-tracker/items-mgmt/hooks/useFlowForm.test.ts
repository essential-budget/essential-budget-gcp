import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useFlowForm } from './useFlowForm';
import type {
  Flow,
  Category,
  Account,
} from '@my-eb-app/shared/types/budget-tracker';

/**
 * Tests for useFlowForm isDirty functionality.
 *
 * These tests verify that the "Discard Changes?" prompt appears when any field
 * is modified. The isDirty flag is used by canDismiss to determine whether to
 * show the confirmation dialog.
 *
 * Fields tested:
 * - nm (name)
 * - des (description)
 * - act (account ID)
 * - cat (category ID)
 * - auto (auto-pay toggle)
 * - trk (track spending toggle)
 * - bnk (bank name for tracking)
 * - sch (schedules array)
 */

const createMockAccount = (overrides: Partial<Account> = {}): Account => ({
  id: 'account-123',
  bgt: 'budget-123',
  nm: 'Test Account',
  bal: 10000,
  typ: 'checking',
  sort: 1,
  upd: '2025-01-01T00:00:00Z',
  ...overrides,
});

const createMockCategory = (overrides: Partial<Category> = {}): Category => ({
  id: 'category-123',
  bgt: 'budget-123',
  nm: 'Test Category',
  typ: 'E',
  sort: 1,
  upd: '2025-01-01T00:00:00Z',
  ...overrides,
});

const createMockFlow = (overrides: Partial<Flow> = {}): Flow => ({
  id: 'item-123',
  bgt: 'budget-123',
  nm: 'Test Flow',
  des: 'Test description',
  act: 'account-123',
  cat: 'category-123',
  auto: false,
  prg: false,
  rng: false,
  sort: 1,
  sch: [{ id: 'sch-1', amt: 10000, rep: true, weekly: false, evy: 1 }],
  upd: '2025-01-01T00:00:00Z',
  category: createMockCategory(),
  account: createMockAccount(),
  ...overrides,
});

describe('useFlowForm - isDirty for Discard Changes prompt', () => {
  const defaultCategories = [createMockCategory()];

  const defaultProps = {
    flows: [],
    categories: defaultCategories,
    isOpen: true,
  };

  // Wait for form initialization
  const waitForInit = async (_result: any) => {
    // The form uses setTimeout for initialization, so we need to wait
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
  };

  describe('Initial State', () => {
    it('should have isDirty = false when modal opens with existing flow', async () => {
      const flow = createMockFlow();
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      expect(result.current.isDirty).toBe(false);
    });

    it('should have isDirty = false when modal opens for new flow', async () => {
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow: undefined }),
      );

      await waitForInit(result);

      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Name field (nm)', () => {
    it('should set isDirty = true when name is changed', async () => {
      const flow = createMockFlow({ nm: 'Original Name' });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);
      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'Changed Name' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when name is restored to original', async () => {
      const flow = createMockFlow({ nm: 'Original Name' });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'Changed Name' }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          nm: 'Original Name',
        }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Description field (des)', () => {
    it('should set isDirty = true when description is changed', async () => {
      const flow = createMockFlow({ des: 'Original description' });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);
      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          des: 'New description',
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when description is added to empty', async () => {
      const flow = createMockFlow({ des: '' });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          des: 'Added description',
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when description is cleared', async () => {
      const flow = createMockFlow({ des: 'Has description' });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, des: '' }));
      });

      expect(result.current.isDirty).toBe(true);
    });
  });

  describe('Account field (act)', () => {
    it('should set isDirty = true when account is changed', async () => {
      const flow = createMockFlow({ act: 'account-1' });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);
      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, act: 'account-2' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when account is restored to original', async () => {
      const flow = createMockFlow({ act: 'account-1' });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, act: 'account-2' }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, act: 'account-1' }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Category field (cat)', () => {
    it('should set isDirty = true when category is changed', async () => {
      const flow = createMockFlow({ cat: 'category-1' });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);
      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, cat: 'category-2' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when category is restored to original', async () => {
      const flow = createMockFlow({ cat: 'category-1' });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, cat: 'category-2' }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, cat: 'category-1' }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Auto-pay field (auto)', () => {
    it('should set isDirty = true when auto-pay is enabled', async () => {
      const flow = createMockFlow({ auto: false });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);
      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, auto: true }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when auto-pay is disabled', async () => {
      const flow = createMockFlow({ auto: true });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, auto: false }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when auto-pay is restored to original', async () => {
      const flow = createMockFlow({ auto: false });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, auto: true }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, auto: false }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Track Spending field (trk)', () => {
    it('should set isDirty = true when track spending is enabled', async () => {
      const flow = createMockFlow({ prg: false, rng: false });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);
      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          prg: true,
          rng: true,
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when track spending is disabled', async () => {
      const flow = createMockFlow({ prg: true, rng: true });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          prg: false,
          rng: false,
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when track spending is restored to original', async () => {
      const flow = createMockFlow({ prg: false, rng: false });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          prg: true,
          rng: true,
        }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          prg: false,
          rng: false,
        }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Bank Name field (bnk)', () => {
    it('should set isDirty = true when bank name is changed', async () => {
      const flow = createMockFlow({ bnk: 'Original Bank' });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);
      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, bnk: 'New Bank' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when bank name is added', async () => {
      const flow = createMockFlow({ bnk: '' });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, bnk: 'Bank Name' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when bank name is cleared', async () => {
      const flow = createMockFlow({ bnk: 'Has Bank' });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, bnk: '' }));
      });

      expect(result.current.isDirty).toBe(true);
    });
  });

  describe('Schedules field (sch)', () => {
    it('should set isDirty = true when schedule amount is changed', async () => {
      const flow = createMockFlow({
        sch: [{ id: 'sch-1', amt: 10000, rep: true, weekly: false, evy: 1 }],
      });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);
      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.handleScheduleChange(0, {
          amt: 20000,
          rep: true,
          weekly: false,
          evy: 1,
        });
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when schedule frequency is changed', async () => {
      const flow = createMockFlow({
        sch: [{ id: 'sch-1', amt: 10000, rep: true, weekly: false, evy: 1 }],
      });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.handleScheduleChange(0, {
          amt: 10000,
          rep: true,
          weekly: true,
          evy: 1,
        });
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when schedule is added', async () => {
      const flow = createMockFlow({
        sch: [{ id: 'sch-1', amt: 10000, rep: true, weekly: false, evy: 1 }],
      });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.handleAddSchedule();
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when schedule is deleted', async () => {
      const flow = createMockFlow({
        sch: [
          { id: 'sch-1', amt: 10000, rep: true, weekly: false, evy: 1 },
          { id: 'sch-2', amt: 20000, rep: true, weekly: false, evy: 1 },
        ],
      });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.handleDeleteSchedule(1);
      });

      expect(result.current.isDirty).toBe(true);
    });
  });

  describe('Multiple field changes', () => {
    it('should set isDirty = true when multiple fields are changed', async () => {
      const flow = createMockFlow();
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          nm: 'New Name',
          des: 'New Description',
          auto: true,
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should remain isDirty = true if only some fields are restored', async () => {
      const flow = createMockFlow({ nm: 'Original', auto: false });
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          nm: 'Changed',
          auto: true,
        }));
      });
      expect(result.current.isDirty).toBe(true);

      // Restore only name, auto still changed
      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'Original' }));
      });
      expect(result.current.isDirty).toBe(true);

      // Restore auto too
      act(() => {
        result.current.setFormData((prev) => ({ ...prev, auto: false }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('New flow (Add mode)', () => {
    it('should set isDirty = true when name is entered for new flow', async () => {
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow: undefined }),
      );

      await waitForInit(result);
      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'New Flow' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when account is selected for new flow', async () => {
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow: undefined }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, act: 'account-123' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when category is selected for new flow', async () => {
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow: undefined }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          cat: 'category-123',
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when all fields are cleared for new flow', async () => {
      const { result } = renderHook(() =>
        useFlowForm({ ...defaultProps, flow: undefined }),
      );

      await waitForInit(result);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          nm: 'Test',
          act: 'account-123',
        }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          nm: '',
          act: '',
        }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Modal close and reopen', () => {
    it('should reset isDirty when modal closes and reopens', async () => {
      const flow = createMockFlow();
      const { result, rerender } = renderHook((props) => useFlowForm(props), {
        initialProps: { ...defaultProps, flow },
      });

      await waitForInit(result);

      // Make a change
      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'Changed' }));
      });
      expect(result.current.isDirty).toBe(true);

      // Close modal
      rerender({ ...defaultProps, flow, isOpen: false });

      // Reopen modal
      rerender({ ...defaultProps, flow, isOpen: true });

      await waitForInit(result);

      expect(result.current.isDirty).toBe(false);
    });
  });
});
