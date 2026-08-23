/**
 * ErrorLogDetailModal tests.
 *
 * Rendering (C.2):
 * - R5: the dialog shows the FULL message, including what the one-line toast
 *   cut (the fixture carries a quoted name long enough that
 *   `boundToastMessage` would shorten it; the test proves that first, so a
 *   dialog that reused the bounded string could not pass). The "Details"
 *   block renders only when the entry carries detail. The note field and the
 *   Report Error button render.
 *
 * Reporting (C.3), through the REAL `useApiRequest` and the REAL store, with
 * only the network service (`errorReportApi.report`), the toast presenter and
 * the SSE/entity singletons the hook imports mocked:
 * - R6 (client side): pressing Report Error calls `errorReportApi.report`
 *   with the entry and the typed note, and `markErrorReported` once on
 *   success, after which the button is disabled and reads "Reported".
 * - R7: two rapid presses make exactly ONE call (the synchronous in-flight
 *   guard; a synthetic click on the hydrated `ion-button` host reaches the
 *   handler whether or not it is disabled, so this genuinely exercises the
 *   ref).
 * - A failed report leaves the button enabled and the entry unreported so the
 *   user can retry, and the retry succeeds.
 *
 * Pinning and the discard guard (review corrections R1-4 / R2-6 and R2-3):
 * - The dialog shows the PINNED entry the panel hands it and reads
 *   `reportedAt` from the live store while the log holds the entry, else from
 *   the pinned copy plus its own outcome, so a 26th recorded error that evicts
 *   the open entry neither blanks the dialog nor loses the note, and Report
 *   Error still works on the evicted entry.
 * - `canDismiss` resolves true with an empty note or a reported entry and
 *   routes through the repo's discard confirm with a typed, unsent note.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import React from 'react';
import { boundToastMessage } from '@/core/hooks/useAppToast';
import {
  _resetErrorLogForTesting,
  ERROR_LOG_MAX,
  getErrorLogSnapshot,
  markErrorReported,
  recordError,
  type ErrorLogEntry,
} from '../store/errorLog.store';

const {
  mockReport,
  mockPresentSuccess,
  mockPresentApiError,
  mockGuardOffline,
  mockMarkErrorReported,
  mockAskDiscard,
  layoutProps,
} = vi.hoisted(() => ({
  mockReport: vi.fn(),
  mockPresentSuccess: vi.fn(),
  mockPresentApiError: vi.fn(),
  mockGuardOffline: vi.fn(() => false),
  mockMarkErrorReported: vi.fn(),
  mockAskDiscard: vi.fn<() => Promise<boolean>>(),
  /** The props the dialog last gave the layout (its `canDismiss` included). */
  layoutProps: {} as {
    canDismiss?: () => Promise<boolean>;
  },
}));

// The layout stub keeps the NotificationSettingsModal.test shape and also
// records the props it was given, so a test can call the dialog's
// `canDismiss` the way the real layout does on Close / backdrop / swipe.
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: (props: {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    children: React.ReactNode;
    onSave?: () => Promise<void>;
    canDismiss?: () => Promise<boolean>;
  }) => {
    Object.assign(layoutProps, props);
    const { isOpen, onClose, title, children, onSave } = props;
    return isOpen ? (
      <div data-testid="modal" data-title={title}>
        {onSave && (
          <button data-testid="save-button" onClick={() => void onSave()}>
            Save
          </button>
        )}
        <button data-testid="close-button" onClick={onClose}>
          Close
        </button>
        {children}
      </div>
    ) : null;
  },
}));

// The repo's one discard confirm, asked through the context (the
// ThemeCreateDialog.test idiom): resolves "discard" unless a test says otherwise.
vi.mock('@/core/contexts/DiscardDialogContext', () => ({
  useConfirmDiscard: () => mockAskDiscard,
}));

// The network boundary: the report POST.
vi.mock('@/services/api/entities/ErrorReportApiService', () => ({
  errorReportApi: { report: mockReport },
}));

