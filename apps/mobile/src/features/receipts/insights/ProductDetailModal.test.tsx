/**
 * ProductDetailModal tests (Plan 2 section 3.2 / 3.4): the detail loads and
 * renders, and tapping a purchase point reveals a "View receipt" affordance
 * that drills to the canonical receipt detail PAGE (the drill-to-evidence
 * chain). Since this modal sits on the insights page, "View receipt" dismisses
 * the modal first, then navigates (slice 5d), so the page never renders behind
 * the overlay. The D3 chart runs for real against jsdom with getTotalLength
 * polyfilled.
 */

import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ReceiptProductDetail } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockGetProductDetail, mockGetCommunityCheck, mockNavigate } =
  vi.hoisted(() => ({
    mockGetProductDetail: vi.fn(),
    mockGetCommunityCheck: vi.fn(),
    mockNavigate: vi.fn(),
  }));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    getProductDetail: mockGetProductDetail,
    getCommunityProductCheck: mockGetCommunityCheck,
  },
}));
vi.mock('@ionic/react', () => ({
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonSpinner: () => <span data-testid="spinner" />,
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import ProductDetailModal from './ProductDetailModal';

const DETAIL: ReceiptProductDetail = {
  prod: 'milk',
  name: 'Milk',
  unit: 'gal',
  latest: 348,
  best: 299,
  bestStore: 'Kroger',
  bestDate: '2026-01-10',
  points: [
    { date: '2026-01-10', price: 310, store: 'Kroger', rcptId: 'rc-1' },
    { date: '2026-02-10', price: 348, store: 'Walmart', rcptId: 'rc-2' },
  ],
  stores: [
    { store: 'Walmart', avg: 348, count: 1 },
    { store: 'Kroger', avg: 310, count: 2 },
  ],
  sizes: [],
  cur: 'USD',
  count: 2,
};

beforeAll(() => {
  // jsdom does not implement getTotalLength; the draw-on animation reads it.
  (
    SVGElement.prototype as unknown as { getTotalLength: () => number }
  ).getTotalLength = () => 100;
});

beforeEach(() => {
  mockNavigate.mockReset();
  mockGetProductDetail.mockReset().mockResolvedValue(DETAIL);
  // Default: not eligible, so the community block does not render unless a test
  // opts in.
  mockGetCommunityCheck
    .mockReset()
    .mockResolvedValue({ eligible: false, area: null, cell: null });
});

describe('ProductDetailModal', () => {
  it('loads and renders the per-store breakdown', async () => {
    render(
      <ProductDetailModal
        budgetId="b1"
        product="milk"
        currency="USD"
        onClose={() => {}}
      />,
    );
    expect(await screen.findByText('Your stores')).toBeTruthy();
    expect(screen.getByTestId('insight-product-detail')).toBeTruthy();
    expect(mockGetProductDetail).toHaveBeenCalledWith('b1', 'milk');
  });

  it('tapping a point reveals "View receipt", which dismisses then navigates to that receipt page', async () => {
    const onClose = vi.fn();
    const { container } = render(
      <ProductDetailModal
        budgetId="b1"
        product="milk"
        currency="USD"
        onClose={onClose}
      />,
    );
    await screen.findByText('Your stores');

    // No receipt link until a point is selected.
    expect(screen.queryByTestId('detail-view-receipt')).toBeNull();

    // Tap the first purchase dot (point 0 -> receipt rc-1). The D3 chart draws
    // its dots asynchronously (layout + ResizeObserver), so wait for the dot
    // instead of querying synchronously - a sync query flakes under the
    // full-suite parallel load when the dot has not been drawn yet.
    const dot = await waitFor(
      () => {
        const d = container.querySelector('.insight-chart__dot');
        expect(d).not.toBeNull();
        return d;
      },
      { timeout: 8000 },
    );
    fireEvent.click(dot!);

    const view = await screen.findByTestId('detail-view-receipt');
    fireEvent.click(view);

    // Dismiss-then-navigate: the modal closes first (so the page does not render
    // behind this overlay), then we deep-link to the receipt detail page. This
    // host has no unsaved-changes guard, so the navigation lands on the next
    // microtask after the synchronous dismiss.
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith(
        '/tracker/budget/b1/receipts/rc-1',
      ),
    );
    // Test-level timeout above vitest's 5s default: the async chart-dot wait
    // plus the navigation wait can exceed 5s under full-suite parallel load.
  }, 15000);

  it('does not fetch when no product is open', () => {
    render(
      <ProductDetailModal
        budgetId="b1"
        product={null}
        currency="USD"
        onClose={() => {}}
      />,
    );
    expect(mockGetProductDetail).not.toHaveBeenCalled();
  });

  it('renders the Community Price Check when eligible', async () => {
    mockGetCommunityCheck.mockResolvedValue({
      eligible: true,
      area: { country: 'US', state: 'ID', city: 'Boise', postal: '83702' },
      cell: {
        level: 'S',
        median: 360,
        p25: 340,
        p75: 380,
        meetsThreshold: true,
        week: '2026-03-09',
      },
    });
    render(
      <ProductDetailModal
        budgetId="b1"
        product="milk"
        currency="USD"
        onClose={() => {}}
      />,
    );
    const block = await screen.findByTestId('community-price-check');
    expect(block).toBeTruthy();
    // latest 348 vs median 360 -> the viewer is below the area.
    expect(screen.getByTestId('community-delta').textContent).toContain(
      'below',
    );
  });

  it('hides the Community block when not eligible', async () => {
    render(
      <ProductDetailModal
        budgetId="b1"
        product="milk"
        currency="USD"
        onClose={() => {}}
      />,
    );
    await screen.findByText('Your stores');
    expect(screen.queryByTestId('community-price-check')).toBeNull();
  });

  it('renders no delta (no Infinity/NaN) when the published median is 0', async () => {
    mockGetCommunityCheck.mockResolvedValue({
      eligible: true,
      area: { country: 'US', state: 'ID', city: 'Boise', postal: '83702' },
      cell: {
        level: 'S',
        median: 0,
        p25: 0,
        p75: 0,
        meetsThreshold: true,
        week: '2026-03-09',
      },
    });
    render(
      <ProductDetailModal
        budgetId="b1"
        product="milk"
        currency="USD"
        onClose={() => {}}
      />,
    );
    // The block still renders (median row), but the delta is suppressed rather
    // than showing "Infinity%" / "NaN%".
    const block = await screen.findByTestId('community-price-check');
    expect(block).toBeTruthy();
    expect(screen.queryByTestId('community-delta')).toBeNull();
    expect(block.textContent).not.toContain('Infinity');
    expect(block.textContent).not.toContain('NaN');
  });

  it('re-arms the draw-on animation each time a product is shown', async () => {
    // The draw-on path animation calls requestAnimationFrame exactly once per
    // product shown; a second product must animate too (not skip). In the real
    // flow the parent drops to a loading state between products, so the chart is
    // freshly drawn each time and animates again.
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame');
    const second: ReceiptProductDetail = {
      ...DETAIL,
      prod: 'bread',
      name: 'Bread',
      points: [
        { date: '2026-01-12', price: 210, store: 'Kroger', rcptId: 'rb-1' },
        { date: '2026-02-12', price: 235, store: 'Walmart', rcptId: 'rb-2' },
      ],
    };
    mockGetProductDetail.mockImplementation((_b: string, prod: string) =>
      Promise.resolve(prod === 'bread' ? second : DETAIL),
    );

    const { rerender } = render(
      <ProductDetailModal
        budgetId="b1"
        product="milk"
        currency="USD"
        onClose={() => {}}
      />,
    );
    await screen.findByText('Your stores');
    await waitFor(() => expect(rafSpy).toHaveBeenCalledTimes(1));

    rerender(
      <ProductDetailModal
        budgetId="b1"
        product="bread"
        currency="USD"
        onClose={() => {}}
      />,
    );
    await screen.findByText('Bread');
    await waitFor(() => expect(rafSpy.mock.calls.length).toBeGreaterThan(1));
    rafSpy.mockRestore();
  });
});
