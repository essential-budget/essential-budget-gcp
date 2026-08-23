/**
 * ReceiptReviewContent: the host-agnostic receipt review/edit body hosted by the
 * full-page ReceiptDetailPage (the only host after slice 5d-3). Covers the load
 * + reset guard, every render branch (clean / needs-review / parse-failed /
 * image / deductible), the imperative save (incl. the before-load no-op, the
 * lines-then-fields version chaining for itemize drafts, and mark-reviewed on an
 * untouched flagged receipt), the retry-scan leave, and revert() dropping field
 * edits and the line draft.
 */

import React from 'react';
import { DateUtils } from '@my-eb-app/shared';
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
  mockGetCachedReceipt,
  mockGetImageUrl,
  mockGetProductPhotoUrl,
  mockListForReceipt,
  mockUpdateFields,
  mockReplaceLines,
  mockMarkReviewed,
  mockRetryParse,
  mockRequest,
  mockRequestOrThrow,
  mockShowFullscreen,
  allocationRef,
} = vi.hoisted(() => ({
  mockGetDetail: vi.fn(),
  mockGetCachedReceipt: vi.fn(),
  mockGetImageUrl: vi.fn(),
  mockGetProductPhotoUrl: vi.fn(),
  mockListForReceipt: vi.fn(),
  mockUpdateFields: vi.fn(),
  mockReplaceLines: vi.fn(),
  mockMarkReviewed: vi.fn(),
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
    getCachedReceipt: mockGetCachedReceipt,
    getImageUrl: mockGetImageUrl,
    getProductPhotoUrl: mockGetProductPhotoUrl,
    updateFields: mockUpdateFields,
    replaceLines: mockReplaceLines,
    markReviewed: mockMarkReviewed,
    retryParse: mockRetryParse,
  },
}));
vi.mock('../services/productRecord.service', () => ({
  productRecordService: { listForReceipt: mockListForReceipt },
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    presentSuccess: vi.fn(),
    presentError: vi.fn(),
    presentInfo: vi.fn(),
  }),
}));
vi.mock('../utils/taxAllocation', () => ({
  computeTaxAllocation: () => allocationRef.current,
  formatRate: (r: number | null) =>
    r === null ? 'n/a' : `${Math.round(r * 100)}%`,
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
  mockGetCachedReceipt.mockReset().mockReturnValue(null);
  mockGetDetail
    .mockReset()
    .mockResolvedValue({ receipt: cleanReceipt, lines: [] });
  mockGetImageUrl.mockReset().mockResolvedValue(null);
  mockGetProductPhotoUrl.mockReset().mockResolvedValue(null);
  mockListForReceipt.mockReset().mockResolvedValue([]);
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
  mockMarkReviewed
    .mockReset()
    .mockResolvedValue({ ...cleanReceipt, ver: 3, review: false });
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

it('renders the cached list row immediately while full detail refreshes', async () => {
  mockGetCachedReceipt.mockReturnValue(cleanReceipt);
  mockGetDetail.mockReturnValue(new Promise(() => {}));
  const onLoadedChange = vi.fn();

  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={onLoadedChange}
    />,
  );

  expect(screen.getByTestId('merchant-value').textContent).toBe('Store');
  // The read-only date is the shared formatter's output for the receipt's
  // instant (one formatter, both surfaces: audit P2-6), never the raw ISO day.
  expect(screen.getByTestId('date-value').textContent).toBe(
    DateUtils.formatDate(new Date('2026-01-02'), 'medium'),
  );
  await waitFor(() => expect(onLoadedChange).toHaveBeenCalledWith(true));
  expect(mockGetDetail).toHaveBeenCalledWith('b1', 'r1');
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
  // Read-only renders NO line-items surface at all: the unified card in the
  // association column owns the read-only list now (Track 3 C1 / D13).
  expect(screen.queryByText('Receipt Line Items')).toBeNull();
  expect(screen.queryByTestId('line-items-empty')).toBeNull();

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
  // No line-items UI in edit mode either: the unified card owns it (DF1/DF2).
  expect(screen.queryByText('Receipt Line Items')).toBeNull();
  expect(screen.queryByTestId('line-items-empty')).toBeNull();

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
});

it('renders NO line-items UI in any mode; reports the lines up for the unified card', async () => {
  const lines = [
    { id: 'l1', nm: 'Great Value 2% Milk', raw: 'GV MLK', tot: 250, qty: 2 },
    { id: 'l2', raw: 'BANANAS', tot: 119, qty: 0.878 },
    { id: 'l3', nm: 'Coupon', raw: 'COUPON', tot: 50, disc: true },
  ];
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 3 },
    lines,
  });
  const onLineItemsViewChange = vi.fn();
  const { rerender } = render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
    />,
  );
  // While the detail loads there is nothing to hand the card.
  expect(onLineItemsViewChange).toHaveBeenCalledWith(null);
  await screen.findByTestId('merchant-value');
  // The read-only list, the Total Items field, and the whole line-items editor
  // moved to the unified ReceiptLineItemsCard (Track 3 fold, DF1/DF2): this
  // body renders none of them, read-only...
  expect(screen.queryByText('Total Items')).toBeNull();
  expect(screen.queryByTestId('total-items-value')).toBeNull();
  expect(screen.queryByText('Receipt Line Items')).toBeNull();
  expect(screen.queryByTestId('line-items-empty')).toBeNull();
  // ...and instead reports the loaded lines (with the money fields the card's
  // allocation needs) up to the host page.
  await waitFor(() =>
    expect(onLineItemsViewChange).toHaveBeenCalledWith({
      lines,
      taxCents: 100,
      cur: 'USD',
      country: 'US',
      // This detail carried no ranking, so the card is handed an empty set: a
      // receipt nothing fired on, not a receipt whose hints failed to arrive.
      scanHintLineNos: new Set(),
      // And no line resolves to a photographed trade item, which is the same
      // kind of answer: rows with no pictures, not pictures that failed (C.6).
      photoUrlByLineId: new Map(),
      // Nor to a trade item at all: nobody has scanned a package onto this
      // receipt, so every line reads as remembered or guessed (D.8, R18).
      productByLineId: new Map(),
    }),
  );

  // Edit mode ALSO renders no line-items surface here (DF2).
  rerender(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
    />,
  );
  expect(screen.queryByText('Receipt Line Items')).toBeNull();
  expect(screen.queryByTestId('line-items-empty')).toBeNull();
});

