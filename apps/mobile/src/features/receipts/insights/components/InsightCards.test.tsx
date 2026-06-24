/**
 * Insight card tests (Plan 2, Phase 2.0b): the presentation layer the compute
 * tests do not cover. The numbers are verified in the backend compute suite;
 * here we verify the cards render the right copy, show their sparse/empty
 * states, and wire row taps to the drill-through. Sparkline/CountUp are stubbed
 * (visual D3/animation, tested separately).
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type {
  InflationInsight,
  PriceWatchItem,
  ShrinkflationAlert,
  StoreShowdown,
  SavingsInsight,
  TopProduct,
} from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@ionic/react', () => ({
  IonNote: ({ children, ...rest }: any) => (
    <span data-testid={rest['data-testid']}>{children}</span>
  ),
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('./Sparkline', () => ({
  default: () => <svg data-testid="sparkline" />,
}));
vi.mock('./CountUp', () => ({
  default: ({ value, format }: any) => <>{format(value)}</>,
}));

import { fmtPct, pctDirection } from './InsightCardShell';
import InflationHeroCard from './InflationHeroCard';
import PriceWatchCard from './PriceWatchCard';
import {
  ShrinkflationCard,
  StoreShowdownCard,
  SavingsCard,
  TopProductsCard,
} from './SimpleInsightCards';

describe('formatters', () => {
  it('fmtPct adds a sign and one decimal', () => {
    expect(fmtPct(4.2)).toBe('+4.2%');
    expect(fmtPct(-8)).toBe('-8.0%');
    expect(fmtPct(0)).toBe('0.0%');
  });
  it('pctDirection buckets around a small deadband', () => {
    expect(pctDirection(1)).toBe('up');
    expect(pctDirection(-1)).toBe('down');
    expect(pctDirection(0)).toBe('flat');
    expect(pctDirection(0.04)).toBe('flat');
  });
});

describe('InflationHeroCard', () => {
  const base = {
    baselineLabel: 'vs your earliest prices',
    series: [
      { month: '2026-01', value: 100 },
      { month: '2026-02', value: 104 },
    ],
    comparisonPct: null,
    cur: 'USD',
    basis: { receipts: 5, products: 3, months: 2, conf: 'medium' as const },
  };

  it('renders the headline number when ready', () => {
    const inflation: InflationInsight = {
      ...base,
      state: 'ready',
      headlinePct: 4.2,
    };
    render(<InflationHeroCard inflation={inflation} />);
    expect(screen.getByTestId('insight-hero-number').textContent).toBe('+4.2%');
  });

  it('shows the sparse prompt with its hint', () => {
    const inflation: InflationInsight = {
      ...base,
      state: 'sparse',
      headlinePct: null,
      series: [],
      basis: {
        receipts: 3,
        products: 0,
        months: 1,
        conf: 'low',
        hint: 'Based on 3 receipts; scan 5 more for a confident number.',
      },
    };
    render(<InflationHeroCard inflation={inflation} />);
    expect(screen.getByTestId('insight-hero-sparse').textContent).toContain(
      'scan 5 more',
    );
  });

  it('shows the designed empty state', () => {
    const inflation: InflationInsight = {
      ...base,
      state: 'empty',
      headlinePct: null,
      series: [],
    };
    render(<InflationHeroCard inflation={inflation} />);
    expect(screen.getByTestId('insight-hero-empty')).toBeTruthy();
  });
});

describe('PriceWatchCard', () => {
  const item = (prod: string, pct: number): PriceWatchItem => ({
    prod,
    name: prod.toUpperCase(),
    current: 300,
    pct,
    spark: [{ month: '2026-01', price: 300 }],
    best: 280,
    bestStore: 'Kroger',
    bestDate: '2026-01-10',
    count: 3,
  });

  it('renders rows and drills through on tap', () => {
    const onOpen = vi.fn();
    render(
      <PriceWatchCard
        items={[item('milk', 12)]}
        currency="USD"
        onOpenProduct={onOpen}
      />,
    );
    fireEvent.click(screen.getByTestId('pricewatch-row-milk'));
    expect(onOpen).toHaveBeenCalledWith('milk');
  });

  it('caps the preview and expands with "See all"', () => {
    const items = Array.from({ length: 7 }, (_, i) => item(`p${i}`, i));
    const { container } = render(
      <PriceWatchCard items={items} currency="USD" onOpenProduct={() => {}} />,
    );
    const rows = () =>
      container.querySelectorAll('[data-testid^="pricewatch-row-"]').length;
    expect(rows()).toBe(6); // PREVIEW_COUNT
    fireEvent.click(screen.getByText('See all 7'));
    expect(rows()).toBe(7);
    expect(screen.getByText('Show less')).toBeTruthy();
  });

  it('shows the sparse note when empty', () => {
    render(
      <PriceWatchCard items={[]} currency="USD" onOpenProduct={() => {}} />,
    );
    expect(screen.getByTestId('insight-pricewatch').textContent).toContain(
      'Scan the same products',
    );
  });
});

describe('ShrinkflationCard', () => {
  const alert: ShrinkflationAlert = {
    prod: 'oj',
    name: 'Orange Juice',
    store: 'Mart',
    oldSize: 64,
    newSize: 59,
    unit: 'oz',
    unitCostPct: 8.5,
    since: '2026-04-10',
  };

  it('renders an alert and drills through', () => {
    const onOpen = vi.fn();
    render(<ShrinkflationCard alerts={[alert]} onOpenProduct={onOpen} />);
    expect(screen.getByText(/64 oz down to 59 oz/)).toBeTruthy();
    fireEvent.click(screen.getByTestId('shrinkflation-row-oj'));
    expect(onOpen).toHaveBeenCalledWith('oj');
  });

  it('shows the no-shrinkflation note when empty', () => {
    render(<ShrinkflationCard alerts={[]} onOpenProduct={() => {}} />);
    expect(screen.getByTestId('insight-shrinkflation').textContent).toContain(
      'No shrinkflation spotted',
    );
  });
});

describe('StoreShowdownCard', () => {
  it('names the cheaper store in the verdict', () => {
    const showdown: StoreShowdown = {
      state: 'ready',
      basketSize: 2,
      comparedCount: 2,
      stores: [
        { store: 'Walmart', total: 520, coverage: 2, count: 6 },
        { store: 'Kroger', total: 570, coverage: 2, count: 4 },
      ],
      cheapest: 'Walmart',
      mostShopped: 'Kroger',
      savedPerBasket: 50,
      cur: 'USD',
    };
    render(<StoreShowdownCard showdown={showdown} currency="USD" />);
    expect(screen.getByTestId('showdown-verdict').textContent).toContain(
      'Walmart saves you',
    );
  });

  it('says "already cheapest" when the most-shopped store is cheapest', () => {
    const showdown: StoreShowdown = {
      state: 'ready',
      basketSize: 1,
      comparedCount: 2,
      stores: [{ store: 'Kroger', total: 500, coverage: 2, count: 6 }],
      cheapest: 'Kroger',
      mostShopped: 'Kroger',
      savedPerBasket: 0,
      cur: 'USD',
    };
    render(<StoreShowdownCard showdown={showdown} currency="USD" />);
    expect(screen.getByTestId('showdown-verdict').textContent).toContain(
      'already shopping the cheapest',
    );
  });

  it('shows the sparse note when not ready', () => {
    const showdown: StoreShowdown = {
      state: 'sparse',
      basketSize: 0,
      comparedCount: 0,
      stores: [],
      cheapest: null,
      mostShopped: null,
      savedPerBasket: 0,
      cur: 'USD',
    };
    render(<StoreShowdownCard showdown={showdown} currency="USD" />);
    expect(screen.getByTestId('insight-showdown').textContent).toContain(
      'Shop a couple of stores',
    );
  });
});

describe('SavingsCard', () => {
  it('shows the total and drills through on a product', () => {
    const onOpen = vi.fn();
    const savings: SavingsInsight = {
      total: 2500,
      count: 4,
      products: [{ prod: 'milk', name: 'Milk', saved: 1500, count: 2 }],
      cur: 'USD',
    };
    render(
      <SavingsCard savings={savings} currency="USD" onOpenProduct={onOpen} />,
    );
    expect(screen.getByTestId('savings-total').textContent).toContain('25.00');
    fireEvent.click(screen.getByTestId('savings-row-milk'));
    expect(onOpen).toHaveBeenCalledWith('milk');
  });

  it('shows the encouraging note when nothing saved yet', () => {
    const savings: SavingsInsight = {
      total: 0,
      count: 0,
      products: [],
      cur: 'USD',
    };
    render(
      <SavingsCard savings={savings} currency="USD" onOpenProduct={() => {}} />,
    );
    expect(screen.getByTestId('insight-savings').textContent).toContain(
      'savings add up here',
    );
  });
});

describe('TopProductsCard', () => {
  it('ranks products and drills through', () => {
    const onOpen = vi.fn();
    const products: TopProduct[] = [
      { prod: 'milk', name: 'Milk', total: 920, count: 4 },
    ];
    render(
      <TopProductsCard
        products={products}
        currency="USD"
        onOpenProduct={onOpen}
      />,
    );
    fireEvent.click(screen.getByTestId('topproducts-row-milk'));
    expect(onOpen).toHaveBeenCalledWith('milk');
  });

  it('shows the empty note when there are no products', () => {
    render(
      <TopProductsCard products={[]} currency="USD" onOpenProduct={() => {}} />,
    );
    expect(screen.getByTestId('insight-topproducts').textContent).toContain(
      'most-bought products',
    );
  });
});
