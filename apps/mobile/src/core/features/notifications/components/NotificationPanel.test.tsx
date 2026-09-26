/**
 * NotificationPanel render tests for the in-app error log section.
 *
 * - R3: with an EMPTY log the panel renders exactly today's sections (the
 *   divider labels are `Unread (n)` and `Earlier`, nothing named Errors), so
 *   a user who has seen no error sees no change; an always-rendered Errors
 *   header fails this.
 * - With recorded errors a third sticky section `Errors (n)` renders AFTER
 *   "Earlier" with one row per entry; with no notifications and one error the
 *   list still renders and the "No notifications yet" empty state is gone;
 *   with neither, the empty state renders as today.
 * - R4: the bell badge reads `unreadCount` only; recording errors never
 *   changes it (the real NotificationBadge over the mocked context).
 * - Tapping a row opens the detail dialog for that entry; closing the panel
 *   drops the selection.
 * - The selected entry is PINNED (R1-4 / R2-6): a 26th recorded error that
 *   evicts the open entry from the bounded log leaves the dialog open with
 *   the typed note, and Report Error still works on it; a CLEARED log
 *   (sign-out, account switch) still closes the dialog.
 *
 * Mocks follow NotificationSettingsModal.test.tsx: `vi.hoisted` mock
 * functions, the NotificationContext mocked, `StandardModalLayout` stubbed to
 * a `data-testid="modal"` div (the stub serves the panel AND the stacked
 * detail dialog, told apart by `data-title`). The error log store is REAL;
 * the report POST and the toast presenter behind the dialog's
 * `useApiRequest` are mocked (the ErrorLogDetailModal.test idiom).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import React from 'react';
import type { Notification } from '@my-eb-app/shared/schemas';
import type { NotificationLoadStatus } from '../contexts/NotificationContext';
import {
  _resetErrorLogForTesting,
  ERROR_LOG_MAX,
  getErrorLogSnapshot,
  recordError,
  setErrorLogUser,
} from '@/core/features/error-logging/store/errorLog.store';

const {
  mockUseNotifications,
  mockUseBulkInviteActions,
  mockReport,
  mockGuardOffline,
} = vi.hoisted(() => ({
  mockUseNotifications: vi.fn(),
  mockUseBulkInviteActions: vi.fn(),
  mockReport: vi.fn(),
  mockGuardOffline: vi.fn(() => false),
}));

// The dialog's network boundary (the report POST) and the toast presenter its
// `useApiRequest` talks to; the store stays real.
vi.mock('@/services/api/entities/ErrorReportApiService', () => ({
  errorReportApi: { report: mockReport },
}));
// The notification row navigates for types with a destination of their own
// (a support reply), so it now uses the router hook; the panel test renders
// outside a Router.
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));

vi.mock('@/core/hooks/useAppToast', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/core/hooks/useAppToast')>();
  return {
    ...actual,
    useAppToast: () => ({
      guardOffline: mockGuardOffline,
      presentSuccess: vi.fn(),
      presentApiError: vi.fn(),
      presentVersionConflict: vi.fn(),
    }),
  };
});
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

vi.mock('../contexts/NotificationContext', () => ({
  useNotifications: mockUseNotifications,
}));

vi.mock('../hooks/useBulkInviteActions', () => ({
  useBulkInviteActions: mockUseBulkInviteActions,
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({
    isOpen,
    onClose,
    title,
    children,
  }: {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    children: React.ReactNode;
  }) =>
    isOpen ? (
      <div data-testid="modal" data-title={title}>
        <button data-testid={`close-${title}`} onClick={onClose}>
          Close
        </button>
        {children}
      </div>
    ) : null,
}));

import NotificationPanel from './NotificationPanel';
import NotificationBadge from './NotificationBadge';

function buildNotification(
  overrides: Partial<Notification> & Pick<Notification, 'id'>,
): Notification {
  return {
    userId: 'user-1',
    type: 'access_changed',
    data: {
      budgetId: 'budget-1',
      budgetName: 'Family Budget',
      oldPermission: 'view',
      newPermission: 'edit',
    },
    createdAt: new Date().toISOString(),
    readAt: null,
    actionedAt: null,
    responseAction: null,
    ...overrides,
  } as Notification;
}

const UNREAD = buildNotification({ id: 'n-unread' });
const READ = buildNotification({
  id: 'n-read',
  readAt: new Date().toISOString(),
});

function mockContext(
  overrides: Partial<{
    notifications: Notification[] | null;
    unreadCount: number;
    isPanelOpen: boolean;
    loadStatus: NotificationLoadStatus;
    notificationError: string | null;
  }> = {},
) {
  const notifications =
    overrides.notifications === undefined
      ? [UNREAD, READ]
      : overrides.notifications;
  const value = {
    notifications,
    // The real context derives this from the list and the error; tests that
    // pin the error state pass it explicitly.
    loadStatus: notifications === null ? 'loading' : 'ready',
    notificationError: null,
    refreshNotifications: vi.fn().mockResolvedValue(undefined),
    unreadCount: 1,
    isPanelOpen: true,
    shouldAnimateBadge: false,
    openPanel: vi.fn(),
    closePanel: vi.fn(),
    clearBadgeAnimation: vi.fn(),
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
    respondToInvite: vi.fn(),
    applyAppUpdate: vi.fn(),
    ...overrides,
  };
  mockUseNotifications.mockReturnValue(value);
  return value;
}

/** The section header labels, in DOM order. */
function dividerLabels(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('ion-item-divider')).map(
    (el) => el.textContent?.trim() ?? '',
  );
}