it('patchLine seeds the draft from the saved rows, merges the edit, and re-reports it', async () => {
  const lines = [
    { id: 'l1', line: 1, raw: 'GV MLK', nm: 'Milk', tot: 250, ded: false },
    { id: 'l2', line: 2, raw: 'BANANAS', tot: 119, ded: false },
  ];
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 2 },
    lines,
  });
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onLineItemsViewChange = vi.fn();
  const onRequestEditing = vi.fn();
  const onDirtyChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
      onRequestEditing={onRequestEditing}
      onDirtyChange={onDirtyChange}
    />,
  );
  await screen.findByTestId('merchant-value');
  onLineItemsViewChange.mockClear();

  // The card's Ded toggle flows in through patchLine while the page is still
  // read-only: it seeds the draft, merges the flag, pulls the page into edit
  // mode, and turns dirty.
  act(() => ref.current!.patchLine('l1', { ded: true }));
  expect(onRequestEditing).toHaveBeenCalled();
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
  await waitFor(() =>
    expect(onLineItemsViewChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        lines: [
          expect.objectContaining({ id: 'l1', ded: true }),
          expect.objectContaining({ id: 'l2', ded: false }),
        ],
      }),
    ),
  );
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

it('renders no deductible summary of its own (it moved to the unified card, D5)', async () => {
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
  await screen.findByTestId('merchant-value');
  expect(screen.queryByTestId('deductible-summary-line')).toBeNull();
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

it('line drafts ride the toolbar save: lines first, then fields, version chained', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 1 },
    lines: [{ id: 'l1', line: 1, raw: 'RAW 1', nm: 'Aple', tot: 200 }],
  });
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

  // Line edits arrive as a draft via patchLine (no API call yet) + report dirty.
  act(() => ref.current!.patchLine('l1', { nm: 'Apple', tot: 250, ded: true }));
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

it('a name correction keeps the scanned product code on the line', async () => {
  // The save REPLACES every line, so a payload that dropped the scanned code
  // would erase it from the whole receipt the first time someone fixes a name.
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 2 },
    lines: [
      {
        id: 'l1',
        line: 1,
        raw: 'SBR 8OZ PN 040822346130',
        upc: '040822346130',
        nm: "Sweet Baby Ray's Barbecue Sauce",
        tot: 348,
      },
      { id: 'l2', line: 2, raw: 'DELI COUNTER', tot: 134 },
    ],
  });
  const ref = React.createRef<ReceiptReviewContentHandle>();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
    />,
  );
  await screen.findByLabelText('Merchant');

  act(() =>
    ref.current!.patchLine('l1', { nm: 'Sabra Roasted Pine Nut Hummus' }),
  );
  await act(async () => {
    await ref.current!.save();
  });

  const [, , savedLines] = mockReplaceLines.mock.calls[0];
  expect(savedLines[0]).toMatchObject({
    upc: '040822346130',
    nm: 'Sabra Roasted Pine Nut Hummus',
  });
  // A line that printed no code still sends none.
  expect(savedLines[1].upc).toBeUndefined();
});

it('revert() also drops a pending line draft', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 1 },
    lines: [{ id: 'l1', line: 1, raw: 'RAW 1', nm: 'Aple', tot: 200 }],
  });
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
  act(() => ref.current!.patchLine('l1', { nm: 'Apple' }));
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

it('reports needs-review to the host, and saving an untouched flagged receipt marks it reviewed', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, review: true },
    lines: [],
  });
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onNeedsReviewChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
      onNeedsReviewChange={onNeedsReviewChange}
    />,
  );
  await screen.findByTestId('merchant-value');
  // waitFor, not a bare expect: the flag is reported from a passive effect,
  // which React flushes after the commit that findByTestId observes. On a
  // slow runner the assertion can otherwise run before the effect and still
  // see the mount-time false (flaked in CI).
  await waitFor(() =>
    expect(onNeedsReviewChange).toHaveBeenLastCalledWith(true),
  );

  // Nothing is dirty: the save IS the review ("everything is right").
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockMarkReviewed).toHaveBeenCalledWith('b1', 'r1', expect.anything());
  expect(mockUpdateFields).not.toHaveBeenCalled();
  expect(mockReplaceLines).not.toHaveBeenCalled();
  // The cleared flag reports back so the host's Save gating updates.
  await waitFor(() =>
    expect(onNeedsReviewChange).toHaveBeenLastCalledWith(false),
  );
});

it('a corrective save does not double-clear: the field save already cleared the flag', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, review: true },
    lines: [],
  });
  // A corrective save that reconciles clears needs_review server-side; the
  // returned row reflects it, so the client never needs the mark-reviewed step.
  mockUpdateFields.mockResolvedValue({ ...updatedReceipt, review: false });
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
  const merchant = await screen.findByLabelText('Merchant');
  fireEvent.change(merchant, { target: { value: 'Edited' } });
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockUpdateFields).toHaveBeenCalled();
  expect(mockMarkReviewed).not.toHaveBeenCalled();
});