// The toast presenter `useApiRequest` talks to (the hook's own test idiom).
// `boundToastMessage` stays real: the R5 test uses it to prove its fixture.
vi.mock('@/core/hooks/useAppToast', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/core/hooks/useAppToast')>();
  return {
    ...actual,
    useAppToast: () => ({
      guardOffline: mockGuardOffline,
      presentSuccess: mockPresentSuccess,
      presentApiError: mockPresentApiError,
      presentVersionConflict: vi.fn(),
    }),
  };
});

// The two singletons `useApiRequest` imports that reach Firebase/SSE; this
// plain POST never touches them (no SSE confirmation, no optimistic update).
vi.mock('@/services/sse/MutationConfirmationTracker', () => ({
  mutationConfirmationTracker: {
    trackMutation: vi.fn(),
    armTimeout: vi.fn(),
    cancelTracking: vi.fn(),
  },
}));
vi.mock('@/services/api/EntityStateStore', () => ({
  EntityStateStore: { getInstance: () => ({ rollbackOptimistic: vi.fn() }) },
}));

// The store stays REAL; `markErrorReported` is wrapped so the test can count
// calls while the real function still sets `reportedAt`.
vi.mock('../store/errorLog.store', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../store/errorLog.store')>();
  mockMarkErrorReported.mockImplementation(actual.markErrorReported);
  return { ...actual, markErrorReported: mockMarkErrorReported };
});

import ErrorLogDetailModal, { ERROR_NOTE_LABEL } from './ErrorLogDetailModal';

/**
 * 300+ characters with a quoted name and a short sentence around it: exactly
 * the shape `boundToastMessage` shortens (it bounds the NAME, never the
 * sentence), so the toast showed an ellipsis where the dialog shows it all.
 */
const LONG_MESSAGE = `The budget "${'Household and holiday planning budget for the whole family '.repeat(5).trim()}" could not be created.`;

function buildEntry(overrides: Partial<ErrorLogEntry> = {}): ErrorLogEntry {
  return {
    id: 'entry-1',
    at: new Date(Date.now() - 2 * 60_000).toISOString(),
    message: 'Server error. Please try again later.',
    name: 'SERVER_ERROR',
    detail: null,
    url: 'https://app.example/tracker/budgets',
    reportedAt: null,
    ...overrides,
  };
}

/**
 * What the notifications panel does: hand the dialog the PINNED entry object
 * (not a lookup by id on every render). The dialog reads the live store itself
 * for `reportedAt`, so once the store marks the entry reported the label flips,
 * and once the log evicts the entry the dialog still stands.
 */
const PinnedModal: React.FC<{ entry: ErrorLogEntry }> = ({ entry }) => (
  <ErrorLogDetailModal isOpen onClose={vi.fn()} entry={entry} />
);

/** The store's current copy of an entry (what the panel's rows render). */
const liveCopy = (id: string) =>
  getErrorLogSnapshot().find((candidate) => candidate.id === id);

/**
 * The Ionic web components are hydrated in this test environment (the Stencil
 * runtime defines `ion-button` / `ion-textarea`), so a boolean or number prop
 * lands as a PROPERTY on the host synchronously and is reflected to an
 * attribute only after Stencil's asynchronous render. The assertions read the
 * property, which is the state the component acts on.
 */
type HydratedControl = HTMLElement & {
  disabled?: boolean;
  maxlength?: number;
  value?: string | null;
};
const reportButton = () =>
  screen.getByTestId('error-log-report-button') as HydratedControl;
const noteField = () =>
  document.querySelector('ion-textarea') as HydratedControl;
const typeNote = (value: string) =>
  fireEvent(noteField(), new CustomEvent('ionInput', { detail: { value } }));

