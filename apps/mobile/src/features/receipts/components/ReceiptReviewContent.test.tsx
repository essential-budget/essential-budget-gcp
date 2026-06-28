/**
 * ReceiptReviewContent: the host-agnostic receipt review/edit body hosted by the
 * full-page ReceiptDetailPage (the only host after slice 5d-3). Covers the load
 * + reset guard, every render branch (clean / needs-review / parse-failed /
 * image / deductible), the imperative save (incl. the before-load no-op), the
 * retry-scan leave, and the re-itemize refresh.
 */

import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  waitFor,
  act,
  fireEvent,
} from '@testing-library/react';

const {
  mockGetDetail,
  mockGetImageUrl,
  mockUpdateFields,
  mockRetryParse,
  mockRequest,
  mockRequestOrThrow,
  mockShowFullscreen,
  allocationRef,
  itemizeUpdatedRef,
} = vi.hoisted(() => ({
  mockGetDetail: vi.fn(),
  mockGetImageUrl: vi.fn(),
  mockUpdateFields: vi.fn(),
  mockRetryParse: vi.fn(),
  mockRequest: vi.fn(),
  mockRequestOrThrow: vi.fn(),
  mockShowFullscreen: vi.fn(),
  allocationRef: {
    current: {
      vatInclusive: false,
      effectiveRate: 0.11,
      isEstimate: false,
      deductibleSubtotal: 0,
      deductibleTax: 0,
    } as Record<string, unknown>,
  },
  itemizeUpdatedRef: { current: {} as Record<string, unknown> },
}));

vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    request: mockRequest,
    requestOrThrow: mockRequestOrThrow,
  }),
}));
vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    getDetail: mockGetDetail,
    getImageUrl: mockGetImageUrl,
    updateFields: mockUpdateFields,
    retryParse: mockRetryParse,
  },
}));
vi.mock('../utils/taxAllocation', () => ({
  computeTaxAllocation: () => allocationRef.current,
  formatRate: (r: number | null) =>
    r === null ? 'n/a' : `${Math.round(r * 100)}%`,
}));
vi.mock('./ItemizeReceiptDialog', () => ({
  default: ({
    onSaved,
    onClose,
  }: {
    onSaved: (r: unknown) => void;
    onClose: () => void;
  }) => (
    <>
      <button
        data-testid="itemize-saved"
        onClick={() => onSaved(itemizeUpdatedRef.current)}
      >
        itemize
      </button>
      <button data-testid="itemize-close" onClick={onClose}>
        close
      </button>
    </>
  ),
  formatCents: (c?: number) => `$${((c ?? 0) / 100).toFixed(2)}`,
}));
vi.mock('./ReceiptLinkSection', () => ({ default: () => null }));
vi.mock('./RefundLinkSection', () => ({ default: () => null }));
vi.mock('@/core/contexts/FullscreenOverlayContext', () => ({
  useFullscreenOverlay: () => ({
    showFullscreen: mockShowFullscreen,
    hideFullscreen: vi.fn(),
    isVisible: false,
  }),
}));
vi.mock('@/core/components/IconButton', () => ({
  IconButton: ({ onClick, ariaLabel, testId }: any) => (
    <button onClick={onClick} aria-label={ariaLabel} data-testid={testId}>
      {ariaLabel}
    </button>
  ),
}));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <span>{label}</span>,
}));
vi.mock('@/core/components/AiPigLoader', () => ({
  default: ({ message, testId }: any) => (
    <div data-testid={testId}>{message}</div>
  ),
}));
vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick, ...p }: any) => (
    <button onClick={onClick} data-testid={p['data-testid']}>
      {children}
    </button>
  ),
  IonInput: (p: any) => (
    <input
      aria-label={p['aria-label'] ?? p.label}
      value={p.value ?? ''}
      data-testid={p['data-testid']}
      onChange={(e) => p.onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonItem: ({ children, ...p }: any) => (
    <div data-testid={p['data-testid']}>{children}</div>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children, ...p }: any) => (
    <span data-testid={p['data-testid']}>{children}</span>
  ),
  IonSpinner: () => <span data-testid="spinner" />,
}));