it('a corrective edit that stays un-summable keeps the review flag (honours the G4 guard)', async () => {
  // The d585d0c6-shaped under-parse: a flagged receipt whose line items do not
  // sum to the subtotal. The user edits it on the review page, but the edit
  // does NOT reconcile, so the server's edit path recomputes needs_review=true
  // (the G4 backend guard). The client must honour that verdict and NOT fall
  // through to markReviewed, which would clear the flag the backend correctly
  // kept - defeating the guard end-to-end.
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, review: true },
    lines: [],
  });
  // The field-edit save returns the receipt STILL flagged (reconciliation
  // failed on the resulting totals + lines).
  mockUpdateFields.mockResolvedValue({ ...updatedReceipt, review: true });
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onNeedsReviewChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
      onNeedsReviewChange={onNeedsReviewChange}
    />,
  );
  const merchant = await screen.findByLabelText('Merchant');
  fireEvent.change(merchant, { target: { value: 'Edited' } });
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockUpdateFields).toHaveBeenCalled();
  // The corrective edit made needs_review the server's call; the mark-reviewed
  // fallback must NOT fire and silently clear it.
  expect(mockMarkReviewed).not.toHaveBeenCalled();
  // The still-flagged state reports up, so the host keeps the receipt in review.
  await waitFor(() =>
    expect(onNeedsReviewChange).toHaveBeenLastCalledWith(true),
  );
});

it('a line-item edit that stays un-summable also keeps the flag (no mark-reviewed fallback)', async () => {
  // Same guard via the line-items path: editing a line's name/amount leaves the
  // receipt un-summable, replaceLines returns needs_review=true, and the client
  // must not clear it. Covers the linesDirty leg of the corrective-edit gate.
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, review: true, lineCount: 1 },
    lines: [{ id: 'l1', line: 1, raw: 'KLX ML 4X', nm: 'Aple', tot: 200 }],
  });
  mockReplaceLines.mockResolvedValue({
    ...cleanReceipt,
    ver: 7,
    review: true,
  });
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onNeedsReviewChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
      onNeedsReviewChange={onNeedsReviewChange}
    />,
  );
  await screen.findByLabelText('Merchant');
  act(() => ref.current!.patchLine('l1', { nm: 'Apple', tot: 250 }));
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockReplaceLines).toHaveBeenCalled();
  expect(mockMarkReviewed).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(onNeedsReviewChange).toHaveBeenLastCalledWith(true),
  );
});

it('sends a CLEARED name as no name, so the server sees the clear', async () => {
  // The card renders the budget's OWN name for a product where it has one, so
  // emptying that input is the user deleting the name in front of them. The
  // payload has to carry that as an absent name: a blank string sent as a name
  // would be a rename to nothing, and the server tells a clear from an untouched
  // line by the row it was read from.
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 2 },
    lines: [
      {
        id: 'l1',
        line: 1,
        raw: 'GW ORG WHL MILK',
        nm: 'Greenwise Milk',
        tot: 279,
      },
      { id: 'l2', line: 2, raw: 'FARM FRESH EGGS', nm: 'Eggs', tot: 349 },
    ],
  });
  const ref = React.createRef<ReceiptReviewContentHandle>();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
    />,
  );
  await screen.findByLabelText('Merchant');

  act(() => ref.current!.patchLine('l1', { nm: '' }));
  await act(async () => {
    await ref.current!.save();
  });

  const sent = mockReplaceLines.mock.calls[0]![2] as Array<
    Record<string, unknown>
  >;
  expect(sent[0]!.nm).toBeUndefined();
  // The line beside it still carries its name, so the save is one clear rather
  // than a payload that lost every name.
  expect(sent[1]!.nm).toBe('Eggs');
});

it('sends back the name token the read handed it, and then the refreshed one', async () => {
  // The card shows the budget's OWN name for a product where it has one, and
  // the save sends every line back - so the server has to know WHICH answers
  // this payload was drawn from, or a line nobody touched arrives looking like
  // a rename. The token is opaque: the client is handed it by the read and only
  // ever echoes it, so it is the authority on nothing.
  mockGetDetail
    .mockReset()
    .mockResolvedValueOnce({
      receipt: { ...cleanReceipt, lineCount: 1 },
      lines: [{ id: 'l1', line: 1, raw: 'RAW 1', nm: 'Aple', tot: 200 }],
      nameToken: 'answers-at-read', // pragma: allowlist secret
    })
    .mockResolvedValue({
      receipt: { ...cleanReceipt, lineCount: 1 },
      lines: [{ id: 'l1', line: 1, raw: 'RAW 1', nm: 'Apple', tot: 200 }],
      nameToken: 'answers-after-the-correction', // pragma: allowlist secret
    });
  const ref = React.createRef<ReceiptReviewContentHandle>();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
    />,
  );
  await screen.findByLabelText('Merchant');

  act(() => ref.current!.patchLine('l1', { nm: 'Apple' }));
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockReplaceLines.mock.calls[0]![4]).toBe('answers-at-read');

  // The save recorded a correction, so the answers moved. The refetch that
  // brings the regenerated rows back has to bring the new token with them, or
  // the next save would present the one it already superseded.
  await waitFor(() => expect(mockGetDetail).toHaveBeenCalledTimes(2));
  act(() => ref.current!.patchLine('l1', { nm: 'Apple, Honeycrisp' }));
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockReplaceLines.mock.calls[1]![4]).toBe(
    'answers-after-the-correction',
  );
});

// ---------------------------------------------------------------------------
// The scan ranking reaches the card (D.6; D.5, R16, strategy 6.6)
//
// The ranking is computed and tested server-side, and D.5 proved the card marks
// the rows it is given. What was missing between them - and what these cover -
// is this body carrying `scanHints` off the detail read into the view model the
// page hands the card, without a second request and without an order.
// ---------------------------------------------------------------------------

