/**
 * ReceiptReviewModal: advancing receiptId on a single modal instance must reset
 * the form before the next receipt loads, so the previous receipt's fields and
 * version can never be saved against the new id (batch-triage cross-save bug).
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const { mockGetDetail, mockGetImageUrl } = vi.hoisted(() => ({
  mockGetDetail: vi.fn(),
  mockGetImageUrl: vi.fn(),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children, onSave, saveDisabled }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <button data-testid="save-btn" disabled={saveDisabled} onClick={onSave}>
          Save
        </button>
        {children}
      </div>
    ) : null,
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: vi.fn(), requestOrThrow: vi.fn() }),
}));
vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    getDetail: mockGetDetail,
    getImageUrl: mockGetImageUrl,
    updateFields: vi.fn(),
    retryParse: vi.fn(),
  },
}));
vi.mock('./ReceiptLinkSection', () => ({ default: () => null }));
vi.mock('./RefundLinkSection', () => ({ default: () => null }));
vi.mock('./ItemizeReceiptDialog', () => ({
  default: () => null,
  formatCents: (n: number) => `$${n}`,
}));
vi.mock('@ionic/react', () => ({
  IonButton: ({ children, ...p }: any) => <button {...p}>{children}</button>,
  IonInput: (p: any) => (
    <input data-testid={p['data-testid']} value={p.value} readOnly />
  ),
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <label>{children}</label>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonSpinner: () => <span data-testid="spinner" />,
}));

import ReceiptReviewModal from './ReceiptReviewModal';

const receiptA = {
  id: 'a',
  ver: 1,
  mer: 'Store A',
  dt: '2026-01-01',
  tot: 1000,
  cur: 'USD',
};

beforeEach(() => {
  mockGetImageUrl.mockResolvedValue(null);
  mockGetDetail.mockReset();
});

describe('ReceiptReviewModal cross-save guard', () => {
  it('resets state and disables Save when receiptId advances before the next load resolves', async () => {
    // Receipt A loads; receipt B's detail stays in flight.
    mockGetDetail.mockImplementation((_budgetId: string, id: string) =>
      id === 'a'
        ? Promise.resolve({ receipt: receiptA, lines: [] })
        : new Promise(() => {}),
    );

    const { rerender } = render(
      <ReceiptReviewModal
        isOpen
        budgetId="bud"
        receiptId="a"
        onClose={() => {}}
      />,
    );

    // A loaded: Save is enabled.
    await waitFor(() =>
      expect(
        (screen.getByTestId('save-btn') as HTMLButtonElement).disabled,
      ).toBe(false),
    );

    // Advance to B (its detail has not resolved yet).
    rerender(
      <ReceiptReviewModal
        isOpen
        budgetId="bud"
        receiptId="b"
        onClose={() => {}}
      />,
    );

    // State was reset: the loading state shows and Save is disabled, so A's
    // fields/version cannot be saved against B.
    await waitFor(() =>
      expect(screen.getByTestId('review-loading')).toBeTruthy(),
    );
    expect((screen.getByTestId('save-btn') as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
