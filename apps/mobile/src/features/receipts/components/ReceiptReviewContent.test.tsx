/**
 * ReceiptReviewContent: the host-agnostic receipt review/edit body hosted by the
 * full-page ReceiptDetailPage (the only host after slice 5d-3). Covers the load
 * + reset guard, every render branch (clean / needs-review / parse-failed /
 * image / deductible), the imperative save (incl. the before-load no-op and the
 * lines-then-fields version chaining for itemize drafts), the retry-scan leave,
 * and revert() dropping both field edits and line drafts.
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
  mockReplaceLines,
  mockRetryParse,
  mockRequest,
  mockRequestOrThrow,
  mockShowFullscreen,
  allocationRef,
  itemizeDraftRef,
  clarifySavedRef,
} = vi.hoisted(() => ({
  mockGetDetail: vi.fn(),
  mockGetImageUrl: vi.fn(),
  mockUpdateFields: vi.fn(),
  mockReplaceLines: vi.fn(),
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
  // The draft rows the stubbed Itemize dialog reports up via onLinesChange.
  itemizeDraftRef: { current: [] as Array<Record<string, unknown>> },
  // The receipt the stubbed Clarify dialog reports via onSaved.
  clarifySavedRef: { current: {} as Record<string, unknown> },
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
    replaceLines: mockReplaceLines,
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
    onLinesChange,
    onClose,
  }: {
    onLinesChange: (lines: unknown[]) => void;
    onClose: () => void;
  }) => (
    <>
      <button
        data-testid="itemize-edit"
        onClick={() => onLinesChange(itemizeDraftRef.current)}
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
// Stubbed to its contract: auto-present visibility, close, and onSaved with a
// controllable receipt; `isUnclearLine` mirrors the real predicate (the
// component imports it from this module for the banner + auto-present).
vi.mock('./ClarifyProductsDialog', () => ({
  default: ({ isOpen, onSaved, onClose }: any) =>
    isOpen ? (
      <div data-testid="clarify-dialog">
        <button
          data-testid="clarify-saved"
          onClick={() => onSaved(clarifySavedRef.current)}
        >
          save
        </button>
        <button data-testid="clarify-close" onClick={onClose}>
          close
        </button>
      </div>
    ) : null,
  isUnclearLine: (l: { disc?: boolean; prod?: string }) =>
    !l.disc && (!l.prod || l.prod === 'other'),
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
  mockReplaceLines.mockReset().mockResolvedValue({ ...cleanReceipt, ver: 7 });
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
  itemizeDraftRef.current = [
    { id: 'l1', line: 1, raw: 'RAW 1', nm: 'Apple', tot: 250, ded: true },
  ];
  clarifySavedRef.current = { ...cleanReceipt, ver: 9 };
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

it('renders read-only labels by default; the host editing prop switches to inputs', async () => {
  const onLoadedChange = vi.fn();
  const { rerender } = render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={onLoadedChange}
    />,
  );
  // Read-only by default: the values render as labels, not inputs.
  const merchantValue = await screen.findByTestId('merchant-value');
  expect(merchantValue.textContent).toBe('Store');
  expect(screen.queryByLabelText('Merchant')).toBeNull();
  expect(screen.getByTestId('subtotal-value').textContent).toBe('$9.00');
  await waitFor(() => expect(onLoadedChange).toHaveBeenCalledWith(true));
  expect(screen.getByTestId('image-placeholder')).toBeTruthy();
  // No image means no maximize affordance.
  expect(screen.queryByTestId('receipt-image-expand')).toBeNull();
  expect(
    (screen.getByTestId('open-itemize') as HTMLButtonElement).disabled,
  ).toBe(true);

  // The host (page-toolbar pencil) turns on edit mode -> inputs, seeded.
  rerender(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
      onLoadedChange={onLoadedChange}
    />,
  );
  const merchant = screen.getByLabelText('Merchant') as HTMLInputElement;
  expect(merchant.value).toBe('Store');
  expect(screen.queryByTestId('merchant-value')).toBeNull();
  expect(
    (screen.getByTestId('open-itemize') as HTMLButtonElement).disabled,
  ).toBe(false);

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

it('fetches every segment and shows a carousel for a long receipt', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, segs: 2 },
    lines: [],
  });
  mockGetImageUrl.mockImplementation(
    async (_b: string, _r: string, seg?: number) =>
      `https://example.test/r1-seg${seg}.jpg`,
  );
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  // Both segments are fetched (1-based), and the two photos render as a
  // swipeable carousel with a position counter.
  expect(await screen.findByTestId('receipt-image-carousel')).toBeTruthy();
  expect(mockGetImageUrl).toHaveBeenCalledWith('b1', 'r1', 1);
  expect(mockGetImageUrl).toHaveBeenCalledWith('b1', 'r1', 2);
  expect(screen.getAllByAltText(/^Receipt photo/)).toHaveLength(2);
  expect(screen.getByTestId('carousel-counter').textContent).toBe('1 / 2');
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
      editing
      onDone={onDone}
      onLoadedChange={vi.fn()}
    />,
  );
  const merchant = await screen.findByLabelText('Merchant');
  fireEvent.change(merchant, { target: { value: 'Edited' } });
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockUpdateFields).toHaveBeenCalledWith(
    'b1',
    'r1',
    expect.objectContaining({ ver: 2, mer: 'Edited', sub: 900, tot: 1000 }),
    expect.anything(),
  );
  // No line draft -> no line save.
  expect(mockReplaceLines).not.toHaveBeenCalled();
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
      editing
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

  // Saving swaps in the server row AND re-seeds the fields from it, so the form
  // reads clean immediately (an entry like "5" versus the server's "5.00" can
  // no longer strand the dirty flag).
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

it('revert() (the host cancel) re-seeds the fields from the loaded row', async () => {
  const ref = React.createRef<ReceiptReviewContentHandle>();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  const merchant = (await screen.findByLabelText(
    'Merchant',
  )) as HTMLInputElement;
  fireEvent.change(merchant, { target: { value: 'Edited' } });
  expect(merchant.value).toBe('Edited');

  act(() => ref.current!.revert());
  expect((screen.getByLabelText('Merchant') as HTMLInputElement).value).toBe(
    'Store',
  );
  expect(mockUpdateFields).not.toHaveBeenCalled();
});

it('reports the parse state after each load (failed -> the host auto-edits)', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, pst: 'F' },
    lines: [],
  });
  const onParseFailedChange = vi.fn();
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
      onParseFailedChange={onParseFailedChange}
    />,
  );
  await screen.findByTestId('merchant-value');
  expect(onParseFailedChange).toHaveBeenLastCalledWith(true);
});

it('reports a clean parse as not-failed', async () => {
  const onParseFailedChange = vi.fn();
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
      onParseFailedChange={onParseFailedChange}
    />,
  );
  await screen.findByTestId('merchant-value');
  expect(onParseFailedChange).toHaveBeenLastCalledWith(false);
});

it('itemize drafts ride the toolbar save: lines first, then fields, version chained', async () => {
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onDirtyChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
      onDirtyChange={onDirtyChange}
    />,
  );
  const merchant = await screen.findByLabelText('Merchant');
  expect(mockGetDetail).toHaveBeenCalledTimes(1);

  // Line edits arrive as a draft (no API call yet) and report dirty.
  fireEvent.click(screen.getByTestId('itemize-edit'));
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
  expect(mockReplaceLines).not.toHaveBeenCalled();

  // Edit a field too, so both steps of the combined save run.
  fireEvent.change(merchant, { target: { value: 'Edited' } });

  await act(async () => {
    await ref.current!.save();
  });
  // The draft lines persist first, against the loaded version...
  expect(mockReplaceLines).toHaveBeenCalledTimes(1);
  const [bgt, rid, savedLines, ver] = mockReplaceLines.mock.calls[0];
  expect(bgt).toBe('b1');
  expect(rid).toBe('r1');
  expect(ver).toBe(2);
  expect(savedLines[0]).toMatchObject({ nm: 'Apple', tot: 250, ded: true });
  // ...then the fields, with the version replaceLines returned.
  expect(mockUpdateFields).toHaveBeenCalledWith(
    'b1',
    'r1',
    expect.objectContaining({ mer: 'Edited', ver: 7 }),
    expect.anything(),
  );
  // The regenerated rows refetch in the background.
  await waitFor(() => expect(mockGetDetail).toHaveBeenCalledTimes(2));
});

it('revert() also drops a pending line draft', async () => {
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onDirtyChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
      onDirtyChange={onDirtyChange}
    />,
  );
  await screen.findByLabelText('Merchant');
  fireEvent.click(screen.getByTestId('itemize-edit'));
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));

  act(() => ref.current!.revert());
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));

  // A save after the revert has nothing to persist.
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockReplaceLines).not.toHaveBeenCalled();
  expect(mockUpdateFields).not.toHaveBeenCalled();
});

it('auto-presents the clarify dialog when a parsed receipt loads with unclear products', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: cleanReceipt,
    lines: [
      { id: 'u1', nm: 'MISC ITEM', prod: 'other', disc: false },
      { id: 'c1', nm: 'Bananas', prod: 'bananas', disc: false },
    ],
  });
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  expect(await screen.findByTestId('clarify-dialog')).toBeTruthy();
  // The banner shows the unclear count as the re-entry point.
  expect(screen.getByTestId('clarify-banner').textContent).toContain(
    '1 product needs a clearer name',
  );
});

it('the banner reopens the clarify dialog after closing it', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: cleanReceipt,
    lines: [{ id: 'u1', nm: 'MISC ITEM', prod: 'other', disc: false }],
  });
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByTestId('clarify-close'));
  expect(screen.queryByTestId('clarify-dialog')).toBeNull();
  fireEvent.click(screen.getByTestId('clarify-open'));
  expect(screen.getByTestId('clarify-dialog')).toBeTruthy();
});

it('shows a Rename banner (but does not auto-present) when every product is clear', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: cleanReceipt,
    lines: [{ id: 'c1', nm: 'Bananas', prod: 'bananas', disc: false }],
  });
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  await screen.findByTestId('merchant-value');
  // A clean scan is never interrupted by a forced modal...
  expect(screen.queryByTestId('clarify-dialog')).toBeNull();
  // ...but the rename affordance is available (broadened entry point) and reads
  // as a rename rather than a "needs a clearer name" nudge.
  expect(screen.getByTestId('clarify-banner').textContent).toContain(
    'Rename any product',
  );
  expect(screen.getByTestId('clarify-open').textContent).toContain('Rename');
  // Tapping it opens the same dialog on demand.
  fireEvent.click(screen.getByTestId('clarify-open'));
  expect(screen.getByTestId('clarify-dialog')).toBeTruthy();
});

it('shows no banner when there are no renameable product lines', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: cleanReceipt,
    // A discount-only line is never renamable, so there is nothing to offer.
    lines: [{ id: 'd1', nm: 'COUPON', disc: true }],
  });
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  await screen.findByTestId('merchant-value');
  expect(screen.queryByTestId('clarify-dialog')).toBeNull();
  expect(screen.queryByTestId('clarify-banner')).toBeNull();
});

it('a clarify save refreshes the rows and notifies the host', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: cleanReceipt,
    lines: [{ id: 'u1', nm: 'MISC ITEM', prod: 'other', disc: false }],
  });
  const onProductsClarified = vi.fn();
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
      onProductsClarified={onProductsClarified}
    />,
  );
  await screen.findByTestId('clarify-dialog');
  expect(mockGetDetail).toHaveBeenCalledTimes(1);
  await act(async () => {
    fireEvent.click(screen.getByTestId('clarify-saved'));
  });
  // Canonicals may have changed: the rows refetch and the host is told so it
  // can refresh the split preview.
  await waitFor(() => expect(mockGetDetail).toHaveBeenCalledTimes(2));
  expect(onProductsClarified).toHaveBeenCalled();
});
