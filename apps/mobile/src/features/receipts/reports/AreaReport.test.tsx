/**
 * Area Prices report tests: the community gate banner ladder, the published
 * product list with the viewer's own price beside the area median, the
 * summary floor behavior, level availability in the settings modal, and the
 * series chart marks.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react';
import type {
  ReceiptAreaReport,
  ReceiptAreaSeries,
} from '@my-eb-app/shared/schemas/budget-tracker';

const { mockService, mockNavigate } = vi.hoisted(() => ({
  // receiptsChanged$ is attached inside the async module factory below
  // (rxjs cannot be referenced from a hoisted block).
  mockService: {
    getAreaReport: vi.fn(),
    getAreaSeries: vi.fn(),
  } as {
    getAreaReport: ReturnType<typeof vi.fn>;
    getAreaSeries: ReturnType<typeof vi.fn>;
    receiptsChanged$?: unknown;
  },
  mockNavigate: vi.fn(),
}));

vi.mock('../services/ReceiptApiService', async () => {
  const { Subject } = await import('rxjs');
  mockService.receiptsChanged$ = new Subject<string | null>();
  return { receiptApiService: mockService };
});
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
vi.mock('./useThemeSeriesColors', () => ({
  useThemeSeriesColors: () => ({
    colors: ['#111111', '#222222'],
    disabled: '#999999',
  }),
}));
vi.mock('@/core/hooks/useFontSize', () => ({
  useFontSize: () => ({ fontSize: 16 }),
}));
vi.mock('@/core/utils/FontScaleUtils', () => ({
  getScaledChartFonts: () => ({
    xAxisTick: 11,
    yAxisTick: 11,
    legend: 12,
    tooltip: 12,
  }),
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children }: any) =>
    isOpen ? <div data-testid="settings-modal">{children}</div> : null,
}));
vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
  IonNote: ({ children, ...rest }: any) => (
    <p data-testid={rest['data-testid']}>{children}</p>
  ),
  IonList: ({ children }: any) => <div>{children}</div>,
  IonListHeader: ({ children }: any) => <h2>{children}</h2>,
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonItem: ({ children }: any) => <div>{children}</div>,
  // Radio group surfaces a click->onIonChange path keyed by the radio value.
  IonRadioGroup: ({ children, onIonChange }: any) => (
    <div
      onClick={(e: any) => {
        const v = e.target?.getAttribute?.('data-value');
        if (v) onIonChange?.({ detail: { value: v } });
      }}
    >
      {children}
    </div>
  ),
  IonRadio: ({ value, ...rest }: any) => (
    <button data-value={value} data-testid={rest['data-testid']} />
  ),
}));
vi.mock(
  '@/features/budget-tracker/reports/components/charts/ChartLayout',
  () => ({
    default: ({ legend, chart, isEmpty, emptyMessage }: any) => (
      <div data-testid="chart-layout">
        <div>{legend}</div>
        <div data-testid="chart-area">{chart({ width: 600, height: 400 })}</div>
        {isEmpty && <div data-testid="cl-empty">{emptyMessage}</div>}
      </div>
    ),
  }),
);

import AreaReport, { areaLevelLabel } from './AreaReport';

const REPORT: ReceiptAreaReport = {
  cur: 'USD',
  communityStatus: 'on',
  communityProgressPct: null,
  level: 'C',
  availableLevels: ['N', 'S', 'C'],
  area: { country: 'US', state: 'ID', city: 'Boise', postal: '83702' },
  summary: { state: 'ready', changePct: 4.2, products: 3, windowWeeks: 12 },
  products: [
    {
      prod: 'milk',
      name: 'Milk',
      unitClass: 'volume',
      displayUnit: 'gal',
      median: 356,
      changePct: 6.1,
      weeksPublished: 12,
      yourTypical: 344,
    },
    {
      prod: 'eggs',
      name: 'Eggs',
      unitClass: 'count',
      displayUnit: 'each',
      median: 32,
      changePct: null,
      weeksPublished: 2,
      yourTypical: null,
    },
  ],
};

const SERIES: ReceiptAreaSeries = {
  prod: 'milk',
  name: 'Milk',
  level: 'C',
  displayUnit: 'gal',
  weeks: [
    { week: '2026-06-01', median: 340, p25: 320, p75: 360 },
    { week: '2026-06-08', median: 348, p25: 330, p75: 366 },
    { week: '2026-06-15', median: 356, p25: 338, p75: 372 },
  ],
  changePct: 4.7,
  yourTypical: 344,
};

describe('areaLevelLabel', () => {
  const area = REPORT.area;
  it('labels each level from the area', () => {
    expect(areaLevelLabel('P', area)).toBe('ZIP 83702');
    expect(areaLevelLabel('C', area)).toBe('Boise');
    expect(areaLevelLabel('S', area)).toBe('ID');
    expect(areaLevelLabel('N', area)).toBe('the country');
    // A served level whose field is missing still names the level, so the
    // label never claims "the country" for a city-level number.
    expect(areaLevelLabel('P', null)).toBe('your ZIP code');
    expect(areaLevelLabel('C', null)).toBe('your city');
    expect(areaLevelLabel('S', null)).toBe('your state');
  });
});

describe('AreaReport', () => {
  beforeEach(() => {
    mockService.getAreaReport.mockReset().mockResolvedValue(REPORT);
    mockService.getAreaSeries.mockReset().mockResolvedValue(SERIES);
  });

  it('renders the summary, product rows, and your-price sublines', async () => {
    render(<AreaReport budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('area-summary')).toHaveTextContent(
      '+4.2%',
    );
    expect(screen.getByTestId('area-summary')).toHaveTextContent(
      'median change across 3 products over the last 12 weeks',
    );
    const milk = screen.getByTestId('area-row-milk');
    expect(milk).toHaveTextContent('Milk');
    expect(milk).toHaveTextContent('$3.56/gal');
    expect(milk).toHaveTextContent('you pay $3.44/gal');
    expect(milk).toHaveTextContent('+6.1%');
    // Below the weeks floor: no percentage and no fabricated own price.
    const eggs = screen.getByTestId('area-row-eggs');
    expect(eggs).not.toHaveTextContent('%');
    expect(eggs).not.toHaveTextContent('you pay');
  });

  it('draws the band, median line, and your-price reference line', async () => {
    render(<AreaReport budgetId="b1" currency="USD" />);
    await screen.findByTestId('area-row-milk');
    await waitFor(() => {
      expect(screen.getByTestId('area-band')).toBeInTheDocument();
    });
    expect(screen.getByTestId('area-median-line')).toBeInTheDocument();
    expect(screen.getByTestId('area-your-line')).toBeInTheDocument();
    expect(mockService.getAreaSeries).toHaveBeenCalledWith('b1', 'milk', 'C');
  });

  it('a below-floor summary shows Building instead of a percentage', async () => {
    mockService.getAreaReport.mockResolvedValue({
      ...REPORT,
      summary: {
        state: 'building',
        changePct: null,
        products: 2,
        windowWeeks: 12,
      },
    });
    render(<AreaReport budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('area-summary')).toHaveTextContent(
      'Building',
    );
    expect(screen.getByTestId('area-summary')).toHaveTextContent(
      '2 products published so far',
    );
    expect(screen.getByTestId('area-summary')).not.toHaveTextContent('%');
  });

  it('shows the sharing banner instead of data when the gate is off', async () => {
    mockService.getAreaReport.mockResolvedValue({
      ...REPORT,
      communityStatus: 'off',
      level: null,
      availableLevels: [],
      products: [],
    });
    render(<AreaReport budgetId="b1" currency="USD" />);
    expect(
      await screen.findByTestId('community-banner-off'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('area-product-list')).not.toBeInTheDocument();
    expect(mockService.getAreaSeries).not.toHaveBeenCalled();
  });

  it('shows building progress while the area accumulates contributors', async () => {
    mockService.getAreaReport.mockResolvedValue({
      ...REPORT,
      communityStatus: 'building',
      communityProgressPct: 50,
      level: null,
      availableLevels: [],
      products: [],
    });
    render(<AreaReport budgetId="b1" currency="USD" />);
    expect(
      await screen.findByTestId('community-banner-building'),
    ).toHaveTextContent('About 50% of the way there.');
  });

  it('the gate shows exactly ONE explanation: the banner, with no generic unlock note beside it (D-046)', async () => {
    mockService.getAreaReport.mockResolvedValue({
      ...REPORT,
      communityStatus: 'building',
      communityProgressPct: 50,
      level: null,
      availableLevels: [],
      products: [],
    });
    render(<AreaReport budgetId="b1" currency="USD" />);
    await screen.findByTestId('community-banner-building');
    expect(screen.queryByText(/Area prices unlock while you share/)).toBeNull();
  });

  it('the gate renders as a plain note in the standard container, with an inline settings link', async () => {
    mockService.getAreaReport.mockResolvedValue({
      ...REPORT,
      communityStatus: 'building',
      communityProgressPct: 50,
      level: null,
      availableLevels: [],
      products: [],
    });
    render(<AreaReport budgetId="b1" currency="USD" />);
    const banner = await screen.findByTestId('community-banner-building');
    // Standard note container owns the margins (the old .rr-stores wrapper
    // had zero left padding, pinning the text to the screen edge).
    expect(banner.closest('.rr-note')).not.toBeNull();
    // Plain paragraph, no card surface, and the link sits INSIDE the copy
    // instead of wrapping to its own row beneath it.
    expect(banner.tagName).toBe('P');
    expect(document.querySelector('.rr-banner')).toBeNull();
    const link = screen.getByTestId('shared-settings-link');
    expect(banner.contains(link)).toBe(true);
    expect(link).toHaveTextContent('Sharing settings');
  });

  it('selecting another product fetches its series', async () => {
    mockService.getAreaSeries.mockImplementation(
      async (_b: string, prod: string) => ({ ...SERIES, prod, name: prod }),
    );
    render(<AreaReport budgetId="b1" currency="USD" />);
    fireEvent.click(await screen.findByTestId('area-row-eggs'));
    await waitFor(() => {
      expect(mockService.getAreaSeries).toHaveBeenCalledWith('b1', 'eggs', 'C');
    });
  });

  it('the gear modal marks unpublished levels and switches the level', async () => {
    let gearHandler: (() => void) | null = null;
    render(
      <AreaReport
        budgetId="b1"
        currency="USD"
        onToolbarSettingsClick={(updater) => {
          // ChartsPage stores this via setState(updater); emulate that.
          gearHandler =
            typeof updater === 'function'
              ? (updater as () => () => void)()
              : updater;
        }}
      />,
    );
    await screen.findByTestId('area-row-milk');
    expect(screen.queryByTestId('settings-modal')).toBeNull();

    expect(gearHandler).not.toBeNull();
    act(() => gearHandler!());
    // 'P' has no published cells yet, so it reads as still building.
    expect(
      await screen.findByText('ZIP code (still building)'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('area-level-S'));
    await waitFor(() => {
      expect(mockService.getAreaReport).toHaveBeenLastCalledWith('b1', 'S');
    });
  });

  it('renders the error state with retry refetching', async () => {
    mockService.getAreaReport.mockRejectedValueOnce(new Error('boom'));
    render(<AreaReport budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('area-error')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findByTestId('area-summary')).toHaveTextContent(
      '+4.2%',
    );
  });
});

it('says "nationwide" when the served level is the whole country, not "in the country"', async () => {
  // The card is headed Area Prices; when no local level has data the report
  // falls back to the national one, and the stat label must say so plainly
  // (audit P2-12 read "PRICES IN THE COUNTRY" under "Area Prices" as a
  // contradiction).
  mockService.getAreaReport.mockReset().mockResolvedValue({
    ...REPORT,
    level: 'N',
  });
  mockService.getAreaSeries.mockReset().mockResolvedValue(SERIES);
  render(<AreaReport budgetId="b1" currency="USD" />);
  expect(await screen.findByTestId('area-summary')).toHaveTextContent(
    'Prices nationwide',
  );
  expect(screen.getByTestId('area-summary')).not.toHaveTextContent(
    'in the country',
  );
});
