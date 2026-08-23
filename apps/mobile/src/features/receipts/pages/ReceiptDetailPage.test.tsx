/**
 * ReceiptDetailPage: the full-page host. Covers the single toolbar Save (gated
 * until the split is committable, commits field edits + the split, then STAYS on
 * the page), the save-failure toast branches, the Back discard guard (prompt on
 * unsaved changes; Cancel stays, Discard leaves; no prompt when clean), and the
 * slice-8 URL event-target forwarding, and the Scan a product action (barcode
 * identity B.3, R9), which must be reachable WITHOUT entering edit mode, and
 * the one write path behind every scan (photo-first capture D.1): the Keep /
 * Use package name prompt (P9), the capture riding the first write of a
 * fan-out only (D5), the in-place refresh after the write (P10), and the
 * pre-resolved targets of the armed tap and Scan again (P12, P14).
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
  mockScanBarcodes,
  mockRecordScan,
  mockReloadProducts,
  scanTargetRef,
  scanResultRef,
  resolvedRef,
  captureState,
  mockGoBack,
  mockSetConfig,
  mockSave,
  mockRevert,
  mockPatchLine,
  mockCommit,
  mockReset,
  mockRefresh,
  mockPresentSuccess,
  mockPresentError,
  mockPresentInfo,
  mockPresentAlert,
  mockDelete,
  locationState,
  parseFailedRef,
  needsReviewRef,
  assocStateRef,
  fieldsDirtyRef,
  lineItemsViewRef,
} = vi.hoisted(() => ({
  mockGoBack: vi.fn(),
  mockSetConfig: vi.fn(),
  mockSave: vi.fn(),
  mockRevert: vi.fn(),
  mockPatchLine: vi.fn(),
  mockCommit: vi.fn(),
  mockReset: vi.fn(),
  mockRefresh: vi.fn(),
  mockPresentSuccess: vi.fn(),
  mockPresentError: vi.fn(),
  mockPresentInfo: vi.fn(),
  mockPresentAlert: vi.fn(),
  mockDelete: vi.fn(),
  mockScanBarcodes: vi.fn(),
  mockRecordScan: vi.fn(),
  mockReloadProducts: vi.fn(),
  // What the association stub opens the card's scan session WITH (the row's
  // expected barcode, when it has one), what that session resolved TO, and the
  // barcode + line ids the stub reports as resolved.
  scanTargetRef: { current: {} as { expectedGtin?: string } },
  scanResultRef: { current: null as readonly string[] | null },
  resolvedRef: {
    current: { gtin: '00049000028911', ids: ['l1', 'l2'] as string[] },
  },
  captureState: { canScan: true },
  locationState: { search: '' },
  parseFailedRef: { current: false },
  needsReviewRef: { current: false },
  assocStateRef: {
    current: {
      itemized: false,
      unmappedCount: 0,
      canCommit: false,
      dirty: false,
      hasDrafts: false,
      posted: false,
      resolvedPostings: false,
      reason: null as string | null,
    },
  },
  fieldsDirtyRef: { current: false },
  // The line-items view the review-content stub reports up (null = loading).
  lineItemsViewRef: {
    // The page builds the REAL row model from these now (`receiptRows`), so a
    // fixture line carries what a row is built from: its name, its money, and
    // whether it is a discount. `upc` is what the auto-match reads.
    current: null as {
      lines: Array<{
        id: string;
        line: number;
        nm?: string;
        raw?: string;
        tot?: number;
        disc?: boolean;
        upc?: string;
        rem?: boolean;
      }>;
    } | null,
  },
}));

vi.mock('react-router', () => ({
  useParams: () => ({ budgetId: 'b1', receiptId: 'r1' }),
  useLocation: () => ({ search: locationState.search }),
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ goBack: mockGoBack }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    presentSuccess: mockPresentSuccess,
    presentError: mockPresentError,
    presentInfo: mockPresentInfo,
  }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useSetAppHeaderConfig: () => mockSetConfig,
}));
vi.mock('@/core/components/EBToolbar', () => ({
  EBToolbar: ({ leftContent, rightItems }: any) => (
    <div>
      {leftContent}
      {(rightItems ?? []).map((it: any) =>
        // A slot with a `render` (the in-flight spinner) is what it renders,
        // as the real toolbar does; every other slot is its button.
        it.render ? (
          <span key={it.id}>{it.render()}</span>
        ) : (
          <button
            key={it.id}
            data-testid={it.testId}
            disabled={it.disabled}
            onClick={it.onClick}
          >
            {it.label}
          </button>
        ),
      )}
    </div>
  ),
}));
vi.mock('@/core/components/IconButton', () => ({
  IconButton: ({ ariaLabel, onClick }: any) => (
    <button aria-label={ariaLabel} onClick={onClick} />
  ),
}));
vi.mock('@ionic/react', () => ({
  IonPage: ({ children }: any) => <div>{children}</div>,
  IonHeader: ({ children }: any) => <div>{children}</div>,
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonSpinner: () => <span data-testid="ion-spinner" />,
  useIonAlert: () => [mockPresentAlert],
}));
// The scan-target picker is its own component with its own tests; here it
// stands in for itself, exposing the three answers the page has to handle.
vi.mock('../components/ReceiptScanTargetDialog', () => ({
  default: ({
    isOpen,
    gtin,
    productName,
    remaining,
    entries,
    onSelect,
    onSkip,
    onClose,
  }: any) =>
    isOpen ? (
      <div
        data-testid="scan-target-dialog"
        data-gtin={gtin}
        data-name={productName ?? ''}
        data-remaining={String(remaining)}
        data-entries={entries.map((e: any) => e.key).join(',')}
      >
        <button
          data-testid="scan-target-pick"
          onClick={() => onSelect(entries[0])}
        />
        <button data-testid="scan-target-skip" onClick={onSkip} />
        <button data-testid="scan-target-close" onClick={onClose} />
      </div>
    ) : null,
}));
vi.mock('ionicons/icons', () => ({
  saveOutline: 'save',
  chevronBackOutline: 'chevron-back',
  arrowUndoOutline: 'undo',
  barcodeOutline: 'barcode',
}));
vi.mock('../hooks/useReceiptCapture', () => ({
  useReceiptCapture: () => ({
    scanBarcodes: mockScanBarcodes,
    canScan: captureState.canScan,
  }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    requestOrThrow: (fn: any) => fn({ correlationId: 'c' }),
    request: async (fn: any, opts: any) => {
      try {
        const data = await fn({ correlationId: 'c' });
        if (opts?.successMessage) mockPresentSuccess(opts.successMessage);
        opts?.onSuccess?.(data);
        return { ok: true, data, error: null };
      } catch (e) {
        mockPresentError(String(e));
        return { ok: false, data: null, error: e };
      } finally {
        opts?.onSettled?.();
      }
    },
  }),
}));
vi.mock('../services/productRecord.service', () => ({
  productRecordService: {
    recordScannedProduct: mockRecordScan,
  },
}));
vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: { delete: mockDelete },
}));
vi.mock('../components/ReceiptDeleteDialog', () => ({
  default: ({ isOpen, posted, onConfirm, onClose }: any) =>
    isOpen ? (
      <div data-testid="delete-dialog" data-posted={String(posted)}>
        <button
          data-testid="confirm-delete-txns"
          onClick={() => void onConfirm(false)}
        >
          delete + transactions
        </button>
        <button
          data-testid="confirm-keep-txns"
          onClick={() => void onConfirm(true)}
        >
          keep
        </button>
        <button data-testid="delete-dialog-cancel" onClick={onClose}>
          cancel
        </button>
      </div>
    ) : null,
}));
vi.mock('../components/ReceiptAssociation', () => ({
  default: React.forwardRef(
    (
      {
        budgetId,
        receiptId,
        targetEvent,
        onStateChange,
        editing,
        lineItems,
        onEditLine,
        scan,
      }: any,
      ref: React.Ref<unknown>,
    ) => {
      React.useImperativeHandle(ref, () => ({
        commit: mockCommit,
        reset: mockReset,
        refresh: mockRefresh,
      }));
      React.useEffect(() => {
        onStateChange?.(assocStateRef.current);
      }, [onStateChange]);
      return (
        <>
          <div
            data-testid="receipt-association-stub"
            data-editing={String(!!editing)}
            data-line-count={
              lineItems ? String(lineItems.lines.length) : 'none'
            }
          >
            {budgetId}:{receiptId}
            {targetEvent
              ? `:${targetEvent.schId}:${targetEvent.pos}`
              : ':no-target'}
          </div>
          <button
            data-testid="assoc-edit-line"
            onClick={() => onEditLine?.('l1', { ded: true })}
          >
            edit line
          </button>
          {/* The card's scan wiring, exposed so the page's half of it can be
              driven: opening the session, and writing what it resolved. */}
          <div data-testid="assoc-scan" data-present={String(!!scan)} />
          <button
            data-testid="assoc-scan-open"
            onClick={() =>
              void scan?.onScan(scanTargetRef.current).then((gtins: any) => {
                scanResultRef.current = gtins;
              })
            }
          >
            scan
          </button>
          <button
            data-testid="assoc-scan-resolved"
            onClick={() =>
              scan?.onResolved(
                resolvedRef.current.gtin,
                resolvedRef.current.ids,
              )
            }
          >
            resolved
          </button>
        </>
      );
    },
  ),
}));
vi.mock('../components/ReceiptReviewContent', () => ({
  default: React.forwardRef(
    (
      {
        onLoadedChange,
        onDirtyChange,
        onParseFailedChange,
        onNeedsReviewChange,
        onRequestEditing,
        onLineItemsViewChange,
        onDone,
        editing,
      }: any,
      ref: React.Ref<unknown>,
    ) => {
      React.useImperativeHandle(ref, () => ({
        save: mockSave,
        revert: mockRevert,
        patchLine: mockPatchLine,
        reloadProducts: mockReloadProducts,
      }));
      React.useEffect(() => {
        onLoadedChange?.(true);
        onDirtyChange?.(fieldsDirtyRef.current);
        onParseFailedChange?.(parseFailedRef.current);
        onNeedsReviewChange?.(needsReviewRef.current);
        onLineItemsViewChange?.(lineItemsViewRef.current);
      }, [
        onLoadedChange,
        onDirtyChange,
        onParseFailedChange,
        onNeedsReviewChange,
        onLineItemsViewChange,
      ]);
      return (
        <div data-testid="review-content" data-editing={String(!!editing)}>
          <button data-testid="review-content-done" onClick={onDone}>
            done
          </button>
          <button
            data-testid="review-request-editing"
            onClick={onRequestEditing}
          >
            request editing
          </button>
        </div>
      );
    },
  ),
}));