describe('ErrorLogDetailModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGuardOffline.mockReturnValue(false);
    mockReport.mockResolvedValue(undefined);
    mockAskDiscard.mockResolvedValue(true);
    _resetErrorLogForTesting();
  });

  afterEach(() => {
    _resetErrorLogForTesting();
  });

  it('renders nothing while closed', () => {
    render(
      <ErrorLogDetailModal isOpen={false} onClose={vi.fn()} entry={null} />,
    );
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it('R5: shows the FULL message, including what the toast cut', () => {
    expect(LONG_MESSAGE.length).toBeGreaterThanOrEqual(300);
    // The toast would have shortened this message; the dialog must not.
    expect(boundToastMessage(LONG_MESSAGE)).not.toBe(LONG_MESSAGE);

    render(
      <ErrorLogDetailModal
        isOpen
        onClose={vi.fn()}
        entry={buildEntry({ message: LONG_MESSAGE })}
      />,
    );
    expect(screen.getByTestId('modal')).toHaveAttribute(
      'data-title',
      'Error details',
    );
    expect(screen.getByTestId('error-log-detail-message')).toHaveTextContent(
      LONG_MESSAGE,
    );
  });

  it('renders the time ago and the exact time', () => {
    const at = '2026-08-23T14:05:00.000Z';
    vi.useFakeTimers({ now: new Date(at).getTime() + 2 * 60_000 });
    try {
      render(
        <ErrorLogDetailModal
          isOpen
          onClose={vi.fn()}
          entry={buildEntry({ at })}
        />,
      );
      const time = screen.getByText(/2 minutes ago/).textContent ?? '';
      // "2 minutes ago (Aug 23, 2026, 2:05 PM)": the wall-clock hour depends
      // on the test machine's zone; the date parts and the minutes do not.
      expect(time).toMatch(/^2 minutes ago \(Aug 2[34], 2026, .*:05 [AP]M\)$/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('omits the Details block when the entry has no detail', () => {
    render(
      <ErrorLogDetailModal
        isOpen
        onClose={vi.fn()}
        entry={buildEntry({ detail: null })}
      />,
    );
    expect(screen.queryByText('Details')).toBeNull();
    expect(screen.queryByTestId('error-log-detail-detail')).toBeNull();
  });

  it('renders the Details block with the detail text when present', () => {
    const detail =
      'SERVER_ERROR\nHTTP 500\nTypeError: boom\n    at save (x.ts:1)';
    render(
      <ErrorLogDetailModal
        isOpen
        onClose={vi.fn()}
        entry={buildEntry({ detail })}
      />,
    );
    expect(screen.getByText('Details')).toBeInTheDocument();
    expect(screen.getByTestId('error-log-detail-detail')).toHaveTextContent(
      'TypeError: boom',
    );
    expect(screen.getByTestId('error-log-detail-detail').textContent).toBe(
      detail,
    );
  });

  it('renders the note field and an enabled Report Error button', () => {
    const { container } = render(
      <ErrorLogDetailModal isOpen onClose={vi.fn()} entry={buildEntry()} />,
    );
    const textarea = container.querySelector('ion-textarea');
    expect(textarea).not.toBeNull();
    expect(textarea).toHaveAttribute('aria-label', ERROR_NOTE_LABEL);
    expect((textarea as HydratedControl).maxlength).toBe(2000);
    expect(screen.getByText(ERROR_NOTE_LABEL)).toBeInTheDocument();
    const button = reportButton();
    expect(button.tagName.toLowerCase()).toBe('ion-button');
    expect(button).toHaveTextContent('Report Error');
    expect(button.disabled).toBe(false);
  });

  it('keeps showing the last entry while the parent clears it for the dismiss animation', () => {
    const entry = buildEntry({ message: 'Keep me on screen' });
    const { rerender } = render(
      <ErrorLogDetailModal isOpen onClose={vi.fn()} entry={entry} />,
    );
    expect(screen.getByText('Keep me on screen')).toBeInTheDocument();
    // The panel drops its selection (entry -> null) but the modal is still
    // animating out (the stub keeps rendering while isOpen): no blank flash.
    rerender(<ErrorLogDetailModal isOpen onClose={vi.fn()} entry={null} />);
    expect(screen.getByText('Keep me on screen')).toBeInTheDocument();
  });

  it('shows a newly selected entry, never the remembered one, once a new entry arrives', () => {
    const first = buildEntry({ id: 'a', message: 'First' });
    const { rerender } = render(
      <ErrorLogDetailModal isOpen onClose={vi.fn()} entry={first} />,
    );
    rerender(
      <ErrorLogDetailModal isOpen={false} onClose={vi.fn()} entry={null} />,
    );
    rerender(
      <ErrorLogDetailModal
        isOpen
        onClose={vi.fn()}
        entry={buildEntry({ id: 'b', message: 'Second' })}
      />,
    );
    expect(screen.getByText('Second')).toBeInTheDocument();
    expect(screen.queryByText('First')).toBeNull();
  });

  it('follows the entry when it is replaced (for example once marked reported)', () => {
    const entry = buildEntry({ message: 'First' });
    const { rerender } = render(
      <ErrorLogDetailModal isOpen onClose={vi.fn()} entry={entry} />,
    );
    rerender(
      <ErrorLogDetailModal
        isOpen
        onClose={vi.fn()}
        entry={{ ...entry, message: 'Second' }}
      />,
    );
    expect(screen.getByText('Second')).toBeInTheDocument();
    expect(screen.queryByText('First')).toBeNull();
  });

  it('renders an already-reported entry with the button disabled and labelled "Reported <time ago>"', () => {
    render(
      <ErrorLogDetailModal
        isOpen
        onClose={vi.fn()}
        entry={buildEntry({
          reportedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
        })}
      />,
    );
    const button = reportButton();
    expect(button.disabled).toBe(true);
    expect(button).toHaveTextContent('Reported 3 minutes ago');
    expect(noteField().disabled).toBe(true);
  });

  describe('reporting (R6, R7)', () => {
    it('R6: Report Error sends the entry and the typed note, marks it reported once, then shows "Reported" disabled', async () => {
      const entry = recordError({
        message: 'Server error. Please try again later.',
        name: 'SERVER_ERROR',
        detail: 'SERVER_ERROR\nHTTP 500',
      });
      render(<PinnedModal entry={entry} />);

      typeNote('I was saving a budget');
      fireEvent.click(reportButton());

      await waitFor(() => expect(mockReport).toHaveBeenCalledTimes(1));
      const [sentEntry, sentNote, sentOpts] = mockReport.mock.calls[0];
      expect(sentEntry).toEqual(entry);
      expect(sentNote).toBe('I was saving a budget');
      // A plain POST: the hook hands the service no correlation id (none is
      // generated without SSE confirmation or an optimistic update); the
      // client fills the gap itself.
      expect(sentOpts).toEqual({ correlationId: undefined, optimistic: false });

      await waitFor(() =>
        expect(reportButton()).toHaveTextContent(/^Reported /),
      );
      expect(mockMarkErrorReported).toHaveBeenCalledTimes(1);
      expect(mockMarkErrorReported).toHaveBeenCalledWith(entry.id);
      expect(liveCopy(entry.id)?.reportedAt).not.toBeNull();
      expect(reportButton().disabled).toBe(true);
      expect(reportButton()).toHaveTextContent(
        'Reported less than a minute ago',
      );
      expect(noteField().disabled).toBe(true);
      expect(mockPresentSuccess).toHaveBeenCalledWith('Error reported');
      expect(mockPresentApiError).not.toHaveBeenCalled();
    });

    it('R6: an empty note is sent as an empty string (the payload builder turns it into null)', async () => {
      const entry = recordError({
        message: 'Boom',
        name: 'Error',
        detail: null,
      });
      render(<PinnedModal entry={entry} />);

      fireEvent.click(reportButton());

      await waitFor(() => expect(mockReport).toHaveBeenCalledTimes(1));
      expect(mockReport.mock.calls[0][1]).toBe('');
    });

    it('R7: two rapid presses make exactly one call, and the button is disabled while in flight', async () => {
      const entry = recordError({
        message: 'Boom',
        name: 'Error',
        detail: null,
      });
      let finish: () => void = () => {};
      mockReport.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      );
      render(<PinnedModal entry={entry} />);

      fireEvent.click(reportButton());
      fireEvent.click(reportButton());

      await waitFor(() =>
        expect(reportButton()).toHaveTextContent('Reporting...'),
      );
      expect(reportButton().disabled).toBe(true);
      // A third press while in flight is also ignored (the ref, not the
      // disabled state, is the guard: a synthetic click on the host still
      // reaches the handler).
      fireEvent.click(reportButton());
      expect(mockReport).toHaveBeenCalledTimes(1);

      finish();
      await waitFor(() =>
        expect(reportButton()).toHaveTextContent(/^Reported /),
      );
      expect(mockReport).toHaveBeenCalledTimes(1);
      expect(mockMarkErrorReported).toHaveBeenCalledTimes(1);
      expect(reportButton().disabled).toBe(true);

      // Once reported, a press does nothing at all.
      fireEvent.click(reportButton());
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mockReport).toHaveBeenCalledTimes(1);
    });

    it('a failed report leaves the button enabled and the entry unreported, and a retry succeeds', async () => {
      const entry = recordError({
        message: 'Boom',
        name: 'Error',
        detail: null,
      });
      mockReport.mockRejectedValueOnce(new Error('Server error'));
      render(<PinnedModal entry={entry} />);

      typeNote('first try');
      fireEvent.click(reportButton());

      await waitFor(() => expect(mockPresentApiError).toHaveBeenCalledTimes(1));
      expect(mockPresentApiError).toHaveBeenCalledWith(
        expect.any(Error),
        'report error',
      );
      await waitFor(() => expect(reportButton().disabled).toBe(false));
      expect(reportButton()).toHaveTextContent('Report Error');
      expect(mockMarkErrorReported).not.toHaveBeenCalled();
      expect(liveCopy(entry.id)?.reportedAt).toBeNull();
      expect(mockPresentSuccess).not.toHaveBeenCalled();
      // The note survives the failure for the retry.
      expect(noteField().disabled).toBe(false);
      expect(noteField().value).toBe('first try');

      fireEvent.click(reportButton());
      await waitFor(() => expect(mockReport).toHaveBeenCalledTimes(2));
      expect(mockReport.mock.calls[1][1]).toBe('first try');
      await waitFor(() =>
        expect(reportButton()).toHaveTextContent(/^Reported /),
      );
      expect(mockMarkErrorReported).toHaveBeenCalledTimes(1);
    });

    it('offline: no request is made and the entry stays unreported', async () => {
      mockGuardOffline.mockReturnValue(true);
      const entry = recordError({
        message: 'Boom',
        name: 'Error',
        detail: null,
      });
      render(<PinnedModal entry={entry} />);

      fireEvent.click(reportButton());

      await waitFor(() => expect(reportButton().disabled).toBe(false));
      expect(mockReport).not.toHaveBeenCalled();
      expect(mockMarkErrorReported).not.toHaveBeenCalled();
      expect(reportButton()).toHaveTextContent('Report Error');
    });

    it('the note and in-flight state belong to the entry: a different entry starts fresh', async () => {
      const first = recordError({
        message: 'First',
        name: 'Error',
        detail: null,
      });
      const second = recordError({
        message: 'Second',
        name: 'Error',
        detail: null,
      });
      const { rerender } = render(<PinnedModal entry={first} />);
      typeNote('about the first');
      expect(noteField().value).toBe('about the first');

      rerender(<PinnedModal entry={second} />);
      expect(screen.getByText('Second')).toBeInTheDocument();
      expect(noteField().value ?? '').toBe('');

      fireEvent.click(reportButton());
      await waitFor(() => expect(mockReport).toHaveBeenCalledTimes(1));
      expect(mockReport.mock.calls[0][0]).toEqual(second);
      expect(mockReport.mock.calls[0][1]).toBe('');
    });
  });

  describe('pinned entry: eviction from the bounded log (R1-4 / R2-6)', () => {
    /** Fill the log past the open entry so the store trims it away. */
    const recordUntilEvicted = (id: string): void => {
      act(() => {
        for (let i = 0; i < ERROR_LOG_MAX; i += 1) {
          recordError({
            message: `Later error ${i + 1}`,
            name: 'Error',
            detail: null,
          });
        }
      });
      expect(liveCopy(id)).toBeUndefined();
    };

    it('a 26th recorded error that evicts the open entry leaves the dialog open with the note intact, and Report Error still works on it', async () => {
      const oldest = recordError({
        message: 'The very first error',
        name: 'SERVER_ERROR',
        detail: 'SERVER_ERROR\nHTTP 500',
      });
      render(<PinnedModal entry={oldest} />);
      typeNote('I was saving a budget');

      // 25 more: the log is full and the open entry is gone from the store.
      recordUntilEvicted(oldest.id);
      expect(getErrorLogSnapshot()).toHaveLength(ERROR_LOG_MAX);

      // The dialog still shows the pinned entry and keeps the typed note.
      expect(screen.getByTestId('error-log-detail-message')).toHaveTextContent(
        'The very first error',
      );
      expect(noteField().value).toBe('I was saving a budget');
      expect(reportButton().disabled).toBe(false);
      expect(reportButton()).toHaveTextContent('Report Error');

      // Reporting the evicted entry posts the pinned entry and the note...
      fireEvent.click(reportButton());
      await waitFor(() => expect(mockReport).toHaveBeenCalledTimes(1));
      expect(mockReport.mock.calls[0][0]).toEqual(oldest);
      expect(mockReport.mock.calls[0][1]).toBe('I was saving a budget');

      // ...and `markErrorReported` on the evicted id is a no-op, so the
      // dialog's own outcome carries the "Reported" state.
      await waitFor(() =>
        expect(reportButton()).toHaveTextContent(
          'Reported less than a minute ago',
        ),
      );
      expect(mockMarkErrorReported).toHaveBeenCalledWith(oldest.id);
      expect(liveCopy(oldest.id)).toBeUndefined();
      expect(reportButton().disabled).toBe(true);
      expect(noteField().disabled).toBe(true);
      expect(mockPresentSuccess).toHaveBeenCalledWith('Error reported');

      // A press after success is ignored (the guard reads the dialog's outcome).
      fireEvent.click(reportButton());
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mockReport).toHaveBeenCalledTimes(1);
    });

    it('the failure toast of a failed report can itself evict the open entry: the note survives and the retry succeeds', async () => {
      // Fill the log so the NEXT recorded error evicts the oldest entry.
      const oldest = recordError({
        message: 'Boom',
        name: 'Error',
        detail: null,
      });
      act(() => {
        for (let i = 0; i < ERROR_LOG_MAX - 1; i += 1) {
          recordError({
            message: `Filler ${i + 1}`,
            name: 'Error',
            detail: null,
          });
        }
      });
      expect(getErrorLogSnapshot()).toHaveLength(ERROR_LOG_MAX);
      expect(liveCopy(oldest.id)).toBeDefined();
      // The real `presentApiError` records a danger toast; mimic that here.
      mockPresentApiError.mockImplementationOnce(() => {
        recordError({
          message: 'Failed to report error: Server error',
          name: 'SERVER_ERROR',
          detail: null,
        });
      });
      mockReport.mockRejectedValueOnce(new Error('Server error'));
      render(<PinnedModal entry={oldest} />);

      typeNote('first try');
      fireEvent.click(reportButton());

      await waitFor(() => expect(mockPresentApiError).toHaveBeenCalledTimes(1));
      // The failure toast evicted the open entry from the store...
      expect(liveCopy(oldest.id)).toBeUndefined();
      // ...and the dialog neither closed nor lost the note.
      await waitFor(() => expect(reportButton().disabled).toBe(false));
      expect(screen.getByTestId('error-log-detail-message')).toHaveTextContent(
        'Boom',
      );
      expect(noteField().value).toBe('first try');

      fireEvent.click(reportButton());
      await waitFor(() => expect(mockReport).toHaveBeenCalledTimes(2));
      expect(mockReport.mock.calls[1][0]).toEqual(oldest);
      expect(mockReport.mock.calls[1][1]).toBe('first try');
      await waitFor(() =>
        expect(reportButton()).toHaveTextContent(/^Reported /),
      );
    });

    it('reads "Reported" from the live store entry while the log still holds it (the label flips when the store marks it)', async () => {
      const entry = recordError({
        message: 'Boom',
        name: 'Error',
        detail: null,
      });
      render(<PinnedModal entry={entry} />);
      expect(reportButton()).toHaveTextContent('Report Error');

      // Marked reported from outside the dialog (the store is the authority
      // while the entry is live): the pinned copy still says unreported.
      act(() => {
        markErrorReported(entry.id);
      });
      expect(entry.reportedAt).toBeNull();
      await waitFor(() =>
        expect(reportButton()).toHaveTextContent(/^Reported /),
      );
      expect(reportButton().disabled).toBe(true);
    });
  });

  describe('discard guard (R2-3)', () => {
    it('canDismiss resolves true with an empty note, without asking', async () => {
      render(
        <ErrorLogDetailModal isOpen onClose={vi.fn()} entry={buildEntry()} />,
      );
      await expect(layoutProps.canDismiss!()).resolves.toBe(true);
      expect(mockAskDiscard).not.toHaveBeenCalled();
    });

    it('routes through the discard confirm with a typed, unsent note: "keep editing" keeps the dialog, "discard" lets it close', async () => {
      render(
        <ErrorLogDetailModal isOpen onClose={vi.fn()} entry={buildEntry()} />,
      );
      typeNote('half a thought');

      mockAskDiscard.mockResolvedValueOnce(false);
      await expect(layoutProps.canDismiss!()).resolves.toBe(false);
      expect(mockAskDiscard).toHaveBeenCalledTimes(1);
      // The note is still there for the person who chose to keep editing.
      expect(noteField().value).toBe('half a thought');

      // A whitespace-only note is not a note: dismisses without asking.
      typeNote('   ');
      await expect(layoutProps.canDismiss!()).resolves.toBe(true);
      expect(mockAskDiscard).toHaveBeenCalledTimes(1);

      typeNote('half a thought');
      await expect(layoutProps.canDismiss!()).resolves.toBe(true);
      expect(mockAskDiscard).toHaveBeenCalledTimes(2);
    });

    it('dismisses freely once the entry is reported, even with a note typed', async () => {
      const entry = recordError({
        message: 'Boom',
        name: 'Error',
        detail: null,
      });
      render(<PinnedModal entry={entry} />);
      typeNote('what I was doing');
      fireEvent.click(reportButton());
      await waitFor(() =>
        expect(reportButton()).toHaveTextContent(/^Reported /),
      );

      await expect(layoutProps.canDismiss!()).resolves.toBe(true);
      expect(mockAskDiscard).not.toHaveBeenCalled();
    });

    it('dismisses freely for an entry opened already reported', async () => {
      render(
        <ErrorLogDetailModal
          isOpen
          onClose={vi.fn()}
          entry={buildEntry({ reportedAt: new Date().toISOString() })}
        />,
      );
      await expect(layoutProps.canDismiss!()).resolves.toBe(true);
      expect(mockAskDiscard).not.toHaveBeenCalled();
    });
  });
});
