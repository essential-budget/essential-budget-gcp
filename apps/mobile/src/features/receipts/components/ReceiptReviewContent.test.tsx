/**
 * ReceiptReviewContent: the host-agnostic receipt review/edit body hosted by the
 * full-page ReceiptDetailPage (the only host after slice 5d-3). Covers the load
 * + reset guard, every render branch (clean / needs-review / parse-failed /
 * image / deductible), the imperative save (incl. the before-load no-op, the
 * lines-then-fields version chaining for itemize drafts, the clarify name
 * draft riding first, and mark-reviewed on an untouched flagged receipt), the
 * retry-scan leave, and revert() dropping field edits and both drafts.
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
  mockClarifyProducts,
  mockMarkReviewed,
  mockWasClarifyPrompted,
  mockMarkClarifyPrompted,
  mockRetryParse,
  mockRequest,
  mockRequestOrThrow,
  mockPresentInfo,
  mockShowFullscreen,
  allocationRef,
  clarifyDraftRef,
} = vi.hoisted(() => ({
  mockGetDetail: vi.fn(),
  mockGetImageUrl: vi.fn(),
  mockUpdateFields: vi.fn(),
  mockReplaceLines: vi.fn(),
  mockClarifyProducts: vi.fn(),
  mockMarkReviewed: vi.fn(),
  mockRetryParse: vi.fn(),
  mockRequest: vi.fn(),
  mockRequestOrThrow: vi.fn(),
  mockPresentInfo: vi.fn(),
  mockShowFullscreen: vi.fn(),
  mockWasClarifyPrompted: vi.fn(),
  mockMarkClarifyPrompted: vi.fn(),
  allocationRef: {
    current: {
      vatInclusive: false,
      effectiveRate: 0.11,
      isEstimate: false,
      deductibleSubtotal: 0,
      deductibleTax: 0,
    } as Record<string, unknown>,
  },
  // The name draft the stubbed Clarify dialog reports via onNamesChange.
  clarifyDraftRef: { current: {} as Record<string, string> },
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
    clarifyProducts: mockClarifyProducts,
    markReviewed: mockMarkReviewed,
    retryParse: mockRetryParse,
  },
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    presentSuccess: vi.fn(),
    presentError: vi.fn(),
    presentInfo: mockPresentInfo,
  }),
}));
vi.mock('../utils/clarifyPromptRegistry', () => ({
  wasClarifyPrompted: mockWasClarifyPrompted,
  markClarifyPrompted: mockMarkClarifyPrompted,
}));
vi.mock('../utils/taxAllocation', () => ({
  computeTaxAllocation: () => allocationRef.current,
  formatRate: (r: number | null) =>
    r === null ? 'n/a' : `${Math.round(r * 100)}%`,
}));
// Stubbed to its contract: auto-present visibility, close, and the name draft
// reported up via onNamesChange (a controllable map). The `isUnclearLine`
// predicate the banner + auto-present use now lives in utils/receiptLines and
// runs REAL here.
vi.mock('./ClarifyProductsDialog', () => ({
  default: ({ isOpen, onNamesChange, onClose }: any) =>
    isOpen ? (
      <div data-testid="clarify-dialog">
        <button
          data-testid="clarify-type"
          onClick={() => onNamesChange(clarifyDraftRef.current)}
        >
          type
        </button>
        <button data-testid="clarify-close" onClick={onClose}>
          close
        </button>
      </div>
    ) : null,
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
  clarifyDraftRef.current = { u1: 'shower curtain rings' };
  mockClarifyProducts.mockReset().mockResolvedValue({
    receipt: { ...cleanReceipt, ver: 9 },
    results: [{ id: 'u1', prod: 'shower curtain rings' }],
  });
  mockMarkReviewed
    .mockReset()
    .mockResolvedValue({ ...cleanReceipt, ver: 3, review: false });
  mockPresentInfo.mockReset();
  // Default: this device has never prompted for this receipt.
  mockWasClarifyPrompted.mockReset().mockResolvedValue(false);
  mockMarkClarifyPrompted.mockReset().mockResolvedValue(undefined);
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

it('auto-presents the clarify dialog on the FIRST open with unclear products and records the prompt', async () => {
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
  // Recorded so this receipt never auto-interrupts again.
  expect(mockMarkClarifyPrompted).toHaveBeenCalledWith('r1');
  // The banner still shows the unclear count as read-only status.
  expect(screen.getByTestId('clarify-banner').textContent).toContain(
    '1 product needs a clearer name',
  );
  // Read-only carries no button: the Clarify entry lives in edit mode.
  expect(screen.queryByTestId('clarify-open')).toBeNull();
});

it('never auto-presents again once the receipt has been prompted', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: cleanReceipt,
    lines: [{ id: 'u1', nm: 'MISC ITEM', prod: 'other', disc: false }],
  });
  mockWasClarifyPrompted.mockResolvedValue(true);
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
  expect(mockMarkClarifyPrompted).not.toHaveBeenCalled();
});

it('the edit-mode banner button reopens the clarify dialog after closing it', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: cleanReceipt,
    lines: [{ id: 'u1', nm: 'MISC ITEM', prod: 'other', disc: false }],
  });
  render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByTestId('clarify-close'));
  expect(screen.queryByTestId('clarify-dialog')).toBeNull();
  fireEvent.click(screen.getByTestId('clarify-open'));
  expect(screen.getByTestId('clarify-dialog')).toBeTruthy();
});

it('offers Rename only in edit mode when every product is clear (no banner read-only)', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: cleanReceipt,
    lines: [{ id: 'c1', nm: 'Bananas', prod: 'bananas', disc: false }],
  });
  const { rerender } = render(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  await screen.findByTestId('merchant-value');
  // A clean scan is never interrupted by a forced modal, and read-only shows
  // no rename affordance at all (nothing is unclear, so no status either).
  expect(screen.queryByTestId('clarify-dialog')).toBeNull();
  expect(screen.queryByTestId('clarify-banner')).toBeNull();

  // Edit mode offers the standing rename entry point.
  rerender(
    <ReceiptReviewContent
      budgetId="b1"
      receiptId="r1"
      editing
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  expect(screen.getByTestId('clarify-banner').textContent).toContain(
    'Rename any product',
  );
  expect(screen.getByTestId('clarify-open').textContent).toContain('Rename');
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

it('clarify name edits are drafts: dirty + edit-mode request, persisted by save()', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: cleanReceipt,
    lines: [
      { id: 'u1', nm: 'MISC ITEM', prod: 'other', disc: false },
      { id: 'c1', nm: 'Bananas', prod: 'bananas', disc: false },
    ],
  });
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onDirtyChange = vi.fn();
  const onRequestEditing = vi.fn();
  const onProductsClarified = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
      onDirtyChange={onDirtyChange}
      onRequestEditing={onRequestEditing}
      onProductsClarified={onProductsClarified}
    />,
  );
  await screen.findByTestId('clarify-dialog');
  expect(mockGetDetail).toHaveBeenCalledTimes(1);

  // Typing reports a draft (no API call yet), turns dirty, and pulls the
  // read-only page into its edit session.
  fireEvent.click(screen.getByTestId('clarify-type'));
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
  expect(onRequestEditing).toHaveBeenCalled();
  expect(mockClarifyProducts).not.toHaveBeenCalled();

  // The toolbar save persists only the CHANGED names, with the version.
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockClarifyProducts).toHaveBeenCalledWith(
    'b1',
    'r1',
    [{ id: 'u1', nm: 'shower curtain rings' }],
    2,
    expect.anything(),
  );
  // Canonicals may have changed: the rows refetch and the host is told so it
  // can refresh the split preview.
  await waitFor(() => expect(mockGetDetail).toHaveBeenCalledTimes(2));
  expect(onProductsClarified).toHaveBeenCalled();
  // Nothing else was dirty, and the clarify save already cleared any review
  // flag server-side, so no other mutation fires.
  expect(mockReplaceLines).not.toHaveBeenCalled();
  expect(mockUpdateFields).not.toHaveBeenCalled();
  expect(mockMarkReviewed).not.toHaveBeenCalled();
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
});

it('a typed name identical to the current one is NOT dirty (nothing to submit)', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: cleanReceipt,
    lines: [{ id: 'u1', nm: 'MISC ITEM', prod: 'other', disc: false }],
  });
  clarifyDraftRef.current = { u1: 'MISC ITEM' };
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onDirtyChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
      onDirtyChange={onDirtyChange}
    />,
  );
  await screen.findByTestId('clarify-dialog');
  fireEvent.click(screen.getByTestId('clarify-type'));
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockClarifyProducts).not.toHaveBeenCalled();
});

it('warns (info toast) when the AI could not match every clarified product', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: cleanReceipt,
    lines: [{ id: 'u1', nm: 'MISC ITEM', prod: 'other', disc: false }],
  });
  mockClarifyProducts.mockResolvedValue({
    receipt: { ...cleanReceipt, ver: 9 },
    results: [{ id: 'u1', prod: null }],
  });
  const ref = React.createRef<ReceiptReviewContentHandle>();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
    />,
  );
  await screen.findByTestId('clarify-dialog');
  fireEvent.click(screen.getByTestId('clarify-type'));
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockPresentInfo).toHaveBeenCalledWith(
    expect.stringContaining('try different words'),
  );
});

it('revert() also drops a pending clarify name draft', async () => {
  mockGetDetail.mockResolvedValue({
    receipt: cleanReceipt,
    lines: [{ id: 'u1', nm: 'MISC ITEM', prod: 'other', disc: false }],
  });
  const ref = React.createRef<ReceiptReviewContentHandle>();
  const onDirtyChange = vi.fn();
  render(
    <ReceiptReviewContent
      ref={ref}
      budgetId="b1"
      receiptId="r1"
      onDone={vi.fn()}
      onLoadedChange={vi.fn()}
      onDirtyChange={onDirtyChange}
    />,
  );
  await screen.findByTestId('clarify-dialog');
  fireEvent.click(screen.getByTestId('clarify-type'));
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));

  act(() => ref.current!.revert());
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
  await act(async () => {
    await ref.current!.save();
  });
  expect(mockClarifyProducts).not.toHaveBeenCalled();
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
  expect(onNeedsReviewChange).toHaveBeenLastCalledWith(true);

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