import ReceiptDetailPage from './ReceiptDetailPage';
const { mockAskDiscard } = vi.hoisted(() => ({
  mockAskDiscard: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/core/contexts/DiscardDialogContext', () => ({
  useConfirmDiscard: () => mockAskDiscard,
}));

/** Set the children's reported state for the next render. */
function setState(opts: {
  fieldsDirty?: boolean;
  needsReview?: boolean;
  assoc?: Partial<typeof assocStateRef.current>;
}) {
  fieldsDirtyRef.current = opts.fieldsDirty ?? false;
  needsReviewRef.current = opts.needsReview ?? false;
  assocStateRef.current = {
    itemized: false,
    unmappedCount: 0,
    canCommit: false,
    dirty: false,
    hasDrafts: false,
    posted: false,
    resolvedPostings: false,
    reason: null,
    ...opts.assoc,
  };
}

beforeEach(() => {
  mockGoBack.mockReset();
  mockSetConfig.mockReset();
  mockSave.mockReset().mockResolvedValue(undefined);
  mockRevert.mockReset();
  mockPatchLine.mockReset();
  mockCommit.mockReset().mockResolvedValue(false);
  mockReset.mockReset();
  mockRefresh.mockReset();
  parseFailedRef.current = false;
  mockPresentSuccess.mockReset();
  mockPresentError.mockReset();
  mockPresentInfo.mockReset();
  mockDelete.mockReset().mockResolvedValue(undefined);
  mockScanBarcodes.mockReset().mockResolvedValue([]);
  mockRecordScan.mockReset().mockResolvedValue({ id: 'rec-1' });
  mockReloadProducts.mockReset().mockResolvedValue(undefined);
  scanTargetRef.current = {};
  scanResultRef.current = null;
  resolvedRef.current = { gtin: '00049000028911', ids: ['l1', 'l2'] };
  captureState.canScan = true;
  // Default: the discard prompt resolves to "Discard", and the package-name
  // prompt (P9) to "Keep", the answer that changes nothing the person did.
  mockAskDiscard.mockClear().mockResolvedValue(true);
  mockPresentAlert.mockReset().mockImplementation((opts: any) => {
    opts.buttons
      .find((b: any) => b.text === 'Discard' || b.text === 'Keep')
      ?.handler?.();
  });
  locationState.search = '';
  lineItemsViewRef.current = null;
  setState({});
});

it("hands the review body's reported line items to the association column (D7 lift)", async () => {
  // Loading: nothing reported yet -> the association gets no lineItems.
  const { unmount } = render(<ReceiptDetailPage />);
  const stub = await screen.findByTestId('receipt-association-stub');
  expect(stub.getAttribute('data-line-count')).toBe('none');
  unmount();
  // The review body reports its (effective) lines; the page pipes the SAME
  // view object through to the association's unified line-items card.
  lineItemsViewRef.current = {
    lines: [
      { id: 'l1', line: 3 },
      { id: 'l2', line: 7 },
    ],
  };
  render(<ReceiptDetailPage />);
  const fed = await screen.findByTestId('receipt-association-stub');
  await waitFor(() => expect(fed.getAttribute('data-line-count')).toBe('2'));
});

it('sets the header and gates Save until the split is committable', async () => {
  // Itemized receipt with an unmapped product -> Save stays disabled.
  setState({ assoc: { itemized: true, unmappedCount: 1, reason: 'Map...' } });
  render(<ReceiptDetailPage />);
  expect(mockSetConfig).toHaveBeenCalledWith(
    expect.objectContaining({ featureName: 'Receipts' }),
  );
  const save = await screen.findByTestId('receipt-detail-save');
  await waitFor(() => expect(save.hasAttribute('disabled')).toBe(true));
});

it('Save commits field edits + the split, announces it, and stays on the page', async () => {
  setState({
    fieldsDirty: true,
    assoc: { itemized: true, unmappedCount: 0, canCommit: true, dirty: true },
  });
  mockCommit.mockResolvedValue(true);
  render(<ReceiptDetailPage />);
  const save = await screen.findByTestId('receipt-detail-save');
  await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
  await act(async () => {
    fireEvent.click(save);
  });
  expect(mockSave).toHaveBeenCalled(); // fields were dirty
  expect(mockCommit).toHaveBeenCalled(); // split posted
  expect(mockPresentSuccess).toHaveBeenCalledWith(
    'Receipt added to your budget.',
  );
  expect(mockGoBack).not.toHaveBeenCalled(); // stays on the page
});

it('refreshes the split after a line-item save so mapped badges stay mapped', async () => {
  // A line edit (e.g. toggling Ded) regenerates the receipt's line rows
  // server-side (new ids), staling the proposal's line-id -> Item join. When
  // the split is already settled, commit() does NOT reload, so the page must
  // refresh it explicitly - otherwise every mapped "-> Item" badge disappears
  // (rows reading as unmapped) until a manual refresh.
  setState({
    fieldsDirty: true,
    assoc: {
      itemized: true,
      unmappedCount: 0,
      canCommit: false,
      posted: true,
    },
  });
  mockCommit.mockResolvedValue(false); // settled: commit does not refetch
  render(<ReceiptDetailPage />);
  const save = await screen.findByTestId('receipt-detail-save');
  await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
  await act(async () => {
    fireEvent.click(save);
  });
  expect(mockSave).toHaveBeenCalled(); // the line edit persisted
  expect(mockRefresh).toHaveBeenCalled(); // proposal re-synced to the new ids
});