import ReceiptReviewContent, {
  type ReceiptReviewContentHandle,
} from './ReceiptReviewContent';

const cleanReceipt = {
  id: 'r1',
  ver: 2,
  mer: 'Store',
  dt: '2026-01-02',
  sub: 900,
  tax: 100,
  tip: 0,
  tot: 1000,
  cur: 'USD',
  pst: 'C',
  review: false,
  lineCount: 0,
  country: 'US',
};
const updatedReceipt = { ...cleanReceipt, ver: 3, mer: 'Store Renamed' };

beforeEach(() => {
  mockGetDetail
    .mockReset()
    .mockResolvedValue({ receipt: cleanReceipt, lines: [] });
  mockGetImageUrl.mockReset().mockResolvedValue(null);
  mockUpdateFields.mockReset().mockResolvedValue(updatedReceipt);
  mockRetryParse.mockReset().mockResolvedValue(cleanReceipt);
  mockShowFullscreen.mockReset();
  mockRequest
    .mockReset()
    .mockImplementation(
      async (
        fn: (opts: unknown) => Promise<unknown>,
        opts: { onSuccess?: () => void },
      ) => {
        await fn({ correlationId: 'c' });
        opts?.onSuccess?.();
        return { ok: true };
      },
    );
  mockRequestOrThrow
    .mockReset()
    .mockImplementation((fn: (opts: unknown) => Promise<unknown>) =>
      fn({ correlationId: 'c' }),
    );
  allocationRef.current = {
    vatInclusive: false,
    effectiveRate: 0.11,
    isEstimate: false,
    deductibleSubtotal: 0,
    deductibleTax: 0,
  };
  itemizeUpdatedRef.current = { ...cleanReceipt, lineCount: 3 };
});

it('renders nothing and reports not-loaded until the detail resolves', async () => {
  mockGetDetail.mockReturnValue(new Promise(() => {}));
  const onLoadedChange = vi.fn();
  const { container } = render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={onLoadedChange}
    />,
  );
  // The host page owns the single page-load spinner, so this body renders
  // nothing until the detail resolves (no second spinner stacked under it).
  expect(container.firstChild).toBeNull();
  await waitFor(() => expect(onLoadedChange).toHaveBeenCalledWith(false));
});

it('renders the editable fields once loaded and reports loaded', async () => {
  const onLoadedChange = vi.fn();
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={onLoadedChange}
    />,
  );
  const merchant = await screen.findByLabelText('Merchant');
  expect((merchant as HTMLInputElement).value).toBe('Store');
  await waitFor(() => expect(onLoadedChange).toHaveBeenCalledWith(true));
  expect(screen.getByTestId('image-placeholder')).toBeTruthy();
  // No image means no maximize affordance.
  expect(screen.queryByTestId('receipt-image-expand')).toBeNull();

  // Drive each field handler (covers the setX onIonInput bodies).
  for (const label of [
    'Merchant',
    'Date',
    'Subtotal',
    'Sales Tax',
    'Tip',
    'Total',
  ]) {
    fireEvent.change(screen.getByLabelText(label), {
      target: { value: '5.00' },
    });
  }
  // Open then close the itemize surface.
  fireEvent.click(screen.getByTestId('open-itemize'));
  fireEvent.click(screen.getByTestId('itemize-close'));
});

it('renders the receipt image when a URL is available', async () => {
  mockGetImageUrl.mockResolvedValue('https://example.test/r1.jpg');
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  const img = (await screen.findByAltText('Receipt')) as HTMLImageElement;
  expect(img.src).toContain('r1.jpg');
});

