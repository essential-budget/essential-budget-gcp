/**
 * D3UpcomingBillsChart over real FlowEvent rows: upcoming unresolved expenses
 * within the selected period group into the legend by account, and a legend
 * double-click on an event row hands the ORIGINAL FlowEvent to the edit
 * opener.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type {
  Account,
  Category,
  FlowEvent,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils, TimeUnit } from '@my-eb-app/shared';

const { legendCapture } = vi.hoisted(() => ({
  legendCapture: {
    items: null as unknown,
    onItemDoubleClick: null as null | ((item: unknown) => void),
  },
}));

vi.mock('./ChartLayout', () => ({
  default: (p: { legend?: React.ReactNode; chart?: unknown }) => (
    <div data-testid="chart-layout">{p.legend}</div>
  ),
}));
vi.mock('./d3/TreeLegend', () => ({
  default: (p: {
    items: unknown;
    onItemDoubleClick?: (item: unknown) => void;
  }) => {
    legendCapture.items = p.items;
    legendCapture.onItemDoubleClick = p.onItemDoubleClick ?? null;
    return <div data-testid="legend" />;
  },
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ isMobile: false }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({
    palette: { pal: ['#111', '#222', '#333', '#444'], dis: '#999' },
    customTheme: { themeData: { light: { colors: {} }, dark: { colors: {} } } },
    isDark: false,
  }),
}));
vi.mock('@/core/hooks/useFontSize', () => ({
  useFontSize: () => ({ fontSize: 16 }),
}));
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async () => ({ value: null })),
    set: vi.fn(async () => undefined),
  },
}));

import D3UpcomingBillsChart from './D3UpcomingBillsChart';

const categories = [
  { id: 'cat-e', nm: 'Bills', typ: 'E' },
] as unknown as Category[];
const accounts = [{ id: 'acc-1', nm: 'Checking' }] as unknown as Account[];

function billEvent(daysAhead: number, nm: string): FlowEvent {
  const payOn = DateUtils.addTime(
    DateUtils.toDateAtNoon(new Date()),
    daysAhead,
    TimeUnit.Day,
  );
  return {
    header: false,
    id: `e-${nm}`,
    index: 0,
    schId: 'sch-1',
    pos: 1,
    nm,
    displayName: nm,
    sort: 0,
    amt: -50000,
    effAmt: -50000,
    remAmt: -50000,
    actAmt: -50000,
    txTotal: 0,
    sts: 'S',
    dueOn: payOn,
    payOn,
    adj: 0,
    totals: [],
    schedule: {},
    item: {
      id: `flow-${nm}`,
      nm,
      act: 'acc-1',
      cat: 'cat-e',
      category: categories[0],
      account: accounts[0],
    },
  } as unknown as FlowEvent;
}

beforeEach(() => {
  legendCapture.items = null;
  legendCapture.onItemDoubleClick = null;
});

describe('D3UpcomingBillsChart', () => {
  it('groups the period expenses into the legend and opens the edit path with the original event', async () => {
    const onEventDoubleClick = vi.fn();
    const electric = billEvent(3, 'Electric');

    render(
      <D3UpcomingBillsChart
        itemEvents={[electric, billEvent(5, 'Water')]}
        categories={categories}
        accounts={accounts}
        currency="USD"
        selectedPeriod="monthly"
        periodOffset={0}
        onEventDoubleClick={onEventDoubleClick}
      />,
    );

    await waitFor(() => expect(screen.getByTestId('legend')).toBeTruthy());
    await waitFor(() => expect(legendCapture.items).not.toBeNull());

    const json = JSON.stringify(legendCapture.items);
    expect(json).toContain('Checking');
    expect(json).toContain('Electric');
    expect(json).toContain('Water');

    // Legend double-click on the Electric row -> edit opener gets the event.
    const findEventRow = (nodes: any[]): any => {
      for (const n of nodes ?? []) {
        if (n?.metadata?.entity?.id === electric.id) return n;
        const hit = findEventRow(n?.children);
        if (hit) return hit;
      }
      return null;
    };
    const row = findEventRow(legendCapture.items as any[]);
    expect(row).not.toBeNull();
    expect(legendCapture.onItemDoubleClick).toBeInstanceOf(Function);

    legendCapture.onItemDoubleClick!(row);
    await waitFor(() =>
      expect(onEventDoubleClick).toHaveBeenCalledWith(
        expect.objectContaining({ id: electric.id }),
      ),
    );
  });
});