it('Save that RE-posts an already-posted receipt announces an update, not an add', async () => {
  // The receipt is already in the budget (posted); the user moved some
  // products to a different Item and saved. Claiming it was just "added"
  // misreads the action - it is an update.
  setState({
    assoc: {
      itemized: true,
      unmappedCount: 0,
      canCommit: true,
      dirty: true,
      posted: true,
    },
  });
  mockCommit.mockResolvedValue(true);
  render(<ReceiptDetailPage />);
  const save = await screen.findByTestId('receipt-detail-save');
  await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
  await act(async () => {
    fireEvent.click(save);
  });
  expect(mockCommit).toHaveBeenCalled();
  expect(mockPresentSuccess).toHaveBeenCalledWith('Budget updated.');
});

it('Save of field-only edits (nothing to post) just saves and announces it', async () => {
  setState({ fieldsDirty: true }); // un-itemized: no split
  render(<ReceiptDetailPage />);
  const save = await screen.findByTestId('receipt-detail-save');
  await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
  await act(async () => {
    fireEvent.click(save);
  });
  expect(mockSave).toHaveBeenCalled();
  expect(mockCommit).toHaveBeenCalled(); // invoked, but no-ops (returns false)
  expect(mockPresentSuccess).toHaveBeenCalledWith('Receipt saved.');
});

it('Save with no field edits posts only the split', async () => {
  setState({
    fieldsDirty: false,
    assoc: { itemized: true, unmappedCount: 0, canCommit: true, dirty: true },
  });
  mockCommit.mockResolvedValue(true);
  render(<ReceiptDetailPage />);
  const save = await screen.findByTestId('receipt-detail-save');
  await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
  await act(async () => {
    fireEvent.click(save);
  });
  // save() is invoked unconditionally (it no-ops internally when clean, and
  // owns the mark-reviewed step), then the split posts.
  expect(mockSave).toHaveBeenCalled();
  expect(mockCommit).toHaveBeenCalled();
  expect(mockPresentSuccess).toHaveBeenCalledWith(
    'Receipt added to your budget.',
  );
});

it('a needs-review receipt keeps Save enabled with nothing else to persist', async () => {
  // Saving it as-is IS the review: save() marks it reviewed and the yellow
  // review chip clears. Without this, an untouched flagged receipt had no way
  // to leave the review queue.
  setState({ needsReview: true });
  render(<ReceiptDetailPage />);
  const save = await screen.findByTestId('receipt-detail-save');
  await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
  await act(async () => {
    fireEvent.click(save);
  });
  expect(mockSave).toHaveBeenCalled();
  expect(mockPresentSuccess).toHaveBeenCalledWith('Receipt saved.');
});

it('Back does NOT prompt on an untouched needs-review receipt (nothing to lose)', async () => {
  setState({ needsReview: true });
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-save');
  await act(async () => {
    fireEvent.click(screen.getByLabelText('Back to receipts'));
  });
  expect(mockAskDiscard).not.toHaveBeenCalled();
  expect(mockPresentAlert).not.toHaveBeenCalled();
  expect(mockGoBack).toHaveBeenCalled();
});

it("forwards the card's line edit to the review body's patchLine (DF3)", async () => {
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-save');
  // The unified card (rendered by the association) edits a line through the
  // page's onEditLine, which threads straight to the review body's patchLine.
  fireEvent.click(screen.getByTestId('assoc-edit-line'));
  expect(mockPatchLine).toHaveBeenCalledWith('l1', { ded: true });
});

it('the review body can pull the page into edit mode (clarify draft typing)', async () => {
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-save');
  expect(
    screen.getByTestId('review-content').getAttribute('data-editing'),
  ).toBe('false');
  fireEvent.click(screen.getByTestId('review-request-editing'));
  await waitFor(() =>
    expect(
      screen.getByTestId('review-content').getAttribute('data-editing'),
    ).toBe('true'),
  );
});

it('surfaces an Error save failure as a toast with its message', async () => {
  setState({ fieldsDirty: true });
  mockSave.mockRejectedValue(new Error('Server said no'));
  render(<ReceiptDetailPage />);
  const save = await screen.findByTestId('receipt-detail-save');
  await act(async () => {
    fireEvent.click(save);
  });
  await waitFor(() =>
    expect(mockPresentError).toHaveBeenCalledWith('Server said no'),
  );
});

it('surfaces a non-Error save failure with a generic message', async () => {
  setState({ fieldsDirty: true });
  mockSave.mockRejectedValue('unexpected');
  render(<ReceiptDetailPage />);
  const save = await screen.findByTestId('receipt-detail-save');
  await act(async () => {
    fireEvent.click(save);
  });
  await waitFor(() =>
    expect(mockPresentError).toHaveBeenCalledWith('Could not save the receipt'),
  );
});

it('Back navigates directly when there are no unsaved changes', async () => {
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-save');
  fireEvent.click(screen.getByLabelText('Back to receipts'));
  await waitFor(() => expect(mockGoBack).toHaveBeenCalled());
  expect(mockAskDiscard).not.toHaveBeenCalled();
  expect(mockPresentAlert).not.toHaveBeenCalled();
});

it('Back prompts to discard unsaved changes and leaves on confirm', async () => {
  setState({ fieldsDirty: true });
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-save');
  await act(async () => {
    fireEvent.click(screen.getByLabelText('Back to receipts'));
  });
  expect(mockAskDiscard).toHaveBeenCalled();
  expect(mockGoBack).toHaveBeenCalled();
});

it('Back does NOT prompt for an untouched auto-mapped receipt (canCommit, dirty=false)', async () => {
  // A receipt whose products auto-map on open is postable (canCommit=true) with
  // zero user interaction. Opening it and pressing Back must leave silently -
  // prompting "Discard Changes?" here claimed changes the user never made.
  setState({ assoc: { itemized: true, unmappedCount: 0, canCommit: true } });
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-save');
  await act(async () => {
    fireEvent.click(screen.getByLabelText('Back to receipts'));
  });
  expect(mockAskDiscard).not.toHaveBeenCalled();
  expect(mockPresentAlert).not.toHaveBeenCalled();
  expect(mockGoBack).toHaveBeenCalled();
});

it('Back does NOT prompt when mappings auto-saved but the split is not postable (dirty, canCommit=false)', async () => {
  // Mapping rules persist the moment they are picked, so with the split not yet
  // postable (rows still unmapped -> Save disabled) leaving loses nothing. This
  // state used to warn about "unsaved changes" that were already saved.
  setState({ assoc: { itemized: true, dirty: true, unmappedCount: 1 } });
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-save');
  await act(async () => {
    fireEvent.click(screen.getByLabelText('Back to receipts'));
  });
  expect(mockAskDiscard).not.toHaveBeenCalled();
  expect(mockPresentAlert).not.toHaveBeenCalled();
  expect(mockGoBack).toHaveBeenCalled();
});

it('Save lights up for draft mapping picks even while the split is not postable', async () => {
  // Partial mapping progress (drafts pending, rows still unmapped): Save must
  // be able to persist the drafts rather than trap them behind the post gate.
  setState({
    assoc: { itemized: true, unmappedCount: 1, dirty: true, hasDrafts: true },
  });
  render(<ReceiptDetailPage />);
  const save = await screen.findByTestId('receipt-detail-save');
  await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
});

it('Back prompts when draft mapping picks are pending (they are lose-able)', async () => {
  setState({
    assoc: { itemized: true, unmappedCount: 1, dirty: true, hasDrafts: true },
  });
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-save');
  await act(async () => {
    fireEvent.click(screen.getByLabelText('Back to receipts'));
  });
  expect(mockAskDiscard).toHaveBeenCalled();
  expect(mockGoBack).toHaveBeenCalled();
});

it('Back prompts when the user changed the split and it is postable but unposted', async () => {
  setState({
    assoc: { itemized: true, unmappedCount: 0, canCommit: true, dirty: true },
  });
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-save');
  await act(async () => {
    fireEvent.click(screen.getByLabelText('Back to receipts'));
  });
  expect(mockAskDiscard).toHaveBeenCalled();
  expect(mockGoBack).toHaveBeenCalled();
});