it("lifts the detail read's scan hints to the card as a set of line numbers (D.6)", async () => {
  const lines = [
    { id: 'l1', line: 1, nm: 'Great Value 2% Milk', raw: 'GV MLK', tot: 250 },
    { id: 'l2', line: 2, raw: 'MYSTERY', tot: 899 },
    { id: 'l3', line: 3, nm: 'Bananas', raw: 'BANANAS', tot: 119 },
  ];
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 3 },
    lines,
    // Ranked, most worth scanning first - and line 1 is not in it.
    scanHints: [
      { lineNo: 2, score: 9, reasons: ['name-missing', 'expensive'] },
      { lineNo: 3, score: 2, reasons: ['never-verified'] },
    ],
  });
  const onLineItemsViewChange = vi.fn();
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
    />,
  );
  await screen.findByTestId('merchant-value');

  await waitFor(() => {
    const view = onLineItemsViewChange.mock.lastCall![0];
    expect(view.scanHintLineNos).toEqual(new Set([2, 3]));
  });
  const view = onLineItemsViewChange.mock.lastCall![0];
  // A SET, not the ranked list: there is no order here for a consumer to sort,
  // hide or disable rows by, which is what keeps the hint guiding and not
  // gating (strategy 6.6). The unranked line is simply absent.
  expect(view.scanHintLineNos).toBeInstanceOf(Set);
  expect(view.scanHintLineNos.has(1)).toBe(false);
  // And every line is still reported, in the order the read returned them: the
  // ranking marks rows, it never selects which ones the card may show.
  expect(view.lines).toEqual(lines);

  // No second request was made for any of it: the hints rode the detail read.
  expect(mockGetDetail).toHaveBeenCalledTimes(1);
});

it('re-reads the ranking with the rows a line save regenerates (D.6)', async () => {
  const before = [{ id: 'l1', line: 1, raw: 'MYSTERY', tot: 899 }];
  const after = [
    { id: 'l1', line: 1, raw: 'MYSTERY', nm: 'Skillet', tot: 899 },
  ];
  mockGetDetail
    .mockReset()
    .mockResolvedValueOnce({
      receipt: { ...cleanReceipt, lineCount: 1 },
      lines: before,
      scanHints: [{ lineNo: 1, score: 9, reasons: ['name-missing'] }],
    })
    // The name a person typed is a person confirming that line, so the server
    // stops ranking it.
    .mockResolvedValue({
      receipt: { ...cleanReceipt, lineCount: 1 },
      lines: after,
      scanHints: [],
    });
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onLineItemsViewChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
    />,
  );
  await screen.findByLabelText('Merchant');
  await waitFor(() =>
    expect(onLineItemsViewChange.mock.lastCall![0].scanHintLineNos).toEqual(
      new Set([1]),
    ),
  );

  act(() => ref.current!.patchLine('l1', { nm: 'Skillet' }));
  await act(async () => {
    await ref.current!.save();
  });

  // Refreshing the rows without refreshing the ranking would leave "Worth
  // scanning" on the line just resolved.
  await waitFor(() => expect(mockGetDetail).toHaveBeenCalledTimes(2));
  await waitFor(() =>
    expect(onLineItemsViewChange.mock.lastCall![0].scanHintLineNos).toEqual(
      new Set(),
    ),
  );
});

// ---------------------------------------------------------------------------
// The product photographs reach the card's slot (C.6; R17, B6)
//
// D.2 built the read-mode row's leading thumbnail and proved it renders what it
// is given. C.6 built the route that serves the bytes. These cover the piece
// between them: this body resolving each line's photograph and lifting it with
// the rows, without serializing a page load and without failing one.
// ---------------------------------------------------------------------------

const COKE = '00049000028911';

it('lifts a photograph per line, keyed by line id (C.6)', async () => {
  const lines = [
    { id: 'l1', line: 1, nm: 'Coca-Cola Classic', raw: 'COKE', tot: 749 },
    { id: 'l2', line: 2, nm: 'Coca-Cola Classic', raw: 'COKE', tot: 749 },
    { id: 'l3', line: 3, nm: 'Bananas', raw: 'BANANAS', tot: 119 },
  ];
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 3 },
    lines,
  });
  // Two lines are the same trade item; the third has a record with no
  // photograph (B8: a photo is the price of contributing, never a condition of
  // using), so it gets no thumbnail and no request.
  mockListForReceipt.mockResolvedValue([
    {
      line: 1,
      rec: {
        id: 'rec-1',
        gtin: COKE,
        photoSrc: 'camera_read',
        photoVer: '2026-08-16T12:00:00.000Z',
      },
    },
    {
      line: 2,
      rec: {
        id: 'rec-1',
        gtin: COKE,
        photoSrc: 'camera_read',
        photoVer: '2026-08-16T12:00:00.000Z',
      },
    },
    { line: 3, rec: { id: 'rec-2', gtin: '00040822346131' } },
  ]);
  mockGetProductPhotoUrl.mockResolvedValue('blob:coke-front');

  const onLineItemsViewChange = vi.fn();
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
    />,
  );
  await screen.findByTestId('merchant-value');

  await waitFor(() => {
    const view = onLineItemsViewChange.mock.lastCall![0];
    expect(view.photoUrlByLineId).toEqual(
      new Map([
        ['l1', 'blob:coke-front'],
        ['l2', 'blob:coke-front'],
      ]),
    );
  });
  // ONE fetch for the two rows showing one trade item: a receipt printing the
  // same product twice holds one photograph, and a second download would be a
  // second object URL to revoke for the same bytes.
  expect(mockGetProductPhotoUrl).toHaveBeenCalledTimes(1);
  // ...and the request carries the record's photo version (P4), so a replaced
  // photograph is fetched afresh rather than served from the day-long cache
  // its unchanged path would otherwise hit.
  expect(mockGetProductPhotoUrl).toHaveBeenCalledWith(
    'b1',
    COKE,
    '2026-08-16T12:00:00.000Z',
  );
});

