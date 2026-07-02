/**
 * Render tests for the shared bill breakdown: grouping/subtotals, deep-link
 * navigation, and the compact/detail variant switch.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { BillDueDigestData } from '@my-eb-app/shared/schemas';

const mockNavigate = vi.fn();
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import NotificationBillBreakdown from './NotificationBillBreakdown';

const bills: BillDueDigestData['bills'] = [
  {
    budgetId: 'b1',
    budgetName: 'WF2',
    itemId: 'i1',
    itemName: 'Service Fee',
    amount: 1500,
    dueDate: '2026-06-30',
  },
  {
    budgetId: 'b1',
    budgetName: 'WF2',
    itemId: 'i2',
    itemName: 'Rent',
    amount: 130000,
    dueDate: '2026-07-01',
  },
  {
    budgetId: 'b2',
    budgetName: 'Sample Budget',
    itemId: 'i3',
    itemName: 'Dental Insurance',
    amount: 2412,
    dueDate: '2026-06-30',
  },
];

describe('NotificationBillBreakdown', () => {
  beforeEach(() => mockNavigate.mockClear());

  it('groups bills by budget with per-budget subtotals', () => {
    render(<NotificationBillBreakdown bills={bills} />);

    expect(screen.getByText('WF2')).toBeTruthy();
    expect(screen.getByText('Sample Budget')).toBeTruthy();
    expect(screen.getByText('Service Fee')).toBeTruthy();
    expect(screen.getByText('Rent')).toBeTruthy();
    // WF2 subtotal = 1500 + 130000 cents (unique: no single bill equals it).
    expect(screen.getByText('$1,315.00')).toBeTruthy();
    // Sample Budget's only bill is $24.12, so its subtotal matches the row.
    expect(screen.getAllByText('$24.12')).toHaveLength(2);
  });

  it('deep-links a bill row to that occurrence (itemId + dueDate) in the planner', () => {
    render(<NotificationBillBreakdown bills={bills} />);
    fireEvent.click(screen.getByText('Rent'));
    expect(mockNavigate).toHaveBeenCalledWith(
      '/tracker/budget/b1/planner?itemId=i2&dueDate=2026-07-01',
    );
  });

  it('links a budget group header to the planner without a selection', () => {
    render(<NotificationBillBreakdown bills={bills} />);
    fireEvent.click(screen.getByText('WF2'));
    expect(mockNavigate).toHaveBeenCalledWith('/tracker/budget/b1/planner');
  });

  it('applies the roomy detail variant when requested', () => {
    const { container } = render(
      <NotificationBillBreakdown bills={bills} variant="detail" />,
    );
    expect(container.querySelector('.bill-digest--detail')).toBeTruthy();
  });

  it('renders the compact variant by default (no detail modifier)', () => {
    const { container } = render(<NotificationBillBreakdown bills={bills} />);
    expect(container.querySelector('.bill-digest--detail')).toBeNull();
    expect(container.querySelector('.bill-digest')).toBeTruthy();
  });
});