it('Back stays put when the user cancels the discard prompt', async () => {
  setState({
    assoc: { itemized: true, unmappedCount: 0, canCommit: true, dirty: true },
  });
  // The person keeps editing.
  mockAskDiscard.mockResolvedValueOnce(false);
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-save');
  await act(async () => {
    fireEvent.click(screen.getByLabelText('Back to receipts'));
  });
  expect(mockAskDiscard).toHaveBeenCalled();
  expect(mockGoBack).not.toHaveBeenCalled();
});

it('starts read-only; the toolbar pencil enables edit mode for both children', async () => {
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-edit');
  expect(
    screen.getByTestId('review-content').getAttribute('data-editing'),
  ).toBe('false');
  expect(
    screen.getByTestId('receipt-association-stub').getAttribute('data-editing'),
  ).toBe('false');

  // Delete is usable from the read-only view.
  expect(
    screen.getByTestId('receipt-detail-delete').hasAttribute('disabled'),
  ).toBe(false);

  fireEvent.click(screen.getByTestId('receipt-detail-edit'));
  expect(
    screen.getByTestId('review-content').getAttribute('data-editing'),
  ).toBe('true');
  expect(
    screen.getByTestId('receipt-association-stub').getAttribute('data-editing'),
  ).toBe('true');
  // The pencil slot became the cancel X; Delete stays visible but disables
  // while an edit session is in progress.
  expect(screen.queryByTestId('receipt-detail-edit')).toBeNull();
  expect(screen.getByTestId('receipt-detail-cancel-edit')).toBeTruthy();
  expect(
    screen.getByTestId('receipt-detail-delete').hasAttribute('disabled'),
  ).toBe(true);
});

it('the header subtitle reads "Review Receipt", then "Edit Receipt" in edit mode', async () => {
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-edit');
  // Read-only: the header context chip frames the page as a review.
  expect(mockSetConfig).toHaveBeenCalledWith(
    expect.objectContaining({
      featureName: 'Receipts',
      contextName: 'Review Receipt',
    }),
  );

  // The pencil flips the page into edit mode; the subtitle follows suit.
  fireEvent.click(screen.getByTestId('receipt-detail-edit'));
  expect(mockSetConfig).toHaveBeenCalledWith(
    expect.objectContaining({
      featureName: 'Receipts',
      contextName: 'Edit Receipt',
    }),
  );
});

it('the toolbar X cancels edit mode, reverting the fields and resetting the split', async () => {
  render(<ReceiptDetailPage />);
  fireEvent.click(await screen.findByTestId('receipt-detail-edit'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('receipt-detail-cancel-edit'));
  });
  // Nothing to lose -> no discard prompt, straight out of edit mode.
  expect(mockAskDiscard).not.toHaveBeenCalled();
  expect(mockPresentAlert).not.toHaveBeenCalled();
  expect(mockRevert).toHaveBeenCalled();
  expect(mockReset).toHaveBeenCalled();
  expect(
    screen.getByTestId('review-content').getAttribute('data-editing'),
  ).toBe('false');
  expect(screen.getByTestId('receipt-detail-edit')).toBeTruthy();
});

it('cancel edit with unsaved mapping work prompts; Cancel keeps the session', async () => {
  // Moved products = draft mapping picks the undo arrow would throw away.
  setState({ assoc: { itemized: true, hasDrafts: true } });
  // The user chooses to keep editing.
  mockAskDiscard.mockResolvedValueOnce(false);
  render(<ReceiptDetailPage />);
  fireEvent.click(await screen.findByTestId('receipt-detail-edit'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('receipt-detail-cancel-edit'));
  });
  expect(mockAskDiscard).toHaveBeenCalled();
  // Nothing was thrown away and the edit session survives.
  expect(mockRevert).not.toHaveBeenCalled();
  expect(mockReset).not.toHaveBeenCalled();
  expect(
    screen.getByTestId('review-content').getAttribute('data-editing'),
  ).toBe('true');
});

it('cancel edit with unsaved mapping work prompts; Discard reverts and exits', async () => {
  setState({ assoc: { itemized: true, hasDrafts: true } });
  // beforeEach default: the prompt resolves to "Discard".
  render(<ReceiptDetailPage />);
  fireEvent.click(await screen.findByTestId('receipt-detail-edit'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('receipt-detail-cancel-edit'));
  });
  expect(mockAskDiscard).toHaveBeenCalled();
  expect(mockRevert).toHaveBeenCalled();
  expect(mockReset).toHaveBeenCalled();
  expect(
    screen.getByTestId('review-content').getAttribute('data-editing'),
  ).toBe('false');
});

it('a successful Save drops back to read-only', async () => {
  setState({
    fieldsDirty: true,
    assoc: { itemized: true, unmappedCount: 0, canCommit: true, dirty: true },
  });
  mockCommit.mockResolvedValue(true);
  render(<ReceiptDetailPage />);
  fireEvent.click(await screen.findByTestId('receipt-detail-edit'));
  const save = screen.getByTestId('receipt-detail-save');
  await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
  await act(async () => {
    fireEvent.click(save);
  });
  expect(
    screen.getByTestId('review-content').getAttribute('data-editing'),
  ).toBe('false');
});

it('a failed Save stays in edit mode so the changes remain on screen', async () => {
  setState({ fieldsDirty: true });
  mockSave.mockRejectedValue(new Error('no'));
  render(<ReceiptDetailPage />);
  fireEvent.click(await screen.findByTestId('receipt-detail-edit'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('receipt-detail-save'));
  });
  expect(
    screen.getByTestId('review-content').getAttribute('data-editing'),
  ).toBe('true');
});

it('a parse-failed receipt auto-enters edit mode', async () => {
  parseFailedRef.current = true;
  render(<ReceiptDetailPage />);
  // The pencil slot is already the cancel X: edit mode is on.
  await screen.findByTestId('receipt-detail-cancel-edit');
  expect(
    screen.getByTestId('review-content').getAttribute('data-editing'),
  ).toBe('true');
});

it('forwards a parsed event target from the URL to the association (slice 8)', () => {
  locationState.search = '?evSch=s-1&evPos=2';
  render(<ReceiptDetailPage />);
  expect(screen.getByTestId('receipt-association-stub').textContent).toBe(
    'b1:r1:s-1:2',
  );
});

it('passes no target when the URL has no event params', () => {
  locationState.search = '';
  render(<ReceiptDetailPage />);
  expect(screen.getByTestId('receipt-association-stub').textContent).toBe(
    'b1:r1:no-target',
  );
});

it('ignores a malformed event position in the URL', () => {
  locationState.search = '?evSch=s-1&evPos=not-a-number';
  render(<ReceiptDetailPage />);
  expect(screen.getByTestId('receipt-association-stub').textContent).toBe(
    'b1:r1:no-target',
  );
});

it('trash button (read-only view) opens the delete dialog, passing the posted state', async () => {
  setState({ assoc: { itemized: true, posted: true } });
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-delete'));
  });
  expect(screen.getByTestId('delete-dialog').getAttribute('data-posted')).toBe(
    'true',
  );
});

it('deletes the receipt and its transactions, then navigates back', async () => {
  setState({ assoc: { itemized: true, posted: true } });
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-delete'));
  });
  await act(async () => {
    fireEvent.click(screen.getByTestId('confirm-delete-txns'));
  });
  expect(mockDelete).toHaveBeenCalledWith(
    'b1',
    'r1',
    expect.objectContaining({ keepTransactions: false }),
  );
  await waitFor(() => expect(mockGoBack).toHaveBeenCalled());
});

it('deletes the receipt but keeps its transactions', async () => {
  setState({ assoc: { itemized: true, posted: true } });
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-delete'));
  });
  await act(async () => {
    fireEvent.click(screen.getByTestId('confirm-keep-txns'));
  });
  expect(mockDelete).toHaveBeenCalledWith(
    'b1',
    'r1',
    expect.objectContaining({ keepTransactions: true }),
  );
  await waitFor(() => expect(mockGoBack).toHaveBeenCalled());
});

// ---------------------------------------------------------------------------
// Scan items (barcode identity B.3, R9)
// ---------------------------------------------------------------------------

