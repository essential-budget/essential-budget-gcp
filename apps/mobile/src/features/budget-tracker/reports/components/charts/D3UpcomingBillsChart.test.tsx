/**
 * D3UpcomingBillsChart over real FlowEvent rows: upcoming unresolved expenses
 * within the selected period group into the legend by account, and a legend
 * double-click on an event row hands the ORIGINAL FlowEvent to the edit
 * opener.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import type {
  Account,
  Category,
  FlowEvent,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils, TimeUnit } from '@my-eb-app/shared';

const { legendCapture, themeState } = vi.hoisted(() => ({
  legendCapture: {
    items: null as unknown,
    onItemDoubleClick: null as null | ((item: unknown) => void),
  },
  // Mutable so a test can flip the app into dark mode. The two variants carry
  // DIFFERENT danger colours, which is the whole point: the chart must read
  // the one matching the active mode.
  themeState: {
    isDark: false,
    themeData: {
      light: { colors: { danger: '#LIGHTRED' } },
      dark: { colors: { danger: '#DARKRED' } },
    },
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
    customTheme: { themeData: themeState.themeData },
    isDark: themeState.isDark,
  }),
}));
vi.mock('@/core/hooks/useFontSize', () => ({
  useFontSize: () => ({ fontSize: 16 }),
}));
const { prefState } = vi.hoisted(() => ({
  prefState: { stored: null as string | null },
}));
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async () => ({ value: prefState.stored })),
    set: vi.fn(async () => undefined),
  },
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: (p: { isOpen: boolean; title: string }) =>
    p.isOpen ? <div data-testid="settings-modal">{p.title}</div> : null,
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

/**
 * The chart windows bills to the selected period around TODAY, so a fixture
 * built as "N days ahead" silently leaves the period whenever the run date is
 * within N days of the month end: the 5-day bill below lands in August on
 * Jul 27. Pin the clock mid-month so every fixture offset stays inside the
 * monthly window on any day the suite runs. `shouldAdvanceTime` keeps
 * `waitFor` working while the Date constructor is faked.
 */
const MID_MONTH = new Date('2026-07-15T09:00:00');

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(MID_MONTH);
  legendCapture.items = null;
  legendCapture.onItemDoubleClick = null;
  prefState.stored = null;
});

afterEach(() => {
  vi.useRealTimers();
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

  it('titles the settings dialog with the report name as the picker spells it', async () => {
    let openSettings: (() => void) | null = null;
    render(
      <D3UpcomingBillsChart
        itemEvents={[billEvent(3, 'Electric')]}
        categories={categories}
        accounts={accounts}
        currency="USD"
        selectedPeriod="monthly"
        periodOffset={0}
        // The chart registers its opener double-wrapped, because ChartsPage
        // stores it with a state setter; unwrap it the way React would.
        onToolbarSettingsClick={(handler) => {
          openSettings = (handler as unknown as () => (() => void) | null)();
        }}
      />,
    );

    await waitFor(() => expect(openSettings).toBeInstanceOf(Function));
    act(() => openSettings!());

    // "Unresolved Expenses" is how the Select Report picker names it; the
    // dialog used to lower-case "expenses".
    await waitFor(() =>
      expect(screen.getByTestId('settings-modal')).toHaveTextContent(
        'Chart Settings - Unresolved Expenses',
      ),
    );
  });
});

/**
 * Urgency colours come from the ACTIVE theme variant. The chart used to read
 * `themeData?.light || themeData?.dark`, which pinned it to the light variant
 * whenever one existed, so a theme that retuned danger for dark mode never
 * reached the bars. Every other chart resolves the variant from isDark.
 */
describe('D3UpcomingBillsChart urgency colours follow the active theme variant', () => {
  function renderOverdueBill() {
    // Two days past due -> the overdue bucket -> the theme's danger colour.
    render(
      <D3UpcomingBillsChart
        itemEvents={[billEvent(-2, 'Late Bill')]}
        categories={categories}
        accounts={accounts}
        currency="USD"
        selectedPeriod="monthly"
        periodOffset={0}
      />,
    );
  }

  async function overdueRowColor(): Promise<string | undefined> {
    await waitFor(() => expect(legendCapture.items).not.toBeNull());
    const find = (nodes: any[]): any => {
      for (const n of nodes ?? []) {
        if (n?.metadata?.entityType === 'itemEvent') return n;
        const hit = find(n?.children);
        if (hit) return hit;
      }
      return null;
    };
    return find(legendCapture.items as any[])?.color;
  }

  beforeEach(() => {
    themeState.isDark = false;
  });

  it('uses the light variant in light mode', async () => {
    renderOverdueBill();
    expect(await overdueRowColor()).toBe('#LIGHTRED');
  });

  it('uses the dark variant in dark mode', async () => {
    themeState.isDark = true;
    renderOverdueBill();
    expect(await overdueRowColor()).toBe('#DARKRED');
  });
});

/**
 * The filter that retired Show Transaction Tracked Events (slice 5.1 of the
 * retire-transaction-tracking plan). The report shows every expense due on a
 * date; expenses due over a date range join only via Show Date Range Expenses.
 */
describe('D3UpcomingBillsChart date-range filtering', () => {
  function rangeEvent(nm: string): FlowEvent {
    const e = billEvent(4, nm);
    (e.item as { rng?: boolean }).rng = true;
    return e;
  }
  function receiptConvertedBill(nm: string): FlowEvent {
    // A dated bill that received a receipt: transactions recorded, rng off.
    const e = billEvent(4, nm);
    e.txTotal = 9200;
    return e;
  }

  function renderChart(events: FlowEvent[]) {
    render(
      <D3UpcomingBillsChart
        itemEvents={events}
        categories={categories}
        accounts={accounts}
        currency="USD"
        selectedPeriod="monthly"
        periodOffset={0}
      />,
    );
  }

  async function legendJson(): Promise<string> {
    await waitFor(() => expect(legendCapture.items).not.toBeNull());
    return JSON.stringify(legendCapture.items);
  }

  it('shows a bill with a receipt attached: the regression this plan fixes', async () => {
    renderChart([receiptConvertedBill('Electric Bill')]);
    expect(await legendJson()).toContain('Electric Bill');
  });

  it('hides date-range expenses by default and Total Unpaid moves with them', async () => {
    renderChart([billEvent(3, 'Water'), rangeEvent('Groceries')]);
    const json = await legendJson();
    expect(json).toContain('Water');
    expect(json).not.toContain('Groceries');
  });

  it('shows date-range expenses when Show Date Range Expenses is on', async () => {
    prefState.stored = JSON.stringify({ showDateRangeExpenses: true });
    renderChart([rangeEvent('Groceries')]);
    expect(await legendJson()).toContain('Groceries');
  });

  it('does not migrate a stored showTransactionTracked into the new flag', async () => {
    // The two flags never meant the same thing (D7b): an old stored value
    // must not silently become the new setting.
    prefState.stored = JSON.stringify({ showTransactionTracked: true });
    renderChart([billEvent(3, 'Water'), rangeEvent('Groceries')]);
    const json = await legendJson();
    expect(json).toContain('Water');
    expect(json).not.toContain('Groceries');
  });
});
