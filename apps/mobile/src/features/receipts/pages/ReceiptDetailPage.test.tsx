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
  mockCommit,
  mockPresentSuccess,
  mockPresentAlert,
  mockDelete,
  locationState,
  assocStateRef,
  fieldsDirtyRef,
} = vi.hoisted(() => ({
  mockGoBack: vi.fn(),
  mockSetConfig: vi.fn(),
  mockSave: vi.fn(),
  mockCommit: vi.fn(),
  mockPresentSuccess: vi.fn(),
  mockPresentAlert: vi.fn(),
  mockDelete: vi.fn(),
  locationState: { search: '' },
  assocStateRef: {
    current: {
      itemized: false,
      unmappedCount: 0,
      canCommit: false,
      dirty: false,
      posted: false,
      reason: null as string | null,
    },
  },
  fieldsDirtyRef: { current: false },
}));

vi.mock('react-router', () => ({
  useParams: () => ({ budgetId: 'b1', receiptId: 'r1' }),
  useLocation: () => ({ search: locationState.search }),
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ goBack: mockGoBack }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentSuccess: mockPresentSuccess }),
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
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonToast: ({ isOpen, message, onDidDismiss }: any) =>
    isOpen ? (
      <div data-testid="save-error-toast" onClick={onDidDismiss}>
        {message}
      </div>
    ) : null,
  useIonAlert: () => [mockPresentAlert],
}));
vi.mock('ionicons/icons', () => ({
  saveOutline: 'save',
  chevronBackOutline: 'chevron-back',
  trashOutline: 'trash',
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
      { budgetId, receiptId, targetEvent, onStateChange }: any,
      ref: React.Ref<unknown>,
    ) => {
      React.useImperativeHandle(ref, () => ({ commit: mockCommit }));
      React.useEffect(() => {
        onStateChange?.(assocStateRef.current);
      }, [onStateChange]);
      return (
        <div data-testid="receipt-association-stub">
          {budgetId}:{receiptId}
          {targetEvent
            ? `:${targetEvent.schId}:${targetEvent.pos}`
            : ':no-target'}
        </div>
      );
    },
  ),
}));
vi.mock('../components/ReceiptReviewContent', () => ({
  default: React.forwardRef(
    (
      { onLoadedChange, onDirtyChange, onDone }: any,
      ref: React.Ref<unknown>,
    ) => {
      React.useImperativeHandle(ref, () => ({ save: mockSave }));
      React.useEffect(() => {
        onLoadedChange?.(true);
        onDirtyChange?.(fieldsDirtyRef.current);
      }, [onLoadedChange, onDirtyChange]);
      return (
        <div data-testid="review-content" onClick={onDone}>
          content
        </div>
      );
    },
  ),
}));

import ReceiptDetailPage from './ReceiptDetailPage';

/** Set the children's reported state for the next render. */
function setState(opts: {
  fieldsDirty?: boolean;
  assoc?: Partial<typeof assocStateRef.current>;
}) {
  fieldsDirtyRef.current = opts.fieldsDirty ?? false;
  assocStateRef.current = {
    itemized: false,
    unmappedCount: 0,
    canCommit: false,
    dirty: false,
    posted: false,
    reason: null,
    ...opts.assoc,
  };
}

beforeEach(() => {
  mockGoBack.mockReset();
  mockSetConfig.mockReset();
  mockSave.mockReset().mockResolvedValue(undefined);
  mockCommit.mockReset().mockResolvedValue(false);
  mockPresentSuccess.mockReset();
  mockDelete.mockReset().mockResolvedValue(undefined);
  // Default: the discard prompt resolves to "Discard".
  mockPresentAlert.mockReset().mockImplementation((opts: any) => {
    opts.buttons.find((b: any) => b.text === 'Discard')?.handler?.();
  });
  locationState.search = '';
  setState({});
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
  expect(mockSave).not.toHaveBeenCalled(); // fields were clean
  expect(mockCommit).toHaveBeenCalled();
  expect(mockPresentSuccess).toHaveBeenCalledWith(
    'Receipt added to your budget.',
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
  const toast = await screen.findByTestId('save-error-toast');
  expect(toast.textContent).toContain('Server said no');
  fireEvent.click(toast);
  await waitFor(() =>
    expect(screen.queryByTestId('save-error-toast')).toBeNull(),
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
    expect(screen.getByTestId('save-error-toast').textContent).toContain(
      'Could not save the receipt',
    ),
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

it('Back prompts when a postable split was never saved (auto-mapped, dirty=false)', async () => {
  // A freshly scanned receipt whose products auto-map: canCommit is true but the
  // user never edited anything (dirty=false). Leaving without saving must still
  // warn - the regression that shipped no prompt at all.
  setState({ assoc: { itemized: true, unmappedCount: 0, canCommit: true } });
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
  setState({ assoc: { itemized: true, dirty: true, unmappedCount: 1 } });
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

it('trash button opens the delete dialog, passing the posted state', async () => {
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