const BARCODE_A = {
  gtin: '00012345000065',
  format: 'ean_13' as const,
  rawValue: '0012345000065',
};
const BARCODE_B = {
  gtin: '00087654000037',
  format: 'upc_a' as const,
  rawValue: '087654000037',
};

it('offers Scan items ENABLED on the read-only page, with no edit session (R9)', async () => {
  render(<ReceiptDetailPage />);
  const scan = (await screen.findByTestId(
    'receipt-detail-scan-items',
  )) as HTMLButtonElement;
  // The page is read-only: the pencil is still on offer, the children are not
  // editing, and Scan items is usable anyway. Requiring an edit session to
  // hold a box up to the camera is the friction R9 removes.
  expect(screen.getByTestId('receipt-detail-edit')).toBeTruthy();
  expect(
    screen.getByTestId('review-content').getAttribute('data-editing'),
  ).toBe('false');
  expect(scan.disabled).toBe(false);
});

it('keeps Scan items usable inside an edit session too', async () => {
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-edit'));
  });
  expect(
    screen.getByTestId('review-content').getAttribute('data-editing'),
  ).toBe('true');
  expect(
    (screen.getByTestId('receipt-detail-scan-items') as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});

// ---------------------------------------------------------------------------
// The toolbar scan ATTACHES (it used to throw every barcode away)
//
// The old behaviour was a read-only check that toasted "use Scan an item on a
// line to record it": it named an action with no per-line control to find, and
// it asked the shopper to pick the line BEFORE scanning. A shopper is holding
// a package. The scan comes first; the line comes after.
// ---------------------------------------------------------------------------

it('attaches with no question when the receipt printed the code it scanned', async () => {
  withPrintedCodes();
  mockScanBarcodes.mockResolvedValue([
    { gtin: '00049000028911', format: 'upc_a', rawValue: '049000028911' },
  ]);
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-scan-items'));
  });

  // ONE session, and the barcode lands on the line whose printed code it
  // matches (line 3), not on the other one.
  expect(mockScanBarcodes).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(1));
  expect(mockRecordScan.mock.calls[0][2]).toBe(3);
  // Nothing to ask about, so nothing is asked.
  expect(screen.queryByTestId('scan-target-dialog')).toBeNull();
});

it('asks WHICH row when no printed code matched, and attaches what is picked', async () => {
  withLines();
  mockScanBarcodes.mockResolvedValue([BARCODE_A]);
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-scan-items'));
  });

  // Nothing was written on the strength of a guess...
  expect(mockRecordScan).not.toHaveBeenCalled();
  const dialog = screen.getByTestId('scan-target-dialog');
  expect(dialog.getAttribute('data-gtin')).toBe(BARCODE_A.gtin);
  // ...and the rows offered are the receipt's own product rows.
  expect(dialog.getAttribute('data-entries')).toBe('l1');

  await act(async () => {
    fireEvent.click(screen.getByTestId('scan-target-pick'));
  });

  // The pick fans out to every line that row stands for (l1 + l2 are one
  // collapsed row), and the dialog closes with the queue empty.
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  expect(mockRecordScan.mock.calls.map((c) => c[2])).toEqual([3, 7]);
  expect(screen.queryByTestId('scan-target-dialog')).toBeNull();
});

it('walks a bagful one barcode at a time, and a skip loses only that one', async () => {
  withLines();
  mockScanBarcodes.mockResolvedValue([BARCODE_A, BARCODE_B]);
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-scan-items'));
  });

  // Both are queued, and the count says so: a shopper who scanned six wants to
  // know this is the first of six, not an isolated question.
  expect(
    screen.getByTestId('scan-target-dialog').getAttribute('data-remaining'),
  ).toBe('2');
  expect(
    screen.getByTestId('scan-target-dialog').getAttribute('data-gtin'),
  ).toBe(BARCODE_A.gtin);

  // Skipping attaches NOTHING for that barcode - an unattached scan costs one
  // more scan later, a wrongly attached one writes a false verified fact - and
  // moves to the next.
  await act(async () => {
    fireEvent.click(screen.getByTestId('scan-target-skip'));
  });
  expect(mockRecordScan).not.toHaveBeenCalled();
  expect(
    screen.getByTestId('scan-target-dialog').getAttribute('data-gtin'),
  ).toBe(BARCODE_B.gtin);

  await act(async () => {
    fireEvent.click(screen.getByTestId('scan-target-pick'));
  });
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
});

it('abandons the whole queue when the picker is closed', async () => {
  withLines();
  mockScanBarcodes.mockResolvedValue([BARCODE_A, BARCODE_B]);
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-scan-items'));
  });
  await act(async () => {
    fireEvent.click(screen.getByTestId('scan-target-close'));
  });
  // Closing is not skipping: it ends the questions entirely, and writes none.
  expect(screen.queryByTestId('scan-target-dialog')).toBeNull();
  expect(mockRecordScan).not.toHaveBeenCalled();
});

it('asks once about a package scanned twice in the same session', async () => {
  withLines();
  mockScanBarcodes.mockResolvedValue([BARCODE_A, BARCODE_A]);
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-scan-items'));
  });
  // One barcode, one question: two identical prompts in a row would read as a
  // bug in the app rather than as a double read of the same box.
  expect(
    screen.getByTestId('scan-target-dialog').getAttribute('data-remaining'),
  ).toBe('1');
});

it('says nothing when the scan session is cancelled', async () => {
  mockScanBarcodes.mockResolvedValue([]);
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-scan-items'));
  });
  expect(mockPresentSuccess).not.toHaveBeenCalled();
  expect(mockPresentInfo).not.toHaveBeenCalled();
});

it('hides Scan items where no scan session can run', async () => {
  captureState.canScan = false;
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-edit');
  // Absent, not disabled: a build with no scanner has no such action.
  expect(screen.queryByTestId('receipt-detail-scan-items')).toBeNull();
});

// ---------------------------------------------------------------------------
// The scan write, and the ask that precedes it (barcode identity C.5, R11)
// ---------------------------------------------------------------------------

/** A loaded receipt whose two lines are line 3 and line 7 on the paper. */
function withLines() {
  lineItemsViewRef.current = {
    lines: [
      { id: 'l1', line: 3, nm: 'Milk', raw: 'GV MILK', tot: 399, disc: false },
      { id: 'l2', line: 7, nm: 'Milk', raw: 'GV MILK', tot: 399, disc: false },
    ],
  };
}

/**
 * A receipt whose lines the register printed product codes on. Rare in life
 * (five of six sampled chains print none) and the whole point of the
 * auto-match path, so it gets a fixture of its own.
 */
function withPrintedCodes() {
  lineItemsViewRef.current = {
    lines: [
      {
        id: 'l1',
        line: 3,
        nm: 'Coke',
        raw: 'COKE 12PK 049000028911',
        tot: 799,
        disc: false,
        upc: '049000028911',
      },
      { id: 'l2', line: 7, nm: 'Milk', raw: 'GV MILK', tot: 399, disc: false },
    ],
  };
}

it('offers the card no scan wiring until there are lines to scan against', async () => {
  render(<ReceiptDetailPage />);
  const scan = await screen.findByTestId('assoc-scan');
  expect(scan.getAttribute('data-present')).toBe('false');
});

it('opens the photo-first session in THIS budget (photo-first capture C.2)', async () => {
  withLines();
  mockScanBarcodes.mockResolvedValue([]);
  render(<ReceiptDetailPage />);

  await act(async () => {
    fireEvent.click(await screen.findByTestId('assoc-scan-open'));
  });

  // The budget is what the session's read is held under and its record is
  // written in; the page hands it over and decides nothing about the packages
  // itself, because it cannot know which barcodes will be read.
  expect(mockScanBarcodes).toHaveBeenCalledWith({ budgetId: 'b1' });
});

const CAPTURE = {
  photoData: { base64: 'AAAA', mimeType: 'image/jpeg' },
  readId: '4d1a2f7c-6d0e-4b0e-9a1a-2f6f1e0c9b11',
  nm: 'Coke Zero',
};