it('starts the product-record read WITHOUT waiting for the detail read (C.6)', async () => {
  // The rule this guards is the repository's own: an await is allowed only
  // where the next request needs the previous one's result, and this one needs
  // nothing from the detail. Held open on purpose, so "was it started" is
  // answerable before the detail could possibly have answered.
  let releaseDetail: (value: unknown) => void = () => {};
  mockGetDetail.mockReturnValue(
    new Promise((resolve) => {
      releaseDetail = resolve;
    }),
  );
  mockListForReceipt.mockResolvedValue([]);

  render(
    <ReceiptReviewContent budgetId="b1" receiptId="r1" onDone={vi.fn()} />,
  );

  await waitFor(() =>
    expect(mockListForReceipt).toHaveBeenCalledWith('b1', 'r1'),
  );
  releaseDetail({ receipt: cleanReceipt, lines: [] });
  await screen.findByTestId('merchant-value');
});

it('renders the receipt when the product-record read fails (C.6)', async () => {
  // A thumbnail is decoration on a row that reads perfectly well without one,
  // so a failed read degrades to no photographs. It must never take the page
  // down with it, and it must never be mistaken for "this receipt has no
  // products".
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 1 },
    lines: [
      { id: 'l1', line: 1, nm: 'Coca-Cola Classic', raw: 'COKE', tot: 749 },
    ],
  });
  mockListForReceipt.mockRejectedValue(new Error('offline'));

  const onLineItemsViewChange = vi.fn();
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
    />,
  );

  expect(await screen.findByTestId('merchant-value')).toBeTruthy();
  await waitFor(() => {
    const view = onLineItemsViewChange.mock.lastCall![0];
    expect(view.lines).toHaveLength(1);
    expect(view.photoUrlByLineId).toEqual(new Map());
  });
  expect(mockGetProductPhotoUrl).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------------------
// The trade-item records reach the rows (D.8, R18)
//
// The photographs above and these records come from the SAME read. The view
// that names where a value came from needs the record and never the picture, so
// the records must not wait behind an image download to arrive.
// ---------------------------------------------------------------------------

it('lifts the trade-item record per line, keyed by line id (D.8)', async () => {
  const lines = [
    { id: 'l1', line: 1, nm: 'Coca-Cola Classic', raw: 'COKE', tot: 749 },
    { id: 'l2', line: 2, nm: 'Bananas', raw: 'BANANAS', tot: 119 },
  ];
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 2 },
    lines,
  });
  const record = {
    id: 'rec-1',
    own: 'budget',
    gtin: COKE,
    gtinSrc: 'decoder_verified',
    nm: 'Coca-Cola Classic',
    nmSrc: 'camera_read',
  };
  // Line 2 has no record at all, and line 9 is not on this receipt: one reads
  // as "nothing scanned here", the other keys nothing and is dropped.
  mockListForReceipt.mockResolvedValue([
    { line: 1, rec: record },
    { line: 9, rec: { id: 'rec-9', gtin: '00040822346139', gtinSrc: 'typed' } },
  ]);

  const onLineItemsViewChange = vi.fn();
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
    />,
  );
  await screen.findByTestId('merchant-value');

  await waitFor(() => {
    const view = onLineItemsViewChange.mock.lastCall![0];
    expect(view.productByLineId).toEqual(new Map([['l1', record]]));
  });
});

it('does not make the records wait on a product photograph (D.8)', async () => {
  // The provenance view asks a question about the row already on screen. A
  // photograph download is decoration on a different question, and holding the
  // records behind it would be a serialized page load for nothing.
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 1 },
    lines: [
      { id: 'l1', line: 1, nm: 'Coca-Cola Classic', raw: 'COKE', tot: 749 },
    ],
  });
  mockListForReceipt.mockResolvedValue([
    {
      line: 1,
      rec: {
        id: 'rec-1',
        gtin: COKE,
        gtinSrc: 'typed',
        photoSrc: 'camera_read',
      },
    },
  ]);
  // Held open: the photograph never arrives in this test.
  mockGetProductPhotoUrl.mockReturnValue(new Promise(() => {}));

  const onLineItemsViewChange = vi.fn();
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
    />,
  );
  await screen.findByTestId('merchant-value');

  await waitFor(() => {
    const view = onLineItemsViewChange.mock.lastCall![0];
    expect(view.productByLineId.get('l1')?.gtinSrc).toBe('typed');
  });
  // The photographs are still pending, which is exactly the point.
  expect(onLineItemsViewChange.mock.lastCall![0].photoUrlByLineId).toEqual(
    new Map(),
  );
});

it('reports no records when the product-record read fails (D.8)', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 1 },
    lines: [
      { id: 'l1', line: 1, nm: 'Coca-Cola Classic', raw: 'COKE', tot: 749 },
    ],
  });
  mockListForReceipt.mockRejectedValue(new Error('offline'));

  const onLineItemsViewChange = vi.fn();
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
    />,
  );
  await screen.findByTestId('merchant-value');
  await waitFor(() => {
    const view = onLineItemsViewChange.mock.lastCall![0];
    expect(view.lines).toHaveLength(1);
    expect(view.productByLineId).toEqual(new Map());
  });
});

