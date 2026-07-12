/**
 * Planner AG Grid cell renderers over real FlowEvent-shaped rows:
 * AmountCellRenderer's tracked-with-transactions (struck-through budget +
 * remaining projection) vs plain paths, and NameWithBadgeCellRenderer's
 * name/badge/progress composition.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ICellRendererParams } from 'ag-grid-community';

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ currency: 'USD' }),
}));

import AmountCellRenderer from './AmountCellRenderer';
import NameWithBadgeCellRenderer from './NameWithBadgeCellRenderer';

const flowEventRow = (over: Record<string, unknown> = {}) => ({
  header: false,
  id: 'flow-1-1',
  pos: 1,
  schId: 'sch-1',
  nm: 'Groceries',
  amt: -50000,
  effAmt: -50000,
  remAmt: -20000,
  actAmt: -20000,
  txTotal: 30000,
  item: {
    id: 'flow-1',
    nm: 'Groceries',
    trk: true,
    category: { typ: 'E' },
  },
  ...over,
});

const params = (data: unknown, value: unknown) =>
  ({ data, value }) as unknown as ICellRendererParams;

describe('AmountCellRenderer', () => {
  it('renders nothing for header rows', () => {
    const { container } = render(
      <AmountCellRenderer {...params({ header: true }, -50000)} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows struck-through budget plus the remaining projection for tracked events with transactions', () => {
    render(<AmountCellRenderer {...params(flowEventRow(), -50000)} />);
    // Budget (struck through) and remaining projection both render.
    expect(screen.getByText('-$500.00')).toBeInTheDocument();
    expect(screen.getByText('-$200.00')).toBeInTheDocument();
  });

  it('shows the single effective amount for non-tracked events', () => {
    render(
      <AmountCellRenderer
        {...params(
          flowEventRow({ item: { id: 'flow-1', trk: false }, txTotal: 0 }),
          -50000,
        )}
      />,
    );
    expect(screen.getByText('-$500.00')).toBeInTheDocument();
    expect(screen.queryByText('-$200.00')).not.toBeInTheDocument();
  });
});

describe('NameWithBadgeCellRenderer', () => {
  it('renders the parsed flow name for a tracked event with spending progress', () => {
    render(
      <NameWithBadgeCellRenderer
        {...params(
          flowEventRow({
            periodStart: '2026-07-01',
            periodEnd: '2026-07-31',
          }),
          'Groceries (2)',
        )}
      />,
    );
    expect(screen.getByText('Groceries')).toBeInTheDocument();
    // Tracked event with transactions shows the spent actuals.
    expect(screen.getByText(/\$300\.00/)).toBeInTheDocument();
  });
});