it('writes one product record per line the scan resolved, and sends the capture once (B15, R13, D5)', async () => {
  withLines();
  mockScanBarcodes.mockResolvedValue([
    {
      gtin: '00049000028911',
      format: 'upc_a',
      rawValue: '049000028911',
      capture: CAPTURE,
    },
  ]);
  render(<ReceiptDetailPage />);

  await act(async () => {
    fireEvent.click(await screen.findByTestId('assoc-scan-open'));
  });
  await act(async () => {
    fireEvent.click(screen.getByTestId('assoc-scan-resolved'));
  });

  // LINE NUMBERS, not the line ids the card resolves in: the route addresses a
  // line by the number printed on the paper, and the page is what holds both.
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  expect(mockRecordScan.mock.calls[0][2]).toBe(3);
  expect(mockRecordScan.mock.calls[1][2]).toBe(7);
  // The same picture of the same trade item for both lines, and a held read
  // that is single-use: the capture rides ONCE, and the second write inherits
  // from the row the first one made.
  expect(mockRecordScan.mock.calls[0][3].capture).toEqual(CAPTURE);
  expect(mockRecordScan.mock.calls[1][3].capture).toBeUndefined();
  // A decoder read it, and that is what the record is told; and no
  // provenance is claimed for anything else.
  expect(mockRecordScan.mock.calls[0][3].gtinSrc).toBe('decoder_verified');
  expect(JSON.stringify(mockRecordScan.mock.calls[0][3])).not.toContain(
    'nmSrc',
  );
  expect(mockPresentSuccess).toHaveBeenCalledWith(
    'Barcode attached to 2 lines.',
  );
});

it('writes nothing when a scan resolves to lines this receipt does not have', async () => {
  lineItemsViewRef.current = { lines: [{ id: 'other', line: 1 }] };
  render(<ReceiptDetailPage />);

  await act(async () => {
    fireEvent.click(await screen.findByTestId('assoc-scan-resolved'));
  });

  expect(mockRecordScan).not.toHaveBeenCalled();
});

it('the TOOLBAR session carries its capture to the write too', async () => {
  withPrintedCodes();
  mockScanBarcodes.mockResolvedValue([
    {
      gtin: '00049000028911',
      format: 'upc_a',
      rawValue: '049000028911',
      capture: CAPTURE,
    },
  ]);
  render(<ReceiptDetailPage />);

  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-scan-items'));
  });

  // The toolbar opens the SAME photo-first session as the card, in this
  // budget, and what it captured reaches the record the barcode resolved to.
  expect(mockScanBarcodes).toHaveBeenCalledWith({ budgetId: 'b1' });
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(1));
  expect(mockRecordScan.mock.calls[0][3].capture).toEqual(CAPTURE);
});

// ---------------------------------------------------------------------------
// The page wiring of the photo-first session (photo-first capture D.1):
// P9 (Keep / Use package name), P10 (refresh in place), P12 / P14 (the armed
// tap and Scan again target the row and its barcode).
// ---------------------------------------------------------------------------

it('labels the toolbar action "Scan a product" (D.1)', async () => {
  render(<ReceiptDetailPage />);
  expect(
    (await screen.findByTestId('receipt-detail-scan-items')).textContent,
  ).toBe('Scan a product');
});

/** A receipt whose collapsed row the person NAMED ("Milk", remembered). */
function withRenamedLines(nm = 'Milk') {
  lineItemsViewRef.current = {
    lines: [
      {
        id: 'l1',
        line: 3,
        nm,
        raw: 'GV MILK',
        tot: 399,
        disc: false,
        rem: true,
      },
      {
        id: 'l2',
        line: 7,
        nm,
        raw: 'GV MILK',
        tot: 399,
        disc: false,
        rem: true,
      },
    ],
  };
}

const MILK_GTIN = '00049000028911';
const MILK_PACKAGE = {
  gtin: MILK_GTIN,
  format: 'upc_a' as const,
  rawValue: '049000028911',
  capture: { ...CAPTURE, nm: 'Great Value 2% Milk' },
};

/** Open the card's session (the association stub) and resolve what it read. */
async function scanAndResolve() {
  await act(async () => {
    fireEvent.click(await screen.findByTestId('assoc-scan-open'));
  });
  await act(async () => {
    fireEvent.click(screen.getByTestId('assoc-scan-resolved'));
  });
}

const packageNamePrompt = () =>
  mockPresentAlert.mock.calls.find((c) => c[0]?.header === 'Which name?');

it('asks Keep / Use package name when a typed name would be overwritten, and Keep writes the record leaving the name (P9, D8)', async () => {
  withRenamedLines('Milk');
  mockScanBarcodes.mockResolvedValue([MILK_PACKAGE]);
  render(<ReceiptDetailPage />);
  await scanAndResolve();

  // ONE prompt, in the words P9 fixes, before anything is written.
  const prompt = packageNamePrompt();
  expect(prompt).toBeTruthy();
  expect(prompt![0].message).toBe(
    'You named this line "Milk". Keep it, or use the package name "Great Value 2% Milk"?',
  );
  expect(prompt![0].buttons.map((b: any) => b.text)).toEqual([
    'Keep',
    'Use package name',
  ]);
  // A question that must be answered: no tap-outside dismissal, and a
  // dismissal by any other route reads as Keep.
  expect(prompt![0].backdropDismiss).toBe(false);
  // Keep (the default answer of the mock): the record is written for both
  // lines of the entry, the capture rides the first only, and NO write asks
  // the server to replace the typed name.
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  expect(mockRecordScan.mock.calls[0][3]).toEqual({
    gtin: MILK_GTIN,
    gtinSrc: 'decoder_verified',
    capture: MILK_PACKAGE.capture,
  });
  expect(mockRecordScan.mock.calls[1][3]).toEqual({
    gtin: MILK_GTIN,
    gtinSrc: 'decoder_verified',
  });
});

it('Use package name writes with replaceLineName on every line of the entry, the capture still riding the first only (P6, P9)', async () => {
  withRenamedLines('Milk');
  mockScanBarcodes.mockResolvedValue([MILK_PACKAGE]);
  mockPresentAlert.mockImplementation((opts: any) => {
    opts.buttons.find((b: any) => b.text === 'Use package name')?.handler?.();
  });
  render(<ReceiptDetailPage />);
  await scanAndResolve();

  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  // The answer withdraws the typed name under each key a line prints, so it
  // rides EVERY write of the fan-out (two lines can print two labels named the
  // same way); the photograph and the held read still travel once (D5).
  expect(mockRecordScan.mock.calls[0][3]).toEqual({
    gtin: MILK_GTIN,
    gtinSrc: 'decoder_verified',
    capture: MILK_PACKAGE.capture,
    replaceLineName: true,
  });
  expect(mockRecordScan.mock.calls[1][3]).toEqual({
    gtin: MILK_GTIN,
    gtinSrc: 'decoder_verified',
    replaceLineName: true,
  });
});

it('a dismissed name prompt reads as Keep, so the write still lands without replacing (P9)', async () => {
  withRenamedLines('Milk');
  mockScanBarcodes.mockResolvedValue([MILK_PACKAGE]);
  // Neither button: the alert went away some other way (a navigation, say).
  mockPresentAlert.mockImplementation((opts: any) => {
    opts.onDidDismiss?.({ detail: { role: 'backdrop' } });
  });
  render(<ReceiptDetailPage />);
  await scanAndResolve();
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  expect(mockRecordScan.mock.calls[0][3].replaceLineName).toBeUndefined();
});

it('asks nothing when the typed name and the package name agree (P9)', async () => {
  withRenamedLines('Great Value 2% Milk');
  mockScanBarcodes.mockResolvedValue([MILK_PACKAGE]);
  render(<ReceiptDetailPage />);
  await scanAndResolve();
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  expect(packageNamePrompt()).toBeUndefined();
  expect(mockRecordScan.mock.calls[0][3].replaceLineName).toBeUndefined();
});

it('asks nothing when the line was never renamed, whatever the package says (P9)', async () => {
  withLines(); // "Milk" from the parse, no `rem`
  mockScanBarcodes.mockResolvedValue([MILK_PACKAGE]);
  render(<ReceiptDetailPage />);
  await scanAndResolve();
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  expect(packageNamePrompt()).toBeUndefined();
});

