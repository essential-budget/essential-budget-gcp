/**
 * HistoryGrid column copy (flow-terminology slice 2.2).
 *
 * The History page's parent-name column ('nm') must be headed "Flow", the
 * same header its twin in FlowsGrid uses. The grid renders through the REAL
 * getHistoryColumns config (the component's default-columns path); only the
 * DataGrid shell and the app contexts are stubbed.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ currency: 'USD' }),
}));
vi.mock('@/core/contexts/DateFormatContext', () => ({
  useDateFormatContext: () => ({ dateFormat: 'short' }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({
    palette: { inc: '#10b981', pal: ['#3b82f6', '#ef4444'] },
    backgroundColor: '#ffffff',
  }),
}));

// DataGrid stub: render each column as "key:headerName" so the header copy
// the real config produces is assertable.
vi.mock('@/core/components/DataGrid', () => ({
  DataGrid: ({ columns, rows }: any) => (
    <div>
      <div data-testid="grid-columns">
        {columns.map((c: any) => `${c.key}:${c.headerName}`).join(',')}
      </div>
      {rows.map((row: any) => (
        <div key={row.id} data-testid={`row-${row.id}`}>
          {row.nm}
        </div>
      ))}
    </div>
  ),
}));

import HistoryItemsGrid from './HistoryGrid';

function makeHistoryItem(): HistoryItem {
  return {
    id: 'h-1',
    nm: 'Rent',
    amt: 5000,
    sts: 'R',
    dt: new Date('2026-04-01T12:00:00.000Z'),
    due: new Date('2026-04-01T12:00:00.000Z'),
    upd: '2026-04-01T12:00:00.000Z',
  } as unknown as HistoryItem;
}

describe('HistoryGrid columns', () => {
  it('heads the parent-name column "Flow" (not "Item")', () => {
    render(<HistoryItemsGrid historyItems={[makeHistoryItem()]} />);

    const headers = screen.getByTestId('grid-columns').textContent ?? '';
    expect(headers).toContain('nm:Flow');
    expect(headers).not.toContain('nm:Item');
    expect(headers).not.toContain(':Item');
    expect(screen.getByTestId('row-h-1').textContent).toBe('Rent');
  });
});