it('revokes every object URL when the receipt is left before they arrive (C.6)', async () => {
  // A long receipt's segments and its product photographs are both object URLs
  // this body created, and a user who leaves while they are still resolving
  // must not leave them behind: nothing else in the app can free them.
  const revoke = vi.fn();
  global.URL.revokeObjectURL = revoke;
  let releaseImage: (url: string | null) => void = () => {};
  mockGetImageUrl.mockReturnValue(
    new Promise<string | null>((resolve) => {
      releaseImage = resolve;
    }),
  );
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 1 },
    lines: [
      { id: 'l1', line: 1, nm: 'Coca-Cola Classic', raw: 'COKE', tot: 749 },
    ],
  });
  mockListForReceipt.mockResolvedValue([
    { line: 1, rec: { id: 'rec-1', gtin: COKE, photoSrc: 'camera_read' } },
  ]);
  mockGetProductPhotoUrl.mockResolvedValue('blob:coke-front');

  const { unmount } = render(
    <ReceiptReviewContent budgetId="b1" receiptId="r1" onDone={vi.fn()} />,
  );
  await screen.findByTestId('merchant-value');

  unmount();
  await act(async () => {
    releaseImage('blob:receipt-segment-1');
  });

  await waitFor(() => {
    expect(revoke).toHaveBeenCalledWith('blob:receipt-segment-1');
    expect(revoke).toHaveBeenCalledWith('blob:coke-front');
  });
});

// ---------------------------------------------------------------------------
// The in-place refresh after a scan writes a record (photo-first capture P10)
//
// A scan write moves what THIS body read: the row's name (the record's name now
// shows, `scn`), the name token (the resolver's answers moved with it), the
// records and the photograph (a replaced photo arrives under a new `photoVer`).
// `reloadProducts()` re-reads all of it and swaps it in without leaving the
// page, without dropping an open draft, and without pointing a row at a freed
// object URL.
// ---------------------------------------------------------------------------

/** One receipt line, before and after a scan wrote a record for it. */
const SCANNED_BEFORE = {
  id: 'l1',
  line: 1,
  raw: 'GV TISSUE',
  nm: 'GV TISSUE',
  tot: 226,
  ded: false,
};
const SCANNED_AFTER = {
  ...SCANNED_BEFORE,
  nm: 'Great Value Facial Tissue',
  scn: true,
};
const OTHER_LINE = {
  id: 'l2',
  line: 2,
  raw: 'BANANAS',
  nm: 'Bananas',
  tot: 119,
  ded: false,
};

/** Detail reads: the rows before the scan, then the rows after it. */
function detailBeforeThenAfter() {
  mockGetDetail
    .mockReset()
    .mockResolvedValueOnce({
      receipt: { ...cleanReceipt, lineCount: 2 },
      lines: [SCANNED_BEFORE, OTHER_LINE],
      nameToken: 'answers-before-the-scan', // pragma: allowlist secret
      scanHints: [{ lineNo: 1 }],
    })
    .mockResolvedValue({
      receipt: { ...cleanReceipt, lineCount: 2 },
      lines: [SCANNED_AFTER, OTHER_LINE],
      nameToken: 'answers-after-the-scan', // pragma: allowlist secret
      scanHints: [],
    });
}

/** Product reads: nothing before the scan, the record with its photo after. */
function recordsAfterOnly() {
  mockListForReceipt
    .mockReset()
    .mockResolvedValueOnce([])
    .mockResolvedValue([
      {
        line: 1,
        rec: {
          id: 'rec-1',
          gtin: COKE,
          nm: 'Great Value Facial Tissue',
          nmSrc: 'camera_read',
          photoSrc: 'camera_read',
          photoVer: '2026-08-16T13:00:00.000Z',
        },
      },
    ]);
}

it('reloadProducts re-reads the rows, the token, the ranking, the records and the photo, and swaps them in place (P10)', async () => {
  detailBeforeThenAfter();
  recordsAfterOnly();
  mockGetProductPhotoUrl.mockResolvedValue('blob:tissue-front-v2');
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onLineItemsViewChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
    />,
  );
  await screen.findByTestId('merchant-value');
  await waitFor(() =>
    expect(onLineItemsViewChange.mock.lastCall![0]).toEqual(
      expect.objectContaining({
        lines: [
          expect.objectContaining({ id: 'l1', nm: 'GV TISSUE' }),
          expect.objectContaining({ id: 'l2' }),
        ],
        scanHintLineNos: new Set([1]),
      }),
    ),
  );
  expect(mockGetProductPhotoUrl).not.toHaveBeenCalled();

  await act(async () => {
    await ref.current!.reloadProducts();
  });

  // Both reads ran again...
  expect(mockGetDetail).toHaveBeenCalledTimes(2);
  expect(mockListForReceipt).toHaveBeenCalledTimes(2);
  // ...the photo was asked for under the record's NEW version (a replaced
  // photograph must not be served from the day-long cache its unchanged path
  // would otherwise hit, P4)...
  expect(mockGetProductPhotoUrl).toHaveBeenCalledWith(
    'b1',
    COKE,
    '2026-08-16T13:00:00.000Z',
  );
  // ...and the view the card renders from now carries the record's name and
  // mark, the record itself, its photograph, and no "our guess" mark on the
  // line a person just confirmed - all without the page being left.
  await waitFor(() => {
    const view = onLineItemsViewChange.mock.lastCall![0];
    expect(view.lines[0]).toEqual(
      expect.objectContaining({
        id: 'l1',
        nm: 'Great Value Facial Tissue',
        scn: true,
      }),
    );
    expect(view.productByLineId.get('l1')).toEqual(
      expect.objectContaining({ gtin: COKE, nmSrc: 'camera_read' }),
    );
    expect(view.photoUrlByLineId).toEqual(
      new Map([['l1', 'blob:tissue-front-v2']]),
    );
    expect(view.scanHintLineNos).toEqual(new Set());
  });
});

