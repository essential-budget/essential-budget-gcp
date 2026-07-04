/**
 * RefundLinkSection - Plan 5 Phase 1: the refund/credit link UI.
 * Marking a receipt as a refund for an earlier purchase, unlinking, and the
 * reverse "refunds linked to this purchase" surface.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockSetAdjusts, mockLoadList, mockGetRefundSuggestion } = vi.hoisted(
  () => ({
    mockSetAdjusts: vi.fn(),
    mockLoadList: vi.fn(),
    mockGetRefundSuggestion: vi.fn(),
  }),
);

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children, title }: any) =>
    isOpen ? (
      <div data-testid="picker-modal">
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
}));

// request invokes the service factory then onSuccess(result), like the real hook.
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    request: async (fn: any, opts: any) => {
      const result = await fn({});
      opts?.onSuccess?.(result);
      return { success: true, data: result };
    },
    requestOrThrow: async (fn: any) => fn({}),
  }),
}));

vi.mock('../utils/receiptMoney', () => ({
  default: () => null,
  formatCents: (n: number) => `$${(n / 100).toFixed(2)}`,
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    currentList: null,
    loadList: mockLoadList,
    setAdjusts: mockSetAdjusts,
    getRefundSuggestion: mockGetRefundSuggestion,
  },
}));

vi.mock('@ionic/react', () => ({
  IonButton: ({ children, disabled, onClick, ...p }: any) => (
    <button
      disabled={disabled}
      onClick={onClick}
      data-testid={p['data-testid']}
    >
      {children}
    </button>
  ),
  IonInput: (p: any) => (
    <input
      aria-label={p['aria-label']}
      value={p.value}
      onChange={(e) => p.onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonItem: ({ children, onClick, ...p }: any) => (
    <div onClick={onClick} data-testid={p['data-testid']}>
      {children}
    </div>
  ),
  IonLabel: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children, ...p }: any) => (
    <div data-testid={p['data-testid']}>{children}</div>
  ),
  IonNote: ({ children }: any) => <span>{children}</span>,
}));

import RefundLinkSection from './RefundLinkSection';
import { receiptApiService } from '../services/ReceiptApiService';

const r = (over: Partial<Receipt> & { id: string }): Receipt =>
  ({
    bgt: 'bud',
    ver: 1,
    cur: 'USD',
    pst: 'C',
    dismissed: [],
    lineCount: 0,
    corrected: false,
    review: false,
    segs: 1,
    src: 'camera',
    pdf: false,
    cre: new Date(),
    upd: new Date(),
    ...over,
  }) as Receipt;

const original = r({
  id: 'orig',
  mer: 'Desk Co',
  dt: new Date('2026-02-01T12:00:00Z'),
  tot: 10000,
});

const setList = (receipts: Receipt[]) => {
  (receiptApiService as unknown as { currentList: unknown }).currentList = {
    budgetId: 'bud',
    receipts,
    reviewCount: 0,
  };
};

beforeEach(() => {
  mockSetAdjusts.mockReset();
  mockLoadList.mockReset();
  mockGetRefundSuggestion.mockReset();
  // Default: the matcher proposes nothing, so no banner unless a test opts in.
  mockGetRefundSuggestion.mockResolvedValue({ suggestion: null });
});

describe('RefundLinkSection', () => {
  it('marks an unlinked receipt as a refund for a chosen purchase', async () => {
    const subject = r({ id: 'sub', ver: 2, mer: 'Desk Co', tot: 3000 });
    setList([subject, original]);
    mockSetAdjusts.mockResolvedValue({ ...subject, adj: 'orig', ver: 3 });
    const onChanged = vi.fn();

    render(
      <RefundLinkSection
        receipt={subject}
        budgetId="bud"
        editing
        onChanged={onChanged}
      />,
    );

    // Opens the picker, shows the candidate purchase, links on tap.
    fireEvent.click(screen.getByTestId('refund-link-open'));
    const option = screen.getByTestId('refund-picker-option');
    expect(option.textContent).toContain('Desk Co');
    fireEvent.click(option);

    await waitFor(() => expect(mockSetAdjusts).toHaveBeenCalledTimes(1));
    expect(mockSetAdjusts).toHaveBeenCalledWith(
      'bud',
      'sub',
      'orig',
      2,
      expect.anything(),
    );
    expect(onChanged).toHaveBeenCalledWith(
      expect.objectContaining({ adj: 'orig' }),
    );
  });

  it('the manual actions render only inside the edit session', async () => {
    // Read-only shows STATUS only: an unlinked purchase shows nothing here,
    // and a linked refund shows its "Refund or credit for X" label without
    // the Remove button. The Mark-as-refund / Remove buttons exist only in
    // edit mode, like every other form action on the page.
    const subject = r({ id: 'sub', ver: 2, mer: 'Desk Co', tot: 3000 });
    setList([subject, original]);

    const { rerender, unmount } = render(
      <RefundLinkSection
        receipt={subject}
        budgetId="bud"
        onChanged={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(mockGetRefundSuggestion).toHaveBeenCalledWith('bud', 'sub'),
    );
    expect(screen.queryByTestId('refund-link-open')).toBeNull();

    rerender(
      <RefundLinkSection
        receipt={subject}
        budgetId="bud"
        editing
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByTestId('refund-link-open')).toBeTruthy();
    unmount();

    // Linked refund, read-only: the info line without the Remove action.
    const linked = r({ id: 'sub2', ver: 4, adj: 'orig', tot: 3000 });
    setList([linked, original]);
    render(
      <RefundLinkSection receipt={linked} budgetId="bud" onChanged={vi.fn()} />,
    );
    expect(screen.getByTestId('refund-for-label').textContent).toContain(
      'Desk Co',
    );
    expect(screen.queryByTestId('refund-unlink')).toBeNull();
  });

  it('the picker excludes self, existing refunds, and other currencies', async () => {
    const subject = r({ id: 'sub', mer: 'X' });
    setList([
      subject,
      original, // valid target
      r({ id: 'already', mer: 'Refund Co', adj: 'orig' }), // already a refund
      r({ id: 'eur', mer: 'Euro Co', cur: 'EUR' }), // different currency
      r({ id: 'pending', mer: 'Pending Co', pst: 'P' }), // not completed
    ]);
    render(
      <RefundLinkSection
        receipt={subject}
        budgetId="bud"
        editing
        onChanged={vi.fn()}
      />,
    );
    // findBy flushes the fire-and-forget suggestion fetch inside act().
    fireEvent.click(await screen.findByTestId('refund-link-open'));
    const options = screen.getAllByTestId('refund-picker-option');
    expect(options).toHaveLength(1);
    expect(options[0].textContent).toContain('Desk Co');
  });

  it('shows the link and unlinks a linked refund', async () => {
    const subject = r({ id: 'sub', ver: 4, adj: 'orig', tot: 3000 });
    setList([subject, original]);
    mockSetAdjusts.mockResolvedValue({ ...subject, adj: undefined, ver: 5 });
    const onChanged = vi.fn();

    render(
      <RefundLinkSection
        receipt={subject}
        budgetId="bud"
        editing
        onChanged={onChanged}
      />,
    );

    expect(screen.getByTestId('refund-for-label').textContent).toContain(
      'Desk Co',
    );
    // The refund action must NOT borrow the attachment flow's "link" wording
    // (the list badges use Linked / Not linked); it reads "Remove" instead, so
    // a "Not linked" receipt that is also a refund never looks self-contradictory.
    const removeButton = screen.getByTestId('refund-unlink');
    expect(removeButton.textContent).toContain('Remove');
    expect(removeButton.textContent).not.toContain('Unlink');
    fireEvent.click(removeButton);
    await waitFor(() => expect(mockSetAdjusts).toHaveBeenCalledTimes(1));
    expect(mockSetAdjusts).toHaveBeenCalledWith(
      'bud',
      'sub',
      null,
      4,
      expect.anything(),
    );
  });

  it('shows the matcher proposal and applies it on tap (Phase 2, R7)', async () => {
    const subject = r({ id: 'sub', ver: 2, mer: 'Desk Co', tot: 3000 });
    setList([subject, original]);
    mockGetRefundSuggestion.mockResolvedValue({
      suggestion: {
        originalId: 'orig',
        merchant: 'Desk Co',
        date: '2026-02-01',
        totalCents: 10000,
      },
    });
    mockSetAdjusts.mockResolvedValue({ ...subject, adj: 'orig', ver: 3 });
    const onChanged = vi.fn();

    render(
      <RefundLinkSection
        receipt={subject}
        budgetId="bud"
        onChanged={onChanged}
      />,
    );

    const banner = await screen.findByTestId('refund-suggestion-banner');
    expect(banner.textContent).toContain('Desk Co');
    expect(banner.textContent).toContain('2026-02-01');
    expect(mockGetRefundSuggestion).toHaveBeenCalledWith('bud', 'sub');

    fireEvent.click(screen.getByTestId('refund-suggestion-apply'));
    await waitFor(() => expect(mockSetAdjusts).toHaveBeenCalledTimes(1));
    // R5: applying is the existing user-confirmed link to the proposed original.
    expect(mockSetAdjusts).toHaveBeenCalledWith(
      'bud',
      'sub',
      'orig',
      2,
      expect.anything(),
    );
    expect(onChanged).toHaveBeenCalledWith(
      expect.objectContaining({ adj: 'orig' }),
    );
  });

  it('dismisses the matcher proposal without linking', async () => {
    const subject = r({ id: 'sub', mer: 'Desk Co', tot: 3000 });
    setList([subject, original]);
    mockGetRefundSuggestion.mockResolvedValue({
      suggestion: {
        originalId: 'orig',
        merchant: 'Desk Co',
        date: '2026-02-01',
        totalCents: 10000,
      },
    });

    render(
      <RefundLinkSection
        receipt={subject}
        budgetId="bud"
        onChanged={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByTestId('refund-suggestion-dismiss'));
    await waitFor(() =>
      expect(screen.queryByTestId('refund-suggestion-banner')).toBeNull(),
    );
    // Nothing was linked; the manual path lives in edit mode, so read-only
    // shows no Mark-as-refund either.
    expect(screen.queryByTestId('refund-link-open')).toBeNull();
    expect(mockSetAdjusts).not.toHaveBeenCalled();
  });

  it('never queries or shows a proposal for an already-linked receipt', () => {
    const subject = r({ id: 'sub', adj: 'orig', tot: 3000 });
    setList([subject, original]);
    render(
      <RefundLinkSection
        receipt={subject}
        budgetId="bud"
        onChanged={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('refund-suggestion-banner')).toBeNull();
    expect(mockGetRefundSuggestion).not.toHaveBeenCalled();
  });

  it('shows refunds linked to a purchase (reverse view, R3)', async () => {
    const purchase = original;
    setList([
      purchase,
      r({ id: 'ref1', adj: 'orig' }),
      r({ id: 'ref2', adj: 'orig' }),
    ]);
    render(
      <RefundLinkSection
        receipt={purchase}
        budgetId="bud"
        onChanged={vi.fn()}
      />,
    );
    expect((await screen.findByTestId('refunds-here')).textContent).toContain(
      '2 refunds',
    );
  });
});