it('asks nothing for a capture that confirmed no name, or a Barcode only package (P9)', async () => {
  withRenamedLines('Milk');
  mockScanBarcodes.mockResolvedValue([
    { ...MILK_PACKAGE, capture: { ...CAPTURE, nm: undefined } },
  ]);
  render(<ReceiptDetailPage />);
  await scanAndResolve();
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  expect(packageNamePrompt()).toBeUndefined();

  mockRecordScan.mockClear();
  mockScanBarcodes.mockResolvedValue([{ ...MILK_PACKAGE, capture: undefined }]);
  await scanAndResolve();
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  expect(packageNamePrompt()).toBeUndefined();
  expect(mockRecordScan.mock.calls[0][3].capture).toBeUndefined();
});

it('a failed FIRST write stops the fan-out, and nothing is refreshed (P9)', async () => {
  withLines();
  mockScanBarcodes.mockResolvedValue([MILK_PACKAGE]);
  mockRecordScan.mockRejectedValueOnce(new Error('the read was consumed'));
  render(<ReceiptDetailPage />);
  await scanAndResolve();
  // The second line's barcode-only write would inherit from a record that
  // was never made; it does not run.
  await waitFor(() => expect(mockPresentError).toHaveBeenCalled());
  expect(mockRecordScan).toHaveBeenCalledTimes(1);
  expect(mockReloadProducts).not.toHaveBeenCalled();
});

it('refreshes the rows, records and photos in place after a successful write (P10)', async () => {
  withLines();
  mockScanBarcodes.mockResolvedValue([MILK_PACKAGE]);
  render(<ReceiptDetailPage />);
  await scanAndResolve();
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  // After BOTH writes (the fan-out is one act), the review body re-reads the
  // detail, the records and the photographs and swaps them in without the
  // page being left; the draft it may hold is its own to keep.
  await waitFor(() => expect(mockReloadProducts).toHaveBeenCalledTimes(1));
  expect(mockReloadProducts.mock.invocationCallOrder[0]).toBeGreaterThan(
    mockRecordScan.mock.invocationCallOrder[1],
  );
  expect(mockGoBack).not.toHaveBeenCalled();
});

it('says so when the write landed but the refresh could not (P10)', async () => {
  withLines();
  mockScanBarcodes.mockResolvedValue([MILK_PACKAGE]);
  mockReloadProducts.mockRejectedValue(new Error('offline'));
  render(<ReceiptDetailPage />);
  await scanAndResolve();
  await waitFor(() =>
    expect(mockPresentError).toHaveBeenCalledWith(
      'The scan was saved, but this receipt could not be refreshed. Reopen it to see the change.',
    ),
  );
  // The record IS saved: the success is still announced.
  expect(mockPresentSuccess).toHaveBeenCalledWith(
    'Barcode attached to 2 lines.',
  );
});

it("opens the row's session expecting the row's barcode, and writes what it read (P12, P14)", async () => {
  withLines();
  scanTargetRef.current = { expectedGtin: MILK_GTIN };
  mockScanBarcodes.mockResolvedValue([MILK_PACKAGE]);
  render(<ReceiptDetailPage />);
  await scanAndResolve();
  // The card said which barcode the row's record holds; the session is opened
  // FOR that product, and what it read reaches the write with its capture.
  expect(mockScanBarcodes).toHaveBeenCalledWith({
    budgetId: 'b1',
    expectedGtin: MILK_GTIN,
  });
  expect(scanResultRef.current).toEqual([MILK_GTIN]);
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  expect(mockRecordScan.mock.calls[0][3].capture).toEqual(MILK_PACKAGE.capture);
});

it('a mismatched barcode in a Scan again session writes nothing (P14)', async () => {
  withLines();
  scanTargetRef.current = { expectedGtin: MILK_GTIN };
  // The camera refuses another product's barcode itself; were one to come
  // back anyway, the page hands the card nothing to resolve and writes none.
  mockScanBarcodes.mockResolvedValue([BARCODE_B]);
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('assoc-scan-open'));
  });
  await waitFor(() => expect(scanResultRef.current).toEqual([]));
  expect(mockRecordScan).not.toHaveBeenCalled();
  expect(mockReloadProducts).not.toHaveBeenCalled();
});

it('the picker leads with the name confirmed in the camera, and none for a Barcode only package (P9)', async () => {
  withLines();
  mockScanBarcodes.mockResolvedValue([
    { ...BARCODE_A, capture: { ...CAPTURE, nm: 'Honey Nut Cheerios' } },
    BARCODE_B,
  ]);
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-scan-items'));
  });
  const dialog = screen.getByTestId('scan-target-dialog');
  expect(dialog.getAttribute('data-gtin')).toBe(BARCODE_A.gtin);
  expect(dialog.getAttribute('data-name')).toBe('Honey Nut Cheerios');
  await act(async () => {
    fireEvent.click(screen.getByTestId('scan-target-skip'));
  });
  expect(
    screen.getByTestId('scan-target-dialog').getAttribute('data-gtin'),
  ).toBe(BARCODE_B.gtin);
  expect(
    screen.getByTestId('scan-target-dialog').getAttribute('data-name'),
  ).toBe('');
});

it('the toolbar writes matched packages one at a time, each asking its own question (P9)', async () => {
  // Two printed-code matches in one session, on lines the person named:
  // both are written, in order, the second not before the first has landed
  // (each may ask P9's question, and each refreshes the rows), so two prompts
  // never stack.
  lineItemsViewRef.current = {
    lines: [
      {
        id: 'l1',
        line: 3,
        nm: 'Cola',
        raw: 'COKE 12PK 049000028911',
        tot: 799,
        disc: false,
        upc: '049000028911',
        rem: true,
      },
      {
        id: 'l2',
        line: 7,
        nm: 'Beans',
        raw: 'GV BEANS 040822346139',
        tot: 108,
        disc: false,
        upc: '040822346139',
        rem: true,
      },
    ],
  };
  let releaseFirstWrite: (value: unknown) => void = () => {};
  mockRecordScan.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        releaseFirstWrite = resolve;
      }),
  );
  mockScanBarcodes.mockResolvedValue([
    { ...MILK_PACKAGE, capture: { ...CAPTURE, nm: 'Coca-Cola 12 pack' } },
    {
      gtin: '00040822346139',
      format: 'upc_a' as const,
      rawValue: '040822346139',
      capture: { ...CAPTURE, nm: 'Great Value Pinto Beans' },
    },
  ]);
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-scan-items'));
  });
  // The first package's write is in flight: the second has not started, and
  // only ONE question has been asked so far.
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(1));
  expect(mockRecordScan.mock.calls[0][2]).toBe(3);
  expect(
    mockPresentAlert.mock.calls.filter((c) => c[0]?.header === 'Which name?'),
  ).toHaveLength(1);
  await act(async () => {
    releaseFirstWrite({ id: 'rec-1' });
  });
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  expect(mockRecordScan.mock.calls[1][2]).toBe(7);
  expect(
    mockPresentAlert.mock.calls.filter((c) => c[0]?.header === 'Which name?'),
  ).toHaveLength(2);
  // One refresh per write, and nothing left for the picker to ask.
  await waitFor(() => expect(mockReloadProducts).toHaveBeenCalledTimes(2));
  expect(screen.queryByTestId('scan-target-dialog')).toBeNull();
});

// ---------------------------------------------------------------------------
// No second session over an unfinished one (D.1, D5). The writes behind a
// session can run for seconds on a phone (a photograph is uploading) with the
// toolbar back on screen, and a session opened over them would read on top of
// the captures those writes still own.
// ---------------------------------------------------------------------------

/** A package the receipt printed the code for (line 3 of `withPrintedCodes`). */
const COKE_PACKAGE = {
  gtin: '00049000028911',
  format: 'upc_a' as const,
  rawValue: '049000028911',
  capture: { ...CAPTURE, nm: 'Coca-Cola 12 pack' },
};

/** Hold the NEXT product-record write open, and hand back its release. */
function holdNextWrite(): () => Promise<void> {
  let release: (value: unknown) => void = () => {};
  mockRecordScan.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  return async () => {
    await act(async () => {
      release({ id: 'rec-held' });
    });
  };
}