it('reloadProducts hands the next save the NEW name token, so an untouched line echoes and a stale editor is not manufactured', async () => {
  detailBeforeThenAfter();
  recordsAfterOnly();
  const ref = React.createRef<ReceiptReviewContentHandle>();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
    />,
  );
  await screen.findByLabelText('Merchant');
  await act(async () => {
    await ref.current!.reloadProducts();
  });
  // An edit made after the scan saves against the token the rows now hold,
  // and sends the scanned line back as the screen shows it (an echo).
  act(() => ref.current!.patchLine('l2', { nm: 'Organic Bananas' }));
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockReplaceLines.mock.calls[0]![4]).toBe('answers-after-the-scan');
  const sent = mockReplaceLines.mock.calls[0]![2] as Array<{
    line: number;
    nm?: string;
  }>;
  expect(sent.find((l) => l.line === 1)?.nm).toBe('Great Value Facial Tissue');
  expect(sent.find((l) => l.line === 2)?.nm).toBe('Organic Bananas');
});

it('reloadProducts REBASES an open line draft: the edit survives, and the untouched line takes the scanned name (P10)', async () => {
  detailBeforeThenAfter();
  recordsAfterOnly();
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onLineItemsViewChange = vi.fn();
  const onDirtyChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
      onDirtyChange={onDirtyChange}
    />,
  );
  await screen.findByLabelText('Merchant');
  // A draft edit made BEFORE the scan: the other line's price and flag.
  act(() => ref.current!.patchLine('l2', { tot: 129, ded: true }));
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));

  await act(async () => {
    await ref.current!.reloadProducts();
  });

  await waitFor(() => {
    const view = onLineItemsViewChange.mock.lastCall![0];
    // The scanned line shows the record's name: it was never edited, so the
    // draft holds nothing for it and it reads exactly as saved.
    expect(view.lines[0]).toEqual(
      expect.objectContaining({ id: 'l1', nm: 'Great Value Facial Tissue' }),
    );
    // The edited line keeps the person's edits over the fresh row.
    expect(view.lines[1]).toEqual(
      expect.objectContaining({ id: 'l2', tot: 129, ded: true }),
    );
  });
  // Still dirty: the edit is still there to save.
  expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  // And the save sends the edit AND the scanned name (an echo, not a rename)
  // under the new token, which is the whole point of rebasing rather than
  // leaving a stale draft under a fresh token.
  await act(async () => {
    await ref.current!.save();
  });
  const sent = mockReplaceLines.mock.calls[0]![2] as Array<{
    line: number;
    nm?: string;
    tot?: number;
    ded?: boolean;
  }>;
  expect(sent.find((l) => l.line === 1)?.nm).toBe('Great Value Facial Tissue');
  expect(sent.find((l) => l.line === 2)).toEqual(
    expect.objectContaining({ tot: 129, ded: true }),
  );
  expect(mockReplaceLines.mock.calls[0]![4]).toBe('answers-after-the-scan');
});

it('a rebased draft keeps a CLEARED name cleared, and a name edited back to what it showed reads clean', async () => {
  detailBeforeThenAfter();
  recordsAfterOnly();
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onLineItemsViewChange = vi.fn();
  const onDirtyChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
      onDirtyChange={onDirtyChange}
    />,
  );
  await screen.findByLabelText('Merchant');
  // Clearing a name is an edit the memory has to hear (I9): it must survive
  // the rebase as a clear, not come back as the saved name.
  act(() => ref.current!.patchLine('l2', { nm: undefined }));
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
  await act(async () => {
    await ref.current!.reloadProducts();
  });
  await waitFor(() =>
    expect(onLineItemsViewChange.mock.lastCall![0].lines[1].nm).toBeUndefined(),
  );
  // Typing the saved name back in reads clean again: the rule is one rule.
  act(() => ref.current!.patchLine('l2', { nm: 'Bananas' }));
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
});

it('reloadProducts revokes the object URLs it replaces, and only after the new ones are in place', async () => {
  const revoke = vi.fn();
  global.URL.revokeObjectURL = revoke;
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 1 },
    lines: [SCANNED_BEFORE],
    nameToken: 't', // pragma: allowlist secret
  });
  mockListForReceipt.mockResolvedValue([
    {
      line: 1,
      rec: {
        id: 'rec-1',
        gtin: COKE,
        photoSrc: 'camera_read',
        photoVer: '2026-08-16T12:00:00.000Z',
      },
    },
  ]);
  mockGetProductPhotoUrl
    .mockResolvedValueOnce('blob:tissue-front-v1')
    .mockResolvedValueOnce('blob:tissue-front-v2');
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onLineItemsViewChange = vi.fn();
  const { unmount } = render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
    />,
  );
  await waitFor(() =>
    expect(onLineItemsViewChange.mock.lastCall![0].photoUrlByLineId).toEqual(
      new Map([['l1', 'blob:tissue-front-v1']]),
    ),
  );
  expect(revoke).not.toHaveBeenCalled();

  await act(async () => {
    await ref.current!.reloadProducts();
  });
  // The old picture is freed once the row points at the new one, never before.
  await waitFor(() =>
    expect(onLineItemsViewChange.mock.lastCall![0].photoUrlByLineId).toEqual(
      new Map([['l1', 'blob:tissue-front-v2']]),
    ),
  );
  expect(revoke).toHaveBeenCalledWith('blob:tissue-front-v1');
  expect(revoke).not.toHaveBeenCalledWith('blob:tissue-front-v2');
  // Leaving frees whichever picture is current THEN.
  unmount();
  expect(revoke).toHaveBeenCalledWith('blob:tissue-front-v2');
});

