import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAccountForm } from './useAccountForm';
import type { Account } from '@my-eb-app/shared/types/budget-tracker';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';

/**
 * Tests for useAccountForm isDirty functionality.
 *
 * These tests verify that the "Discard Changes?" prompt appears when any field
 * is modified. The isDirty flag is used by canDismiss to determine whether to
 * show the confirmation dialog.
 *
 * Fields tested:
 * - nm (name)
 * - des (description)
 * - bal (balance)
 * - icn (icon)
 * - typ (account type: checking/savings)
 */

const createMockAccount = (overrides: Partial<Account> = {}): Account => ({
  id: 'acc-123',
  bgt: 'budget-123',
  nm: 'Test Account',
  des: 'Test description',
  bal: 10000, // $100.00 in minor units
  icn: BudgetingIcons.Landmark,
  sort: 1,
  typ: 'checking',
  upd: '2025-01-01T00:00:00Z',
  ...overrides,
});

describe('useAccountForm - isDirty for Discard Changes prompt', () => {
  const defaultProps = {
    accounts: [],
    isOpen: true,
    isEditing: true,
    currency: 'USD',
    budgetId: 'budget-123',
  };

  describe('Initial State', () => {
    it('should have isDirty = false when modal opens with existing account', () => {
      const account = createMockAccount();
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
      );

      expect(result.current.isDirty).toBe(false);
    });

    it('should have isDirty = false when modal opens for new account', () => {
      const { result } = renderHook(() =>
        useAccountForm({
          ...defaultProps,
          account: undefined,
          isEditing: false,
        }),
      );

      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Name field (nm)', () => {
    it('should set isDirty = true when name is changed', () => {
      const account = createMockAccount({ nm: 'Original Name' });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'Changed Name' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when name is restored to original', () => {
      const account = createMockAccount({ nm: 'Original Name' });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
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
      const account = createMockAccount({ nm: 'Account' });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'Accounts' }));
      });

      expect(result.current.isDirty).toBe(true);
    });
  });

  describe('Description field (des)', () => {
    it('should set isDirty = true when description is changed', () => {
      const account = createMockAccount({ des: 'Original description' });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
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
      const account = createMockAccount({ des: '' });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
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
      const account = createMockAccount({ des: 'Has description' });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, des: '' }));
      });

      expect(result.current.isDirty).toBe(true);
    });
  });

  describe('Balance field (bal)', () => {
    it('should set isDirty = true when balance is changed', () => {
      const account = createMockAccount({ bal: 10000 });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, bal: '$200.00' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when balance sign changes', () => {
      const account = createMockAccount({ bal: 10000 });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, bal: '-$100.00' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when balance becomes zero', () => {
      const account = createMockAccount({ bal: 10000 });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, bal: '$0.00' }));
      });

      expect(result.current.isDirty).toBe(true);
    });
  });

  describe('Icon field (icn)', () => {
    it('should set isDirty = true when icon is changed', () => {
      const account = createMockAccount({ icn: BudgetingIcons.Landmark });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          icn: BudgetingIcons.Wallet,
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when icon is restored to original', () => {
      const account = createMockAccount({ icn: BudgetingIcons.Landmark });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
      );

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          icn: BudgetingIcons.Wallet,
        }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          icn: BudgetingIcons.Landmark,
        }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Account Type field (typ)', () => {
    it('should set isDirty = true when type changes from checking to savings', () => {
      const account = createMockAccount({ typ: 'checking' });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, typ: 'savings' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = true when type changes from savings to checking', () => {
      const account = createMockAccount({ typ: 'savings' });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, typ: 'checking' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when type is restored to original', () => {
      const account = createMockAccount({ typ: 'checking' });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, typ: 'savings' }));
      });
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, typ: 'checking' }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('Multiple field changes', () => {
    it('should set isDirty = true when multiple fields are changed', () => {
      const account = createMockAccount();
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
      );

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          nm: 'New Name',
          des: 'New Description',
          typ: 'savings',
        }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should remain isDirty = true if only some fields are restored', () => {
      const account = createMockAccount({
        nm: 'Original',
        des: 'Original Desc',
      });
      const { result } = renderHook(() =>
        useAccountForm({ ...defaultProps, account }),
      );

      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          nm: 'Changed',
          des: 'Changed Desc',
        }));
      });
      expect(result.current.isDirty).toBe(true);

      // Restore only name, description still changed
      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'Original' }));
      });
      expect(result.current.isDirty).toBe(true);

      // Restore description too
      act(() => {
        result.current.setFormData((prev) => ({
          ...prev,
          des: 'Original Desc',
        }));
      });
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe('New account (Add mode)', () => {
    it('should set isDirty = true when name is entered for new account', () => {
      const { result } = renderHook(() =>
        useAccountForm({
          ...defaultProps,
          account: undefined,
          isEditing: false,
        }),
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'New Account' }));
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('should set isDirty = false when name is cleared for new account', () => {
      const { result } = renderHook(() =>
        useAccountForm({
          ...defaultProps,
          account: undefined,
          isEditing: false,
        }),
      );

      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'New Account' }));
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
      const account = createMockAccount();
      const { result, rerender } = renderHook(
        (props) => useAccountForm(props),
        { initialProps: { ...defaultProps, account } },
      );

      // Make a change
      act(() => {
        result.current.setFormData((prev) => ({ ...prev, nm: 'Changed' }));
      });
      expect(result.current.isDirty).toBe(true);

      // Close modal
      rerender({ ...defaultProps, account, isOpen: false });

      // Reopen modal
      rerender({ ...defaultProps, account, isOpen: true });

      expect(result.current.isDirty).toBe(false);
    });
  });
});