function recordErrors(count: number): void {
  act(() => {
    for (let i = 0; i < count; i++) {
      recordError({
        message: `Recorded error ${i + 1}`,
        name: 'Error',
        detail: null,
      });
    }
  });
}

describe('NotificationPanel error log section', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGuardOffline.mockReturnValue(false);
    mockReport.mockResolvedValue(undefined);
    _resetErrorLogForTesting();
    mockUseBulkInviteActions.mockReturnValue({
      pendingInvites: [],
      isBulkLoading: false,
      handleAcceptAll: vi.fn(),
      handleDeclineAll: vi.fn(),
    });
  });

  it("R3: with an empty log the sections are exactly today's and nothing is named Errors", () => {
    mockContext();
    const { container } = render(<NotificationPanel />);
    expect(dividerLabels(container)).toEqual(['Unread (1)', 'Earlier']);
    expect(screen.queryByText(/Errors/)).toBeNull();
    expect(screen.queryByTestId('error-log-item')).toBeNull();
  });

  it('renders a third "Errors (n)" section after Earlier with one row per entry', () => {
    mockContext();
    recordErrors(3);
    const { container } = render(<NotificationPanel />);
    expect(dividerLabels(container)).toEqual([
      'Unread (1)',
      'Earlier',
      'Errors (3)',
    ]);
    expect(screen.getAllByTestId('error-log-item')).toHaveLength(3);
    // Newest first, as the store keeps them.
    expect(screen.getAllByTestId('error-log-item')[0]).toHaveTextContent(
      'Recorded error 3',
    );
  });

  it('renders the Errors section and no empty state with zero notifications and one error', () => {
    mockContext({ notifications: [], unreadCount: 0 });
    recordErrors(1);
    const { container } = render(<NotificationPanel />);
    expect(dividerLabels(container)).toEqual(['Errors (1)']);
    expect(screen.queryByText('No notifications yet')).toBeNull();
    expect(screen.getAllByTestId('error-log-item')).toHaveLength(1);
  });

  it('renders the empty state as today with zero notifications and zero errors', () => {
    mockContext({ notifications: [], unreadCount: 0 });
    const { container } = render(<NotificationPanel />);
    expect(screen.getByText('No notifications yet')).toBeInTheDocument();
    expect(container.querySelector('ion-list')).toBeNull();
  });

  it('renders the Errors section while notifications are still loading', () => {
    mockContext({ notifications: null, unreadCount: 0 });
    recordErrors(2);
    const { container } = render(<NotificationPanel />);
    expect(screen.getByText('Loading notifications...')).toBeInTheDocument();
    expect(dividerLabels(container)).toEqual(['Errors (2)']);
  });

  it('re-renders as errors are recorded while the panel is open', () => {
    mockContext();
    const { container } = render(<NotificationPanel />);
    expect(dividerLabels(container)).toEqual(['Unread (1)', 'Earlier']);
    recordErrors(1);
    expect(dividerLabels(container)).toEqual([
      'Unread (1)',
      'Earlier',
      'Errors (1)',
    ]);
  });

  it('R4: the bell badge keeps reading unreadCount; recorded errors never change it', () => {
    mockContext({ unreadCount: 2 });
    render(
      <>
        <NotificationBadge />
        <NotificationPanel />
      </>,
    );
    const bell = screen.getByRole('button', { name: 'Notifications' });
    expect(bell).toHaveTextContent('2');
    recordErrors(5);
    expect(bell).toHaveTextContent('2');
    expect(screen.getByText('Errors (5)')).toBeInTheDocument();
    expect(bell).not.toHaveTextContent('5');
    expect(bell).not.toHaveTextContent('7');
  });

  it('opens the detail dialog for the tapped row and closes it again', () => {
    mockContext();
    act(() => {
      recordError({ message: 'Older error', name: 'Error', detail: null });
      recordError({ message: 'Newest error', name: 'Error', detail: null });
    });
    render(<NotificationPanel />);
    // Only the panel's modal is open.
    expect(screen.getAllByTestId('modal')).toHaveLength(1);

    const rows = screen.getAllByTestId('error-log-item');
    fireEvent.click(rows[1]); // "Older error"
    const modals = screen.getAllByTestId('modal');
    expect(modals).toHaveLength(2);
    const detail = modals.find(
      (m) => m.getAttribute('data-title') === 'Error details',
    );
    expect(detail).toBeDefined();
    expect(screen.getByTestId('error-log-detail-message')).toHaveTextContent(
      'Older error',
    );

    fireEvent.click(screen.getByTestId('close-Error details'));
    expect(screen.getAllByTestId('modal')).toHaveLength(1);
    expect(screen.queryByTestId('error-log-detail-message')).toBeNull();
  });

  it('drops the selection when the panel closes', () => {
    mockContext();
    recordErrors(1);
    const { rerender } = render(<NotificationPanel />);
    fireEvent.click(screen.getByTestId('error-log-item'));
    expect(screen.getByTestId('error-log-detail-message')).toBeInTheDocument();

    mockContext({ isPanelOpen: false });
    rerender(<NotificationPanel />);
    expect(screen.queryByTestId('modal')).toBeNull();

    mockContext({ isPanelOpen: true });
    rerender(<NotificationPanel />);
    // The panel is back; the detail dialog is not.
    expect(screen.getAllByTestId('modal')).toHaveLength(1);
    expect(screen.queryByTestId('error-log-detail-message')).toBeNull();
  });

  it('pins the open entry: a 26th recorded error that evicts it leaves the dialog open with the note intact, and Report Error still works', async () => {
    mockContext();
    const oldest = recordError({
      message: 'The very first error',
      name: 'SERVER_ERROR',
      detail: null,
    });
    render(<NotificationPanel />);
    fireEvent.click(screen.getByTestId('error-log-item'));
    expect(screen.getByTestId('error-log-detail-message')).toHaveTextContent(
      'The very first error',
    );
    const noteField = () =>
      document.querySelector('ion-textarea') as HTMLElement & {
        value?: string | null;
      };
    fireEvent(
      noteField(),
      new CustomEvent('ionInput', {
        detail: { value: 'I was saving a budget' },
      }),
    );

    // 25 more errors: the log is full, the open entry is gone from the rows.
    recordErrors(ERROR_LOG_MAX);
    expect(getErrorLogSnapshot()).toHaveLength(ERROR_LOG_MAX);
    expect(getErrorLogSnapshot().some((e) => e.id === oldest.id)).toBe(false);
    expect(screen.getByText(`Errors (${ERROR_LOG_MAX})`)).toBeInTheDocument();

    // The dialog is still open on the pinned entry, note intact.
    expect(screen.getAllByTestId('modal')).toHaveLength(2);
    expect(screen.getByTestId('error-log-detail-message')).toHaveTextContent(
      'The very first error',
    );
    expect(noteField().value).toBe('I was saving a budget');

    // Report Error posts the pinned entry and the note, and the dialog shows
    // "Reported" although the store no longer holds the entry.
    fireEvent.click(screen.getByTestId('error-log-report-button'));
    await waitFor(() => expect(mockReport).toHaveBeenCalledTimes(1));
    expect(mockReport.mock.calls[0][0]).toEqual(oldest);
    expect(mockReport.mock.calls[0][1]).toBe('I was saving a budget');
    await waitFor(() =>
      expect(screen.getByTestId('error-log-report-button')).toHaveTextContent(
        /^Reported /,
      ),
    );
    expect(screen.getAllByTestId('modal')).toHaveLength(2);
  });

  it('a cleared log (sign-out or account switch) still closes the dialog', () => {
    mockContext();
    act(() => {
      setErrorLogUser('user-a');
    });
    recordErrors(1);
    render(<NotificationPanel />);
    fireEvent.click(screen.getByTestId('error-log-item'));
    expect(screen.getByTestId('error-log-detail-message')).toBeInTheDocument();

    act(() => {
      setErrorLogUser('user-b');
    });
    expect(getErrorLogSnapshot()).toHaveLength(0);
    expect(screen.getAllByTestId('modal')).toHaveLength(1);
    expect(screen.queryByTestId('error-log-detail-message')).toBeNull();
  });
});