it('a reload that resolves after a later one applies nothing and frees what it fetched', async () => {
  // Two scans back to back are two reloads, and the network keeps no order:
  // the earlier read must not land its older rows over the newer ones.
  const revoke = vi.fn();
  global.URL.revokeObjectURL = revoke;
  let releaseFirst: (value: unknown) => void = () => {};
  mockGetDetail
    .mockReset()
    .mockResolvedValueOnce({
      receipt: { ...cleanReceipt, lineCount: 1 },
      lines: [SCANNED_BEFORE],
      nameToken: 't0', // pragma: allowlist secret
    })
    // The FIRST reload's detail: held open until the second has landed.
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirst = resolve;
        }),
    )
    // The SECOND reload's detail: answers at once.
    .mockResolvedValueOnce({
      receipt: { ...cleanReceipt, lineCount: 1 },
      lines: [{ ...SCANNED_AFTER, nm: 'Newest name' }],
      nameToken: 't2', // pragma: allowlist secret
    });
  mockListForReceipt.mockReset().mockResolvedValue([
    {
      line: 1,
      rec: {
        id: 'rec-1',
        gtin: COKE,
        photoSrc: 'camera_read',
        photoVer: 'v',
      },
    },
  ]);
  let photoCalls = 0;
  mockGetProductPhotoUrl.mockImplementation(async () => {
    photoCalls += 1;
    return `blob:photo-${photoCalls}`;
  });
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onLineItemsViewChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
    />,
  );
  await waitFor(() =>
    expect(onLineItemsViewChange.mock.lastCall![0].photoUrlByLineId).toEqual(
      new Map([['l1', 'blob:photo-1']]),
    ),
  );

  let first: Promise<void> = Promise.resolve();
  act(() => {
    first = ref.current!.reloadProducts();
  });
  await act(async () => {
    await ref.current!.reloadProducts();
  });
  await waitFor(() =>
    expect(onLineItemsViewChange.mock.lastCall![0].lines[0].nm).toBe(
      'Newest name',
    ),
  );
  const newestPhotos = onLineItemsViewChange.mock.lastCall![0].photoUrlByLineId;

  // Now the earlier read lands with OLDER rows: nothing moves, and the object
  // URL it fetched is freed rather than kept for a row that never showed it.
  await act(async () => {
    releaseFirst({
      receipt: { ...cleanReceipt, lineCount: 1 },
      lines: [{ ...SCANNED_AFTER, nm: 'Older name' }],
      nameToken: 't1', // pragma: allowlist secret
    });
    await first;
  });
  expect(onLineItemsViewChange.mock.lastCall![0].lines[0].nm).toBe(
    'Newest name',
  );
  expect(onLineItemsViewChange.mock.lastCall![0].photoUrlByLineId).toEqual(
    newestPhotos,
  );
});

it('a reload that resolves after the receipt was left frees its photographs and applies nothing', async () => {
  const revoke = vi.fn();
  global.URL.revokeObjectURL = revoke;
  mockGetDetail.mockResolvedValue({
    receipt: { ...cleanReceipt, lineCount: 1 },
    lines: [SCANNED_BEFORE],
  });
  mockListForReceipt.mockResolvedValue([
    { line: 1, rec: { id: 'rec-1', gtin: COKE, photoSrc: 'camera_read' } },
  ]);
  // The load's photograph answers at once; the RELOAD's is held open until
  // the receipt has been left, so the reload is superseded mid-fetch.
  let releasePhoto: (url: string) => void = () => {};
  mockGetProductPhotoUrl
    .mockResolvedValueOnce('blob:photo-mount')
    .mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          releasePhoto = resolve;
        }),
    );
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onLineItemsViewChange = vi.fn();
  const { unmount } = render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
    />,
  );
  await waitFor(() =>
    expect(onLineItemsViewChange.mock.lastCall![0].photoUrlByLineId).toEqual(
      new Map([['l1', 'blob:photo-mount']]),
    ),
  );
  let reload: Promise<void> = Promise.resolve();
  await act(async () => {
    reload = ref.current!.reloadProducts();
    // Let the reload get past its reads and into the photograph fetch.
    await waitFor(() =>
      expect(mockGetProductPhotoUrl).toHaveBeenCalledTimes(2),
    );
  });
  unmount();
  expect(revoke).toHaveBeenCalledWith('blob:photo-mount');
  await act(async () => {
    releasePhoto('blob:photo-late');
    await reload;
  });
  // The picture nobody will show is freed, not kept as the "current" set.
  expect(revoke).toHaveBeenCalledWith('blob:photo-late');
});

it('reloadProducts rejects when the detail read fails, and degrades to no records when only the product read does', async () => {
  detailBeforeThenAfter();
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onLineItemsViewChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLineItemsViewChange={onLineItemsViewChange}
    />,
  );
  await screen.findByTestId('merchant-value');
  // Records unreadable: the rows still refresh, with no records (as the load
  // itself degrades), and the caller is not told anything went wrong.
  mockListForReceipt.mockRejectedValueOnce(new Error('records down'));
  await act(async () => {
    await ref.current!.reloadProducts();
  });
  await waitFor(() =>
    expect(onLineItemsViewChange.mock.lastCall![0].lines[0].nm).toBe(
      'Great Value Facial Tissue',
    ),
  );
  expect(onLineItemsViewChange.mock.lastCall![0].productByLineId.size).toBe(0);
  // Rows unreadable: the caller hears it (it says so; the record was saved).
  mockGetDetail.mockRejectedValueOnce(new Error('detail down'));
  await expect(ref.current!.reloadProducts()).rejects.toThrow('detail down');
});
