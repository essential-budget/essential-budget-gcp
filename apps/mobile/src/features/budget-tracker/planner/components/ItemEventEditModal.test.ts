import { describe, it, expect } from 'vitest';
import { ItemEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';

/**
 * Tests for ItemEventEditModal dirty detection functionality.
 *
 * These tests verify that the "Discard Changes?" prompt appears when any field
 * is modified. The hasFormChanges and hasTransactionChanges functions determine
 * whether to show the confirmation dialog.
 *
 * Form fields tested:
 * - nm (name)
 * - amt (amount as formatted string)
 * - payOn (ISO date string)
 * - act (account ID)
 * - cat (category ID)
 * - sts (status)
 * - des (description)
 * - xfr (transfer destination account)
 *
 * Transaction changes tested:
 * - Adding transactions
 * - Removing transactions
 * - Modifying transaction amount
 * - Modifying transaction date
 * - Modifying transaction description
 */

interface FormData {
  nm: string;
  amt: string;
  payOn: string;
  act: string;
  cat: string;
  sts: ItemEventStatus;
  des: string;
  xfr?: string;
}

interface Transaction {
  id: string;
  amount: number;
  date: Date;
  description?: string;
}

// Recreate the hasFormChanges logic from ItemEventEditModal
const hasFormChanges = (
  formData: FormData,
  originalFormData: FormData | null,
): boolean => {
  if (!originalFormData) return false;

  return (
    formData.nm !== originalFormData.nm ||
    formData.amt !== originalFormData.amt ||
    formData.payOn !== originalFormData.payOn ||
    formData.act !== originalFormData.act ||
    formData.cat !== originalFormData.cat ||
    formData.sts !== originalFormData.sts ||
    formData.des !== originalFormData.des ||
    formData.xfr !== originalFormData.xfr
  );
};

// Recreate the hasTransactionChanges logic from ItemEventEditModal
const hasTransactionChanges = (
  transactions: Transaction[],
  originalTransactions: Transaction[],
): boolean => {
  if (transactions.length !== originalTransactions.length) {
    return true;
  }

  return !transactions.every((tx, index) => {
    const originalTx = originalTransactions[index];
    return (
      originalTx &&
      tx.id === originalTx.id &&
      tx.amount === originalTx.amount &&
      DateUtils.compare(tx.date, originalTx.date) === 0 &&
      tx.description === originalTx.description
    );
  });
};

const createFormData = (overrides: Partial<FormData> = {}): FormData => ({
  nm: 'Test Item Event',
  amt: '$100.00',
  payOn: '2025-01-15T12:00:00.000Z',
  act: 'account-123',
  cat: 'category-123',
  sts: ItemEventStatus.Scheduled,
  des: 'Test description',
  xfr: undefined,
  ...overrides,
});

const createTransaction = (
  overrides: Partial<Transaction> = {},
): Transaction => ({
  id: 'tx-123',
  amount: 5000,
  date: new Date('2025-01-10T12:00:00.000Z'),
  description: 'Test transaction',
  ...overrides,
});

describe('ItemEventEditModal - hasFormChanges for Discard Changes prompt', () => {
  describe('Initial State', () => {
    it('should return false when originalFormData is null', () => {
      const formData = createFormData();
      expect(hasFormChanges(formData, null)).toBe(false);
    });

    it('should return false when form data matches original', () => {
      const formData = createFormData();
      const originalFormData = createFormData();
      expect(hasFormChanges(formData, originalFormData)).toBe(false);
    });
  });

  describe('Name field (nm)', () => {
    it('should return true when name is changed', () => {
      const originalFormData = createFormData({ nm: 'Original Name' });
      const formData = createFormData({ nm: 'Changed Name' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return false when name is restored to original', () => {
      const originalFormData = createFormData({ nm: 'Original Name' });
      const formData = createFormData({ nm: 'Original Name' });
      expect(hasFormChanges(formData, originalFormData)).toBe(false);
    });

    it('should detect single character change in name', () => {
      const originalFormData = createFormData({ nm: 'Rent Payment' });
      const formData = createFormData({ nm: 'Rent Payments' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should detect name cleared to empty', () => {
      const originalFormData = createFormData({ nm: 'Has Name' });
      const formData = createFormData({ nm: '' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });
  });

  describe('Amount field (amt)', () => {
    it('should return true when amount is changed', () => {
      const originalFormData = createFormData({ amt: '$100.00' });
      const formData = createFormData({ amt: '$200.00' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return false when amount is restored to original', () => {
      const originalFormData = createFormData({ amt: '$100.00' });
      const formData = createFormData({ amt: '$100.00' });
      expect(hasFormChanges(formData, originalFormData)).toBe(false);
    });

    it('should detect small amount change', () => {
      const originalFormData = createFormData({ amt: '$100.00' });
      const formData = createFormData({ amt: '$100.01' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should detect amount cleared to zero', () => {
      const originalFormData = createFormData({ amt: '$100.00' });
      const formData = createFormData({ amt: '$0.00' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });
  });

  describe('Pay On date field (payOn)', () => {
    it('should return true when pay on date is changed', () => {
      const originalFormData = createFormData({
        payOn: '2025-01-15T12:00:00.000Z',
      });
      const formData = createFormData({ payOn: '2025-01-20T12:00:00.000Z' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return false when pay on date is restored to original', () => {
      const originalFormData = createFormData({
        payOn: '2025-01-15T12:00:00.000Z',
      });
      const formData = createFormData({ payOn: '2025-01-15T12:00:00.000Z' });
      expect(hasFormChanges(formData, originalFormData)).toBe(false);
    });

    it('should detect date change to different month', () => {
      const originalFormData = createFormData({
        payOn: '2025-01-15T12:00:00.000Z',
      });
      const formData = createFormData({ payOn: '2025-02-15T12:00:00.000Z' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should detect date change to different year', () => {
      const originalFormData = createFormData({
        payOn: '2025-01-15T12:00:00.000Z',
      });
      const formData = createFormData({ payOn: '2026-01-15T12:00:00.000Z' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });
  });

  describe('Account field (act)', () => {
    it('should return true when account is changed', () => {
      const originalFormData = createFormData({ act: 'account-1' });
      const formData = createFormData({ act: 'account-2' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return false when account is restored to original', () => {
      const originalFormData = createFormData({ act: 'account-1' });
      const formData = createFormData({ act: 'account-1' });
      expect(hasFormChanges(formData, originalFormData)).toBe(false);
    });
  });

  describe('Category field (cat)', () => {
    it('should return true when category is changed', () => {
      const originalFormData = createFormData({ cat: 'category-1' });
      const formData = createFormData({ cat: 'category-2' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return false when category is restored to original', () => {
      const originalFormData = createFormData({ cat: 'category-1' });
      const formData = createFormData({ cat: 'category-1' });
      expect(hasFormChanges(formData, originalFormData)).toBe(false);
    });
  });

  describe('Status field (sts)', () => {
    it('should return true when status changes from Scheduled to Paid', () => {
      const originalFormData = createFormData({
        sts: ItemEventStatus.Scheduled,
      });
      const formData = createFormData({ sts: ItemEventStatus.Paid });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return true when status changes from Scheduled to Resolved', () => {
      const originalFormData = createFormData({
        sts: ItemEventStatus.Scheduled,
      });
      const formData = createFormData({ sts: ItemEventStatus.Resolved });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return true when status changes from Paid to Scheduled', () => {
      const originalFormData = createFormData({ sts: ItemEventStatus.Paid });
      const formData = createFormData({ sts: ItemEventStatus.Scheduled });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return false when status is restored to original', () => {
      const originalFormData = createFormData({
        sts: ItemEventStatus.Scheduled,
      });
      const formData = createFormData({ sts: ItemEventStatus.Scheduled });
      expect(hasFormChanges(formData, originalFormData)).toBe(false);
    });
  });

  describe('Description field (des)', () => {
    it('should return true when description is changed', () => {
      const originalFormData = createFormData({ des: 'Original notes' });
      const formData = createFormData({ des: 'Changed notes' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return true when description is added to empty', () => {
      const originalFormData = createFormData({ des: '' });
      const formData = createFormData({ des: 'Added notes' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return true when description is cleared', () => {
      const originalFormData = createFormData({ des: 'Has notes' });
      const formData = createFormData({ des: '' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return false when description is restored to original', () => {
      const originalFormData = createFormData({ des: 'Same notes' });
      const formData = createFormData({ des: 'Same notes' });
      expect(hasFormChanges(formData, originalFormData)).toBe(false);
    });
  });

  describe('Transfer destination field (xfr)', () => {
    it('should return true when transfer destination is set', () => {
      const originalFormData = createFormData({ xfr: undefined });
      const formData = createFormData({ xfr: 'account-dest' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return true when transfer destination is changed', () => {
      const originalFormData = createFormData({ xfr: 'account-1' });
      const formData = createFormData({ xfr: 'account-2' });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return true when transfer destination is cleared', () => {
      const originalFormData = createFormData({ xfr: 'account-dest' });
      const formData = createFormData({ xfr: undefined });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return false when transfer destination is restored to original', () => {
      const originalFormData = createFormData({ xfr: 'account-dest' });
      const formData = createFormData({ xfr: 'account-dest' });
      expect(hasFormChanges(formData, originalFormData)).toBe(false);
    });
  });

  describe('Multiple field changes', () => {
    it('should return true when multiple fields are changed', () => {
      const originalFormData = createFormData();
      const formData = createFormData({
        nm: 'New Name',
        amt: '$500.00',
        sts: ItemEventStatus.Paid,
      });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return true if only some fields are restored', () => {
      const originalFormData = createFormData({
        nm: 'Original',
        sts: ItemEventStatus.Scheduled,
      });
      // Name restored but status still changed
      const formData = createFormData({
        nm: 'Original',
        sts: ItemEventStatus.Paid,
      });
      expect(hasFormChanges(formData, originalFormData)).toBe(true);
    });

    it('should return false when all fields are restored', () => {
      const originalFormData = createFormData({
        nm: 'Original',
        amt: '$100.00',
        sts: ItemEventStatus.Scheduled,
      });
      const formData = createFormData({
        nm: 'Original',
        amt: '$100.00',
        sts: ItemEventStatus.Scheduled,
      });
      expect(hasFormChanges(formData, originalFormData)).toBe(false);
    });
  });
});

describe('ItemEventEditModal - hasTransactionChanges for Discard Changes prompt', () => {
  describe('Transaction count changes', () => {
    it('should return false when both arrays are empty', () => {
      expect(hasTransactionChanges([], [])).toBe(false);
    });

    it('should return true when transaction is added', () => {
      const original: Transaction[] = [];
      const current = [createTransaction()];
      expect(hasTransactionChanges(current, original)).toBe(true);
    });

    it('should return true when transaction is removed', () => {
      const original = [createTransaction()];
      const current: Transaction[] = [];
      expect(hasTransactionChanges(current, original)).toBe(true);
    });

    it('should return true when multiple transactions are added', () => {
      const original = [createTransaction({ id: 'tx-1' })];
      const current = [
        createTransaction({ id: 'tx-1' }),
        createTransaction({ id: 'tx-2' }),
        createTransaction({ id: 'tx-3' }),
      ];
      expect(hasTransactionChanges(current, original)).toBe(true);
    });
  });

  describe('Transaction ID changes', () => {
    it('should return true when transaction ID changes', () => {
      const original = [createTransaction({ id: 'tx-old' })];
      const current = [createTransaction({ id: 'tx-new' })];
      expect(hasTransactionChanges(current, original)).toBe(true);
    });

    it('should return false when transaction IDs match', () => {
      const original = [createTransaction({ id: 'tx-123' })];
      const current = [createTransaction({ id: 'tx-123' })];
      expect(hasTransactionChanges(current, original)).toBe(false);
    });
  });

  describe('Transaction amount changes', () => {
    it('should return true when transaction amount is changed', () => {
      const original = [createTransaction({ id: 'tx-1', amount: 5000 })];
      const current = [createTransaction({ id: 'tx-1', amount: 7500 })];
      expect(hasTransactionChanges(current, original)).toBe(true);
    });

    it('should return true when transaction amount is zeroed', () => {
      const original = [createTransaction({ id: 'tx-1', amount: 5000 })];
      const current = [createTransaction({ id: 'tx-1', amount: 0 })];
      expect(hasTransactionChanges(current, original)).toBe(true);
    });

    it('should return false when transaction amount matches', () => {
      const original = [createTransaction({ id: 'tx-1', amount: 5000 })];
      const current = [createTransaction({ id: 'tx-1', amount: 5000 })];
      expect(hasTransactionChanges(current, original)).toBe(false);
    });
  });

  describe('Transaction date changes', () => {
    it('should return true when transaction date is changed', () => {
      const original = [
        createTransaction({
          id: 'tx-1',
          date: new Date('2025-01-10T12:00:00.000Z'),
        }),
      ];
      const current = [
        createTransaction({
          id: 'tx-1',
          date: new Date('2025-01-15T12:00:00.000Z'),
        }),
      ];
      expect(hasTransactionChanges(current, original)).toBe(true);
    });

    it('should return false when transaction date matches', () => {
      const date = new Date('2025-01-10T12:00:00.000Z');
      const original = [createTransaction({ id: 'tx-1', date })];
      const current = [
        createTransaction({
          id: 'tx-1',
          date: new Date('2025-01-10T12:00:00.000Z'),
        }),
      ];
      expect(hasTransactionChanges(current, original)).toBe(false);
    });
  });

  describe('Transaction description changes', () => {
    it('should return true when transaction description is changed', () => {
      const original = [
        createTransaction({ id: 'tx-1', description: 'Original desc' }),
      ];
      const current = [
        createTransaction({ id: 'tx-1', description: 'Changed desc' }),
      ];
      expect(hasTransactionChanges(current, original)).toBe(true);
    });

    it('should return true when transaction description is added', () => {
      const original = [
        createTransaction({ id: 'tx-1', description: undefined }),
      ];
      const current = [
        createTransaction({ id: 'tx-1', description: 'Added desc' }),
      ];
      expect(hasTransactionChanges(current, original)).toBe(true);
    });

    it('should return true when transaction description is cleared', () => {
      const original = [
        createTransaction({ id: 'tx-1', description: 'Has desc' }),
      ];
      const current = [
        createTransaction({ id: 'tx-1', description: undefined }),
      ];
      expect(hasTransactionChanges(current, original)).toBe(true);
    });

    it('should return false when transaction description matches', () => {
      const original = [
        createTransaction({ id: 'tx-1', description: 'Same desc' }),
      ];
      const current = [
        createTransaction({ id: 'tx-1', description: 'Same desc' }),
      ];
      expect(hasTransactionChanges(current, original)).toBe(false);
    });
  });

  describe('Multiple transaction changes', () => {
    it('should return true when one of multiple transactions is modified', () => {
      const original = [
        createTransaction({ id: 'tx-1', amount: 5000 }),
        createTransaction({ id: 'tx-2', amount: 3000 }),
        createTransaction({ id: 'tx-3', amount: 2000 }),
      ];
      // Only middle transaction is changed
      const current = [
        createTransaction({ id: 'tx-1', amount: 5000 }),
        createTransaction({ id: 'tx-2', amount: 4000 }),
        createTransaction({ id: 'tx-3', amount: 2000 }),
      ];
      expect(hasTransactionChanges(current, original)).toBe(true);
    });

    it('should return false when all transactions match', () => {
      const date = new Date('2025-01-10T12:00:00.000Z');
      const original = [
        createTransaction({ id: 'tx-1', amount: 5000, date }),
        createTransaction({ id: 'tx-2', amount: 3000, date }),
      ];
      const current = [
        createTransaction({
          id: 'tx-1',
          amount: 5000,
          date: new Date('2025-01-10T12:00:00.000Z'),
        }),
        createTransaction({
          id: 'tx-2',
          amount: 3000,
          date: new Date('2025-01-10T12:00:00.000Z'),
        }),
      ];
      expect(hasTransactionChanges(current, original)).toBe(false);
    });

    it('should return true when transaction order changes', () => {
      const date = new Date('2025-01-10T12:00:00.000Z');
      const original = [
        createTransaction({ id: 'tx-1', amount: 5000, date }),
        createTransaction({ id: 'tx-2', amount: 3000, date }),
      ];
      // Swapped order
      const current = [
        createTransaction({ id: 'tx-2', amount: 3000, date }),
        createTransaction({ id: 'tx-1', amount: 5000, date }),
      ];
      expect(hasTransactionChanges(current, original)).toBe(true);
    });
  });

  describe('Restoring transactions', () => {
    it('should return false when transaction is restored to original value', () => {
      const date = new Date('2025-01-10T12:00:00.000Z');
      const original = [
        createTransaction({
          id: 'tx-1',
          amount: 5000,
          date,
          description: 'Original',
        }),
      ];
      // After editing and restoring to original values
      const current = [
        createTransaction({
          id: 'tx-1',
          amount: 5000,
          date: new Date('2025-01-10T12:00:00.000Z'),
          description: 'Original',
        }),
      ];
      expect(hasTransactionChanges(current, original)).toBe(false);
    });
  });
});

describe('ItemEventEditModal - canDismissModal combined logic', () => {
  // This tests the combined logic that canDismissModal uses
  const shouldShowDiscardPrompt = (
    formData: FormData,
    originalFormData: FormData | null,
    transactions: Transaction[],
    originalTransactions: Transaction[],
    isTrackingEnabled: boolean,
  ): boolean => {
    const formChanged = hasFormChanges(formData, originalFormData);
    const transactionsChanged =
      isTrackingEnabled &&
      hasTransactionChanges(transactions, originalTransactions);
    return formChanged || transactionsChanged;
  };

  it('should not show prompt when nothing is changed', () => {
    const formData = createFormData();
    const originalFormData = createFormData();
    expect(
      shouldShowDiscardPrompt(formData, originalFormData, [], [], true),
    ).toBe(false);
  });

  it('should show prompt when only form is changed', () => {
    const originalFormData = createFormData({ nm: 'Original' });
    const formData = createFormData({ nm: 'Changed' });
    expect(
      shouldShowDiscardPrompt(formData, originalFormData, [], [], true),
    ).toBe(true);
  });

  it('should show prompt when only transactions are changed', () => {
    const formData = createFormData();
    const originalFormData = createFormData();
    const current = [createTransaction()];
    expect(
      shouldShowDiscardPrompt(formData, originalFormData, current, [], true),
    ).toBe(true);
  });

  it('should show prompt when both form and transactions are changed', () => {
    const originalFormData = createFormData({ nm: 'Original' });
    const formData = createFormData({ nm: 'Changed' });
    const current = [createTransaction()];
    expect(
      shouldShowDiscardPrompt(formData, originalFormData, current, [], true),
    ).toBe(true);
  });

  it('should not check transactions when tracking is disabled', () => {
    const formData = createFormData();
    const originalFormData = createFormData();
    const current = [createTransaction()];
    // Tracking disabled - transaction changes should be ignored
    expect(
      shouldShowDiscardPrompt(formData, originalFormData, current, [], false),
    ).toBe(false);
  });

  it('should show prompt for form changes even when tracking is disabled', () => {
    const originalFormData = createFormData({ nm: 'Original' });
    const formData = createFormData({ nm: 'Changed' });
    expect(
      shouldShowDiscardPrompt(formData, originalFormData, [], [], false),
    ).toBe(true);
  });
});