/**
 * Bug batch R017 (D-148): before a list loads the panel shows the context's
 * one load status. A failed load shows the error with a Retry ("Try again"),
 * never the spinner and never "No notifications yet".
 */
describe('NotificationPanel load status (R017)', () => {
  const LOAD_ERROR = 'Notifications could not load. Try again.';

  beforeEach(() => {
    vi.clearAllMocks();
    _resetErrorLogForTesting();
    mockUseBulkInviteActions.mockReturnValue({
      pendingInvites: [],
      isBulkLoading: false,
      handleAcceptAll: vi.fn(),
      handleDeclineAll: vi.fn(),
    });
  });

  it('shows the spinner only while loading', () => {
    mockContext({ notifications: null, unreadCount: 0 });
    render(<NotificationPanel />);
    expect(screen.getByText('Loading notifications...')).toBeInTheDocument();
    expect(screen.queryByTestId('notification-load-error')).toBeNull();
  });

  it('on error shows the message and a Retry, with no spinner and no empty state', () => {
    mockContext({
      notifications: null,
      unreadCount: 0,
      loadStatus: 'error',
      notificationError: LOAD_ERROR,
    });
    render(<NotificationPanel />);
    const error = screen.getByTestId('notification-load-error');
    expect(error).toHaveTextContent('Notifications unavailable');
    expect(error).toHaveTextContent(LOAD_ERROR);
    expect(screen.getByText('Try again')).toBeInTheDocument();
    expect(screen.queryByText('Loading notifications...')).toBeNull();
    expect(screen.queryByText('No notifications yet')).toBeNull();
  });

  it('Retry refetches through the context', () => {
    const context = mockContext({
      notifications: null,
      unreadCount: 0,
      loadStatus: 'error',
      notificationError: LOAD_ERROR,
    });
    render(<NotificationPanel />);
    fireEvent.click(screen.getByText('Try again'));
    expect(context.refreshNotifications).toHaveBeenCalledTimes(1);
  });

  it('after a successful retry shows the list, or the empty state for none', () => {
    mockContext({
      notifications: null,
      unreadCount: 0,
      loadStatus: 'error',
      notificationError: LOAD_ERROR,
    });
    const { rerender, container } = render(<NotificationPanel />);

    mockContext();
    rerender(<NotificationPanel />);
    expect(screen.queryByTestId('notification-load-error')).toBeNull();
    expect(dividerLabels(container)).toEqual(['Unread (1)', 'Earlier']);

    mockContext({ notifications: [], unreadCount: 0 });
    rerender(<NotificationPanel />);
    expect(screen.queryByTestId('notification-load-error')).toBeNull();
    expect(screen.getByText('No notifications yet')).toBeInTheDocument();
  });

  it('keeps the error log section alongside a load error', () => {
    mockContext({
      notifications: null,
      unreadCount: 0,
      loadStatus: 'error',
      notificationError: LOAD_ERROR,
    });
    recordErrors(1);
    const { container } = render(<NotificationPanel />);
    expect(screen.getByTestId('notification-load-error')).toBeInTheDocument();
    expect(dividerLabels(container)).toEqual(['Errors (1)']);
  });
});