it("the toolbar's slot spins with no action to re-tap while a matched write is in flight, and the picker gets the rest after it (D5)", async () => {
  withPrintedCodes();
  const releaseFirstWrite = holdNextWrite();
  mockScanBarcodes.mockResolvedValue([
    COKE_PACKAGE,
    { ...BARCODE_A, capture: { ...CAPTURE, nm: 'Honey Nut Cheerios' } },
  ]);
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-scan-items'));
  });

  // The camera came back; the matched package's write is uploading. The
  // slot is a spinner (the same as Save's while saving): there is no action
  // to re-tap, so the natural "nothing happened" re-tap cannot open a second
  // camera, and the slot says work is underway.
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(1));
  expect(screen.queryByTestId('receipt-detail-scan-items')).toBeNull();
  expect(screen.getByTestId('receipt-detail-scan-busy')).toBeTruthy();
  expect(mockScanBarcodes).toHaveBeenCalledTimes(1);
  // The unmatched package waits for the writes to finish before it is asked
  // about: no picker yet.
  expect(screen.queryByTestId('scan-target-dialog')).toBeNull();

  await releaseFirstWrite();
  // The write and its refresh landed, with the capture the session took.
  expect(mockRecordScan.mock.calls[0][3].capture).toEqual(COKE_PACKAGE.capture);
  await waitFor(() => expect(mockReloadProducts).toHaveBeenCalledTimes(1));
  // The action is back, enabled, and the picker asks about the other package.
  const scan = (await screen.findByTestId(
    'receipt-detail-scan-items',
  )) as HTMLButtonElement;
  expect(scan.disabled).toBe(false);
  expect(screen.queryByTestId('receipt-detail-scan-busy')).toBeNull();
  expect(
    screen.getByTestId('scan-target-dialog').getAttribute('data-gtin'),
  ).toBe(BARCODE_A.gtin);
});

it("the slot spins through a picker answer's write too, and stays spinning until every overlapping write has landed", async () => {
  // Two packages nothing matched, both placed on the one row: the picker asks
  // the second question while the first answer's write is still uploading,
  // so two writes overlap. The slot is busy until BOTH have landed, not until
  // the first one has.
  withLines();
  mockScanBarcodes.mockResolvedValue([
    { ...BARCODE_A, capture: CAPTURE },
    { ...BARCODE_B, capture: CAPTURE },
  ]);
  render(<ReceiptDetailPage />);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-scan-items'));
  });
  // Nothing is writing while the picker only asks: the action is on offer.
  expect(screen.getByTestId('receipt-detail-scan-items')).toBeTruthy();

  const releaseFirst = holdNextWrite();
  await act(async () => {
    fireEvent.click(screen.getByTestId('scan-target-pick'));
  });
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(1));
  expect(screen.getByTestId('receipt-detail-scan-busy')).toBeTruthy();

  const releaseSecond = holdNextWrite();
  await act(async () => {
    fireEvent.click(screen.getByTestId('scan-target-pick'));
  });
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));

  // The first answer's fan-out finishes (its second line writes through);
  // the second answer's is still open, and the slot still says so.
  await releaseFirst();
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(3));
  expect(screen.getByTestId('receipt-detail-scan-busy')).toBeTruthy();
  expect(screen.queryByTestId('receipt-detail-scan-items')).toBeNull();

  await releaseSecond();
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(4));
  await screen.findByTestId('receipt-detail-scan-items');
  expect(screen.queryByTestId('receipt-detail-scan-busy')).toBeNull();
});

it('a later session leaves the captures and the questions an earlier one still owns, and a package read again is owned by the newer read', async () => {
  // Session 1 reads A with a photograph; nothing matched, so A waits in the
  // picker. A second session (the picker is a stub here, so the action is
  // reachable) reads B with a photograph, then a third reads A again, this
  // time Barcode only. A's question is not dropped by either, B's is added
  // behind it, and each write carries what the LATEST read of that package
  // took: B its photograph, A none (the person chose Barcode only for A the
  // second time, so the write must not carry a photograph and a held read
  // from the first).
  withLines();
  const captureA = { ...CAPTURE, nm: 'Honey Nut Cheerios' };
  const captureB = { ...CAPTURE, nm: 'Cheerios' };
  render(<ReceiptDetailPage />);
  const scanItems = async () => {
    await act(async () => {
      fireEvent.click(await screen.findByTestId('receipt-detail-scan-items'));
    });
  };
  mockScanBarcodes.mockResolvedValueOnce([{ ...BARCODE_A, capture: captureA }]);
  await scanItems();
  mockScanBarcodes.mockResolvedValueOnce([{ ...BARCODE_B, capture: captureB }]);
  await scanItems();
  mockScanBarcodes.mockResolvedValueOnce([BARCODE_A]);
  await scanItems();

  // A is still first, B behind it, and A is asked about once.
  const dialog = screen.getByTestId('scan-target-dialog');
  expect(dialog.getAttribute('data-gtin')).toBe(BARCODE_A.gtin);
  expect(dialog.getAttribute('data-remaining')).toBe('2');
  expect(mockRecordScan).not.toHaveBeenCalled();

  await act(async () => {
    fireEvent.click(screen.getByTestId('scan-target-pick'));
  });
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  expect(mockRecordScan.mock.calls[0][3].gtin).toBe(BARCODE_A.gtin);
  expect(mockRecordScan.mock.calls[0][3].capture).toBeUndefined();

  await act(async () => {
    fireEvent.click(screen.getByTestId('scan-target-pick'));
  });
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(4));
  expect(mockRecordScan.mock.calls[2][3].gtin).toBe(BARCODE_B.gtin);
  expect(mockRecordScan.mock.calls[2][3].capture).toEqual(captureB);
  expect(screen.queryByTestId('scan-target-dialog')).toBeNull();
});

it("the card's own session leaves the captures the toolbar's waiting questions still own", async () => {
  // The toolbar reads A with a photograph and A waits in the picker; the
  // card's session for a row reads the row's product and is written; then A
  // is placed, and its write still carries the photograph the toolbar
  // session took. (Replacing the map with each session's packages evicted it,
  // and A wrote barcode-only with its confirmed name and photograph gone.)
  withLines();
  const captureA = { ...CAPTURE, nm: 'Honey Nut Cheerios' };
  render(<ReceiptDetailPage />);
  mockScanBarcodes.mockResolvedValueOnce([{ ...BARCODE_A, capture: captureA }]);
  await act(async () => {
    fireEvent.click(await screen.findByTestId('receipt-detail-scan-items'));
  });
  mockScanBarcodes.mockResolvedValueOnce([MILK_PACKAGE]);
  await scanAndResolve();
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  expect(mockRecordScan.mock.calls[0][3].gtin).toBe(MILK_GTIN);
  expect(mockRecordScan.mock.calls[0][3].capture).toEqual(MILK_PACKAGE.capture);

  await act(async () => {
    fireEvent.click(screen.getByTestId('scan-target-pick'));
  });
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(4));
  expect(mockRecordScan.mock.calls[2][3].gtin).toBe(BARCODE_A.gtin);
  expect(mockRecordScan.mock.calls[2][3].capture).toEqual(captureA);
});

it('a package photographed again is written with the newer photograph', async () => {
  withLines();
  const first = { ...CAPTURE, nm: 'Honey Nut Cheerios' };
  const again = { ...CAPTURE, nm: 'Honey Nut Cheerios, family size' };
  render(<ReceiptDetailPage />);
  for (const capture of [first, again]) {
    mockScanBarcodes.mockResolvedValueOnce([{ ...BARCODE_A, capture }]);
    await act(async () => {
      fireEvent.click(await screen.findByTestId('receipt-detail-scan-items'));
    });
  }
  // Read twice, asked about once, and written with what the later read took.
  expect(
    screen.getByTestId('scan-target-dialog').getAttribute('data-remaining'),
  ).toBe('1');
  await act(async () => {
    fireEvent.click(screen.getByTestId('scan-target-pick'));
  });
  await waitFor(() => expect(mockRecordScan).toHaveBeenCalledTimes(2));
  expect(mockRecordScan.mock.calls[0][3].capture).toEqual(again);
});
