/**
 * TaxReportModal - the year-end report surfaces (Plan 5).
 * Focus: the Phase 2 "N possible refunds not accounted for" nudge renders the
 * count + the per-refund rows, and stays hidden when there is nothing unlinked.
 * The count/selection LOGIC is covered by the backend; this asserts rendering.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const { mockRequest } = vi.hoisted(() => ({ mockRequest: vi.fn() }));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children, title }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
}));

vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: { getInstance: () => ({ request: mockRequest }) },
}));

vi.mock('@/services/api/fetchWithAuth', () => ({ fetchWithAuth: vi.fn() }));
vi.mock('file-saver', () => ({ saveAs: vi.fn() }));

vi.mock('./ItemizeReceiptDialog', () => ({
  default: () => null,
  formatCents: (n: number) => `$${(n / 100).toFixed(2)}`,
}));

vi.mock('@/core/components/InfoPopover', () => ({
  default: () => null,
}));

vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
  IonCheckbox: ({ children }: any) => <label>{children}</label>,
  IonItem: ({ children, ...p }: any) => (
    <div data-testid={p['data-testid']}>{children}</div>
  ),
  IonLabel: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonSelect: ({ children }: any) => <div>{children}</div>,
  IonSelectOption: ({ children }: any) => <div>{children}</div>,
  IonSpinner: () => <div data-testid="spinner" />,
}));

import TaxReportModal from './TaxReportModal';

const baseReport = {
  year: 2026,
  deductibleItemCount: 3,
  deductibleSubtotalCents: 10000,
  allocatedTaxCents: 0,
  totalCents: 10000,
  refundAdjustmentsCents: 0,
  netDeductibleCents: 10000,
  overRefundedCount: 0,
  currencyMismatchCount: 0,
  priorYearAdjustments: [],
  priorYearAdjustmentsCents: 0,
  unlinkedRefundCount: 0,
  unlinkedRefunds: [],
  anyEstimated: false,
  groups: [],
  receiptsInYear: 4,
  notItemizedReceipts: 0,
};

const renderModal = () =>
  render(
    <TaxReportModal isOpen onClose={vi.fn()} budgetId="bud" currency="USD" />,
  );

beforeEach(() => {
  mockRequest.mockReset();
});

describe('TaxReportModal unlinked-refund surface (Plan 5 Phase 2, R7)', () => {
  it('renders the count and a row per possible refund', async () => {
    mockRequest.mockResolvedValue({
      report: {
        ...baseReport,
        unlinkedRefundCount: 2,
        unlinkedRefunds: [
          {
            refundId: 'r1',
            merchant: 'Desk Co',
            refundDate: '2026-03-01',
            originalId: 'o1',
            originalMerchant: 'Desk Co',
            originalDate: '2026-02-01',
          },
          {
            refundId: 'r2',
            merchant: 'Gear Co',
            refundDate: '2026-04-02',
            originalId: 'o2',
            originalMerchant: 'Gear Co',
            originalDate: '2026-01-15',
          },
        ],
      },
    });

    renderModal();

    const surface = await screen.findByTestId('unlinked-refunds');
    expect(surface.textContent).toContain(
      '2 possible refunds not accounted for',
    );
    const rows = screen.getAllByTestId('unlinked-refund');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Desk Co');
    expect(rows[0].textContent).toContain('2026-03-01');
    expect(rows[0].textContent).toContain('2026-02-01');
  });

  it('singularizes the count for one refund', async () => {
    mockRequest.mockResolvedValue({
      report: {
        ...baseReport,
        unlinkedRefundCount: 1,
        unlinkedRefunds: [
          {
            refundId: 'r1',
            merchant: 'Desk Co',
            refundDate: '2026-03-01',
            originalId: 'o1',
            originalMerchant: 'Desk Co',
            originalDate: '2026-02-01',
          },
        ],
      },
    });

    renderModal();

    const surface = await screen.findByTestId('unlinked-refunds');
    expect(surface.textContent).toContain(
      '1 possible refund not accounted for',
    );
    expect(surface.textContent).not.toContain('refunds not accounted');
  });

  it('hides the surface when nothing is unlinked', async () => {
    mockRequest.mockResolvedValue({ report: baseReport });
    renderModal();
    // Wait for the report to render, then assert the surface is absent.
    await screen.findByTestId('tax-report-summary');
    expect(screen.queryByTestId('unlinked-refunds')).toBeNull();
  });
});
