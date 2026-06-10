import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useBudgetForm } from './useBudgetForm';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

/**
 * Tests for useBudgetForm isDirty functionality.
 *
 * These tests verify that the "Discard Changes?" prompt appears when any field
 * is modified. The isDirty flag is used by canDismiss to determine whether to
 * show the confirmation dialog.
 *
 * Fields tested:
 * - name (budget name)
 * - thmId (theme ID)
 * - icnSetId (icon set ID)
 *
 * Note: cur (currency) is only editable in add mode and is covered by the
 * "any content = dirty" logic for new budgets.
 */

const createMockBudget = (overrides: Partial<Budget> = {}): Budget =>
  ({
    id: 'budget-123',
    nm: 'Test Budget',
    cur: 'USD',
    thmId: 'theme-default',
    icnSetId: 'icons-default',
    own: 'user-123',
    upd: '2025-01-01T00:00:00Z',
    ...overrides,
  }) as Budget;

describe('useBudgetForm - isDirty for Discard Changes prompt', () => {
  const defaultProps = {
    budgets: [],
    isOpen: true,
  };

  describe('Initial State', () => {
    it('should have isDirty = false when modal opens with existing budget', () => {
      const budget = createMockBudget();
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget }),
      );

      expect(result.current.isDirty).toBe(false);
    });

    it('should have isDirty = false when modal opens for new budget', () => {
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget: undefined }),
      );

      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Name field', () => {
    it('should set isDirty = true when name is changed', () => {
      const budget = createMockBudget({ nm: 'Original Name' });
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget }),
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          name: 'Changed Name',
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when name is restored to original', () => {
      const budget = createMockBudget({ nm: 'Original Name' });
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget }),
      );

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          name: 'Changed Name',
        }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          name: 'Original Name',
        }));
      });
      expect(result.current.isDirty).toBe(false);
    });

    it('should detect single character change in name', () => {
      const budget = createMockBudget({ nm: 'Budget' });
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, name: 'Budgets' }));
      });

      expect(result.current.isDirty).toBe(true);
    });
  });

  describe('Theme ID field (thmId)', () => {
    it('should set isDirty = true when theme is changed', () => {
      const budget = createMockBudget({ thmId: 'theme-1' });
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget }),
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, thmId: 'theme-2' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when theme is set from null', () => {
      const budget = createMockBudget({ thmId: null as any });
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, thmId: 'theme-new' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when theme is cleared', () => {
      const budget = createMockBudget({ thmId: 'theme-1' });
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, thmId: null }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when theme is restored to original', () => {
      const budget = createMockBudget({ thmId: 'theme-1' });
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, thmId: 'theme-2' }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, thmId: 'theme-1' }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Icon Set ID field (icnSetId)', () => {
    it('should set isDirty = true when icon set is changed', () => {
      const budget = createMockBudget({ icnSetId: 'icons-1' });
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget }),
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          icnSetId: 'icons-2',
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when icon set is set from null', () => {
      const budget = createMockBudget({ icnSetId: null as any });
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget }),
      );

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          icnSetId: 'icons-new',
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when icon set is cleared', () => {
      const budget = createMockBudget({ icnSetId: 'icons-1' });
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, icnSetId: null }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when icon set is restored to original', () => {
      const budget = createMockBudget({ icnSetId: 'icons-1' });
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget }),
      );

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          icnSetId: 'icons-2',
        }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          icnSetId: 'icons-1',
        }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Multiple field changes', () => {
    it('should set isDirty = true when multiple fields are changed', () => {
      const budget = createMockBudget();
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget }),
      );

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          name: 'New Name',
          thmId: 'new-theme',
          icnSetId: 'new-icons',
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should remain isDirty = true if only some fields are restored', () => {
      const budget = createMockBudget({ nm: 'Original', thmId: 'theme-1' });
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget }),
      );

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          name: 'Changed',
          thmId: 'theme-2',
        }));
      });
      expect(result.current.isDirty).toBe(true);

      // Restore only name, theme still changed
      act(() => {
        result.current.setFormData((prev) => ({ ...prev, name: 'Original' }));
      });
      expect(result.current.isDirty).toBe(true);

      // Restore theme too
      act(() => {
        result.current.setFormData((prev) => ({ ...prev, thmId: 'theme-1' }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('New budget (Add mode)', () => {
    it('should set isDirty = true when name is entered for new budget', () => {
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget: undefined }),
      );

      expect(result.current.isDirty).toBe(false);
      expect(result.current.isAddMode).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, name: 'New Budget' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when name is cleared for new budget', () => {
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget: undefined }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, name: 'New Budget' }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, name: '' }));
      });
      expect(result.current.isDirty).toBe(false);
    });

    it('should set isDirty = true for whitespace-only name trimmed to content', () => {
      const { result } = renderHook(() =>
        useBudgetForm({ ...defaultProps, budget: undefined }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, name: 'Test' }));
      });

      expect(result.current.isDirty).toBe(true);
    });
  });

  describe('Modal close and reopen', () => {
    it('should reset isDirty when modal closes and reopens', () => {
      const budget = createMockBudget();
      const { result, rerender } = renderHook((props) => useBudgetForm(props), {
        initialProps: { ...defaultProps, budget },
      });

      // Make a change
      act(() => {
        result.current.setFormData((prev) => ({ ...prev, name: 'Changed' }));
      });
      expect(result.current.isDirty).toBe(true);

      // Close modal
      rerender({ ...defaultProps, budget, isOpen: false });

      // Reopen modal
      rerender({ ...defaultProps, budget, isOpen: true });

      expect(result.current.isDirty).toBe(false);
    });
  });
});