it('maximizes the receipt image to fullscreen via the expand button', async () => {
  mockGetImageUrl.mockResolvedValue('https://example.test/r1.jpg');
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  const expand = await screen.findByTestId('receipt-image-expand');
  fireEvent.click(expand);
  expect(mockShowFullscreen).toHaveBeenCalledTimes(1);
  // The overlay content is the zoomable receipt image.
  const content = mockShowFullscreen.mock.calls[0][0] as React.ReactElement<{
    src: string;
    testId: string;
  }>;
  expect(content.props.src).toContain('r1.jpg');
  expect(content.props.testId).toBe('receipt-fullscreen-zoom');
});

it('shows the needs-review note for a flagged scan', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, review: true, pst: 'C' },
    lines: [],
  });
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  expect(await screen.findByTestId('needs-review-note')).toBeTruthy();
});

it('shows the parse-failed note + retry, and leaving fires onDone', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, pst: 'F', perr: 'blurry' },
    lines: [],
  });
  const onDone = vi.fn();
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={onDone}
      onLoadedChange={vi.fn()}
    />,
  );
  const note = await screen.findByTestId('parse-failed-note');
  expect(note.textContent).toContain('blurry');
  await act(async () => {
    fireEvent.click(screen.getByTestId('retry-parse-button'));
  });
  expect(mockRetryParse).toHaveBeenCalledWith('b1', 'r1', expect.anything());
  expect(onDone).toHaveBeenCalled();
});

it('shows the deductible summary when lines are flagged', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: cleanReceipt,
    lines: [{ id: 'l1', ded: true, disc: false }],
  });
  allocationRef.current = {
    vatInclusive: true,
    effectiveRate: null,
    isEstimate: true,
    deductibleSubtotal: 500,
    deductibleTax: 40,
  };
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  const line = await screen.findByTestId('deductible-summary-line');
  expect(line.textContent).toContain('Deductible');
});

it('save() persists the edited fields with the current version and stays (no navigation)', async () => {
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onDone = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      onDone={onDone}
      onLoadedChange={vi.fn()}
    />,
  );
  await screen.findByLabelText('Merchant');
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockUpdateFields).toHaveBeenCalledWith(
    'b1',
    'r1',
    expect.objectContaining({ ver: 2, mer: 'Store', sub: 900, tot: 1000 }),
    expect.anything(),
  );
  // Navigation is the page's call now (Save stays in place to commit the split).
  expect(onDone).not.toHaveBeenCalled();
});

it('reports dirty when a field changes and clean again after save', async () => {
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onDirtyChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onDirtyChange={onDirtyChange}
    />,
  );
  const merchant = await screen.findByLabelText('Merchant');
  // Freshly loaded -> clean.
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));

  // Editing a field reports dirty.
  fireEvent.change(merchant, { target: { value: 'Edited' } });
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));

  // Saving swaps in the server row (updatedReceipt has mer 'Store Renamed'); the
  // edited field still differs from it, so it stays dirty until the value matches.
  fireEvent.change(merchant, { target: { value: 'Store Renamed' } });
  await act(async () => {
    await ref.current!.save();
  });
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
});

it('save() is a no-op before the detail has loaded', async () => {
  mockGetDetail.mockReturnValue(new Promise(() => {}));
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onDone = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      onDone={onDone}
      onLoadedChange={vi.fn()}
    />,
  );
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockRequestOrThrow).not.toHaveBeenCalled();
  expect(onDone).not.toHaveBeenCalled();
});

it('re-itemizing refreshes the line items', async () => {
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  await screen.findByLabelText('Merchant');
  expect(mockGetDetail).toHaveBeenCalledTimes(1);
  await act(async () => {
    fireEvent.click(screen.getByTestId('itemize-saved'));
  });
  // onSaved re-fetches the detail to refresh the line list.
  await waitFor(() => expect(mockGetDetail).toHaveBeenCalledTimes(2));
});
