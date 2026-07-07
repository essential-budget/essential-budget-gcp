/**
 * ReceiptDetailPage: the full-page host. Covers the single toolbar Save (gated
 * until the split is committable, commits field edits + the split, then STAYS on
 * the page), the save-failure toast branches, the Back discard guard (prompt on
 * unsaved changes; Cancel stays, Discard leaves; no prompt when clean), and the
 * slice-8 URL event-target forwarding.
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
  mockPresentAlert: vi.fn(),
  mockDelete: vi.fn(),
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
    current: null as { lines: Array<{ id: string }> } | null,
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
  }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useSetAppHeaderConfig: () => mockSetConfig,
}));
vi.mock('@/core/components/EBToolbar', () => ({
  EBToolbar: ({ leftContent, rightItems }: any) => (
    <div>
      {leftContent}
      {(rightItems ?? []).map((it: any) => (
        <button
          key={it.id}
          data-testid={it.testId}
          disabled={it.disabled}
          onClick={it.onClick}
        >
          {it.label}
        </button>
      ))}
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
  useIonAlert: () => [mockPresentAlert],
}));
vi.mock('ionicons/icons', () => ({
  saveOutline: 'save',
  chevronBackOutline: 'chevron-back',
  arrowUndoOutline: 'undo',
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    requestOrThrow: (fn: any) => fn({ correlationId: 'c' }),
  }),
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
  mockDelete.mockReset().mockResolvedValue(undefined);
  // Default: the discard prompt resolves to "Discard".
  mockPresentAlert.mockReset().mockImplementation((opts: any) => {
    opts.buttons.find((b: any) => b.text === 'Discard')?.handler?.();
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
  lineItemsViewRef.current = { lines: [{ id: 'l1' }, { id: 'l2' }] };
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
  expect(mockPresentAlert).not.toHaveBeenCalled();
});

it('Back prompts to discard unsaved changes and leaves on confirm', async () => {
  setState({ fieldsDirty: true });
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-save');
  await act(async () => {
    fireEvent.click(screen.getByLabelText('Back to receipts'));
  });
  expect(mockPresentAlert).toHaveBeenCalledWith(
    expect.objectContaining({ header: 'Discard Changes?' }),
  );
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
  expect(mockPresentAlert).toHaveBeenCalledWith(
    expect.objectContaining({ header: 'Discard Changes?' }),
  );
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
  expect(mockPresentAlert).toHaveBeenCalledWith(
    expect.objectContaining({ header: 'Discard Changes?' }),
  );
  expect(mockGoBack).toHaveBeenCalled();
});

it('Back stays put when the user cancels the discard prompt', async () => {
  setState({
    assoc: { itemized: true, unmappedCount: 0, canCommit: true, dirty: true },
  });
  mockPresentAlert.mockImplementation((opts: any) => {
    opts.buttons.find((b: any) => b.text === 'Cancel')?.handler?.();
  });
  render(<ReceiptDetailPage />);
  await screen.findByTestId('receipt-detail-save');
  await act(async () => {
    fireEvent.click(screen.getByLabelText('Back to receipts'));
  });
  expect(mockPresentAlert).toHaveBeenCalled();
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
  mockPresentAlert.mockImplementation((opts: any) => {
    opts.buttons.find((b: any) => b.text === 'Cancel')?.handler?.();
  });
  render(<ReceiptDetailPage />);
  fireEvent.click(await screen.findByTestId('receipt-detail-edit'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('receipt-detail-cancel-edit'));
  });
  expect(mockPresentAlert).toHaveBeenCalledWith(
    expect.objectContaining({ header: 'Discard Changes?' }),
  );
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
  expect(mockPresentAlert).toHaveBeenCalledWith(
    expect.objectContaining({ header: 'Discard Changes?' }),
  );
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
