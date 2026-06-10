import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useCategoryForm } from './useCategoryForm';
import type { Category } from '@my-eb-app/shared/types/budget-tracker';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';

/**
 * Tests for useCategoryForm isDirty functionality.
 *
 * These tests verify that the "Discard Changes?" prompt appears when any field
 * is modified. The isDirty flag is used by canDismiss to determine whether to
 * show the confirmation dialog.
 *
 * Fields tested:
 * - nm (name)
 * - des (description)
 * - typ (category type: E/I/T for Expense/Income/Transfer)
 * - icn (icon)
 * - par (parent category ID)
 */

const createMockCategory = (overrides: Partial<Category> = {}): Category => ({
  id: 'cat-123',
  bgt: 'budget-123',
  nm: 'Test Category',
  des: 'Test description',
  typ: 'E',
  icn: BudgetingIcons.FolderKanban,
  sort: 1,
  par: '',
  upd: '2025-01-01T00:00:00Z',
  ...overrides,
});

describe('useCategoryForm - isDirty for Discard Changes prompt', () => {
  const defaultProps = {
    categories: [],
    isOpen: true,
    isEditing: true,
    isSaving: false,
    budgetId: 'budget-123',
  };

  describe('Initial State', () => {
    it('should have isDirty = false when modal opens with existing category', () => {
      const category = createMockCategory();
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      expect(result.current.isDirty).toBe(false);
    });

    it('should have isDirty = false when modal opens for new category', () => {
      const { result } = renderHook(() =>
        useCategoryForm({
          ...defaultProps,
          category: undefined,
          isEditing: false,
        }),
      );

      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Name field (nm)', () => {
    it('should set isDirty = true when name is changed', () => {
      const category = createMockCategory({ nm: 'Original Name' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'Changed Name' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when name is restored to original', () => {
      const category = createMockCategory({ nm: 'Original Name' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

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

    it('should detect single character change in name', () => {
      const category = createMockCategory({ nm: 'Groceries' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'Grocery' }));
      });

      expect(result.current.isDirty).toBe(true);
    });
  });

  describe('Description field (des)', () => {
    it('should set isDirty = true when description is changed', () => {
      const category = createMockCategory({ des: 'Original description' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          des: 'New description',
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when description is added to empty', () => {
      const category = createMockCategory({ des: '' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          des: 'Added description',
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when description is cleared', () => {
      const category = createMockCategory({ des: 'Has description' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, des: '' }));
      });

      expect(result.current.isDirty).toBe(true);
    });
  });

  describe('Type field (typ)', () => {
    it('should set isDirty = true when type changes from Expense to Income', () => {
      const category = createMockCategory({ typ: 'E' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.handleTypeChange('I');
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when type changes from Expense to Transfer', () => {
      const category = createMockCategory({ typ: 'E' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      act(() => {
        result.current.handleTypeChange('T');
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when type changes from Income to Expense', () => {
      const category = createMockCategory({ typ: 'I' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      act(() => {
        result.current.handleTypeChange('E');
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when type is restored to original', () => {
      const category = createMockCategory({ typ: 'E' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      act(() => {
        result.current.handleTypeChange('I');
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.handleTypeChange('E');
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Icon field (icn)', () => {
    it('should set isDirty = true when icon is changed', () => {
      const category = createMockCategory({ icn: BudgetingIcons.FolderKanban });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          icn: BudgetingIcons.ShoppingCart,
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when icon is restored to original', () => {
      const category = createMockCategory({ icn: BudgetingIcons.FolderKanban });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          icn: BudgetingIcons.ShoppingCart,
        }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          icn: BudgetingIcons.FolderKanban,
        }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Parent Category field (par)', () => {
    it('should set isDirty = true when parent category is set', () => {
      const category = createMockCategory({ par: '' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          par: 'parent-cat-123',
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when parent category is changed', () => {
      const category = createMockCategory({ par: 'parent-1' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, par: 'parent-2' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when parent category is removed', () => {
      const category = createMockCategory({ par: 'parent-cat-123' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, par: '' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when parent is restored to original', () => {
      const category = createMockCategory({ par: 'parent-1' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, par: 'parent-2' }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, par: 'parent-1' }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Multiple field changes', () => {
    it('should set isDirty = true when multiple fields are changed', () => {
      const category = createMockCategory();
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          nm: 'New Name',
          des: 'New Description',
        }));
        result.current.handleTypeChange('I');
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should remain isDirty = true if only some fields are restored', () => {
      const category = createMockCategory({ nm: 'Original', typ: 'E' });
      const { result } = renderHook(() =>
        useCategoryForm({ ...defaultProps, category }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'Changed' }));
        result.current.handleTypeChange('I');
      });
      expect(result.current.isDirty).toBe(true);

      // Restore only name, type still changed
      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'Original' }));
      });
      expect(result.current.isDirty).toBe(true);

      // Restore type too
      act(() => {
        result.current.handleTypeChange('E');
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('New category (Add mode)', () => {
    it('should set isDirty = true when name is entered for new category', () => {
      const { result } = renderHook(() =>
        useCategoryForm({
          ...defaultProps,
          category: undefined,
          isEditing: false,
        }),
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'New Category' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when name is cleared for new category', () => {
      const { result } = renderHook(() =>
        useCategoryForm({
          ...defaultProps,
          category: undefined,
          isEditing: false,
        }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'New Category' }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: '' }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Modal close and reopen', () => {
    it('should reset isDirty when modal closes and reopens', () => {
      const category = createMockCategory();
      const { result, rerender } = renderHook(
        (props) => useCategoryForm(props),
        { initialProps: { ...defaultProps, category } },
      );

      // Make a change
      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'Changed' }));
      });
      expect(result.current.isDirty).toBe(true);

      // Close modal
      rerender({ ...defaultProps, category, isOpen: false });

      // Reopen modal
      rerender({ ...defaultProps, category, isOpen: true });

      expect(result.current.isDirty).toBe(false);
    });
  });
});

describe('useCategoryForm - Type Inheritance', () => {
  const defaultProps = {
    categories: [] as Category[],
    isOpen: true,
    isEditing: false,
    isSaving: false,
    budgetId: 'budget-123',
  };

  describe('isSubcategory', () => {
    it('should be false when category has no parent', () => {
      const category = createMockCategory({ par: '' });
      const props = { ...defaultProps, category, isEditing: true };
      const { result } = renderHook(() => useCategoryForm(props));

      expect(result.current.isSubcategory).toBe(false);
    });

    it('should be true when category has a parent', () => {
      const category = createMockCategory({ par: 'parent-123' });
      const props = { ...defaultProps, category, isEditing: true };
      const { result } = renderHook(() => useCategoryForm(props));

      expect(result.current.isSubcategory).toBe(true);
    });

    it('should update when parent is added', () => {
      const category = createMockCategory({ par: '' });
      const parentCategory = createMockCategory({ id: 'parent-123', typ: 'I' });
      const categories = [parentCategory];
      const props = { ...defaultProps, category, categories, isEditing: true };
      const { result } = renderHook(() => useCategoryForm(props));

      expect(result.current.isSubcategory).toBe(false);

      act(() => {
        result.current.handleParentChange('parent-123');
      });

      expect(result.current.isSubcategory).toBe(true);
    });

    it('should update when parent is removed', () => {
      const category = createMockCategory({ par: 'parent-123' });
      const props = { ...defaultProps, category, isEditing: true };
      const { result } = renderHook(() => useCategoryForm(props));

      expect(result.current.isSubcategory).toBe(true);

      act(() => {
        result.current.handleParentChange(undefined);
      });

      expect(result.current.isSubcategory).toBe(false);
    });
  });

  describe('handleParentChange - Type Inheritance', () => {
    it('should inherit type from parent when parent is set', () => {
      const category = createMockCategory({ par: '', typ: 'E' });
      const incomeParent = createMockCategory({
        id: 'income-parent',
        typ: 'I',
      });
      const categories = [incomeParent];
      const props = { ...defaultProps, category, categories, isEditing: true };
      const { result } = renderHook(() => useCategoryForm(props));

      expect(result.current.formData.typ).toBe('E');

      act(() => {
        result.current.handleParentChange('income-parent');
      });

      expect(result.current.formData.par).toBe('income-parent');
      expect(result.current.formData.typ).toBe('I');
    });

    it('should inherit Transfer type from parent', () => {
      const category = createMockCategory({ par: '', typ: 'E' });
      const transferParent = createMockCategory({
        id: 'transfer-parent',
        typ: 'T',
      });
      const categories = [transferParent];
      const props = { ...defaultProps, category, categories, isEditing: true };
      const { result } = renderHook(() => useCategoryForm(props));

      act(() => {
        result.current.handleParentChange('transfer-parent');
      });

      expect(result.current.formData.typ).toBe('T');
    });

    it('should keep current type when moving to top-level', () => {
      const category = createMockCategory({ par: 'parent-123', typ: 'I' });
      const props = { ...defaultProps, category, isEditing: true };
      const { result } = renderHook(() => useCategoryForm(props));

      expect(result.current.formData.typ).toBe('I');

      act(() => {
        result.current.handleParentChange(undefined);
      });

      expect(result.current.formData.par).toBe('');
      expect(result.current.formData.typ).toBe('I'); // Type preserved
    });

    it('should update type when switching between parents of different types', () => {
      const category = createMockCategory({ par: '', typ: 'E' });
      const incomeParent = createMockCategory({
        id: 'income-parent',
        typ: 'I',
      });
      const expenseParent = createMockCategory({
        id: 'expense-parent',
        typ: 'E',
      });
      const categories = [incomeParent, expenseParent];
      const props = { ...defaultProps, category, categories, isEditing: true };
      const { result } = renderHook(() => useCategoryForm(props));

      // Set to Income parent
      act(() => {
        result.current.handleParentChange('income-parent');
      });
      expect(result.current.formData.typ).toBe('I');

      // Switch to Expense parent
      act(() => {
        result.current.handleParentChange('expense-parent');
      });
      expect(result.current.formData.typ).toBe('E');
    });
  });

  describe('New subcategory - Type Inheritance on Init', () => {
    it('should inherit type from parentCategory when creating new subcategory', () => {
      const incomeParent = createMockCategory({
        id: 'income-parent',
        typ: 'I',
        par: '',
      });
      const categories = [incomeParent];
      const props = {
        ...defaultProps,
        parentCategory: incomeParent,
        categories,
        isEditing: false,
      };
      const { result } = renderHook(() => useCategoryForm(props));

      expect(result.current.formData.par).toBe('income-parent');
      expect(result.current.formData.typ).toBe('I');
    });

    it('should inherit Transfer type from parentCategory', () => {
      const transferParent = createMockCategory({
        id: 'transfer-parent',
        typ: 'T',
        par: '',
      });
      const categories = [transferParent];
      const props = {
        ...defaultProps,
        parentCategory: transferParent,
        categories,
        isEditing: false,
      };
      const { result } = renderHook(() => useCategoryForm(props));

      expect(result.current.formData.typ).toBe('T');
    });

    it('should default to Expense type when no parentCategory', () => {
      const props = {
        ...defaultProps,
        parentCategory: undefined,
        isEditing: false,
      };
      const { result } = renderHook(() => useCategoryForm(props));

      expect(result.current.formData.par).toBe('');
      expect(result.current.formData.typ).toBe('E');
    });
  });

  describe('hasChildren', () => {
    it('should be false for category without children', () => {
      const category = createMockCategory({ id: 'cat-1' });
      const categories = [category];
      const props = { ...defaultProps, category, categories, isEditing: true };
      const { result } = renderHook(() => useCategoryForm(props));

      expect(result.current.hasChildren).toBe(false);
    });

    it('should be true for category with children', () => {
      const parentCat = createMockCategory({ id: 'parent-cat' });
      const childCat = createMockCategory({
        id: 'child-cat',
        par: 'parent-cat',
      });
      const categories = [parentCat, childCat];
      const props = {
        ...defaultProps,
        category: parentCat,
        categories,
        isEditing: true,
      };
      const { result } = renderHook(() => useCategoryForm(props));

      expect(result.current.hasChildren).toBe(true);
    });

    it('should be false when not editing', () => {
      const parentCat = createMockCategory({ id: 'parent-cat' });
      const childCat = createMockCategory({
        id: 'child-cat',
        par: 'parent-cat',
      });
      const categories = [parentCat, childCat];
      const props = {
        ...defaultProps,
        category: parentCat,
        categories,
        isEditing: false,
      };
      const { result } = renderHook(() => useCategoryForm(props));

      expect(result.current.hasChildren).toBe(false);
    });
  });
});
