/**
 * NotificationsPage load status (bug batch R017, D-148).
 *
 * The page reads the context's one load status, exactly like the bell's
 * panel: the spinner only while loading; after a failed load the error with a
 * Retry ("Try again") that refetches, never the spinner and never the "No
 * notifications" empty state; after a successful retry the list or the empty
 * state. The context itself (derivation, retry-on-open, sign-out) is covered
 * in NotificationContext.test.tsx.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type { Notification } from '@my-eb-app/shared/schemas';
import type { NotificationLoadStatus } from '../contexts/NotificationContext';

const { mockUseNotifications, mockUseBulkInviteActions } = vi.hoisted(() => ({
  mockUseNotifications: vi.fn(),
  mockUseBulkInviteActions: vi.fn(),
}));

vi.mock('../contexts/NotificationContext', () => ({
  useNotifications: mockUseNotifications,
}));

vi.mock('../hooks/useBulkInviteActions', () => ({
  useBulkInviteActions: mockUseBulkInviteActions,
}));

// Narrow viewport: the single-column list (the split is a layout concern).
vi.mock('@/core/hooks/useResponsiveBreakpoint', () => ({
  useResponsiveBreakpoint: () => true,
}));

vi.mock('@/core/components/AppHeader/AppHeader', () => ({
  default: ({ featureName }: { featureName?: string }) => (
    <div data-testid="header" data-feature={featureName} />
  ),
}));

// Neither sub-surface takes part in the load status.
vi.mock('../components/NotificationSettingsModal', () => ({
  default: () => null,
}));
vi.mock('../components/BillReminderDiscoveryCard', () => ({
  default: () => null,
}));
vi.mock('../components/NotificationItem', () => ({
  default: ({ notification }: { notification: Notification }) => (
    <div data-testid="notification-row">{notification.id}</div>
  ),
}));

import NotificationsPage from './NotificationsPage';

const LOAD_ERROR = 'Notifications could not load. Try again.';

const ROW: Notification = {
  id: 'n-1',
  type: 'system',
  data: { title: 'Hi', message: 'There' },
  createdAt: '2026-09-26T12:00:00.000Z',
  readAt: null,
  actionedAt: null,
  responseAction: null,
};

function mockContext(state: {
  notifications: Notification[] | null;
  loadStatus: NotificationLoadStatus;
  notificationError?: string | null;
}) {
  const value = {
    ...state,
    notificationError: state.notificationError ?? null,
    unreadCount: 0,
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
    respondToInvite: vi.fn(),
    refreshNotifications: vi.fn().mockResolvedValue(undefined),
  };
  mockUseNotifications.mockReturnValue(value);
  return value;
}

describe('NotificationsPage load status (R017)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseBulkInviteActions.mockReturnValue({
      pendingInvites: [],
      isBulkLoading: false,
      handleAcceptAll: vi.fn(),
      handleDeclineAll: vi.fn(),
    });
  });

  it('shows the spinner only while loading', () => {
    mockContext({ notifications: null, loadStatus: 'loading' });
    render(<NotificationsPage />);
    expect(screen.getByText('Loading notifications...')).toBeInTheDocument();
    expect(screen.queryByTestId('notification-load-error')).toBeNull();
    expect(screen.queryByText('No notifications')).toBeNull();
  });

  it('on error shows the message and a Retry, with no spinner and no empty state', () => {
    mockContext({
      notifications: null,
      loadStatus: 'error',
      notificationError: LOAD_ERROR,
    });
    render(<NotificationsPage />);
    const error = screen.getByTestId('notification-load-error');
    expect(error).toHaveTextContent('Notifications unavailable');
    expect(error).toHaveTextContent(LOAD_ERROR);
    expect(screen.queryByText('Loading notifications...')).toBeNull();
    expect(screen.queryByText('No notifications')).toBeNull();
  });

  it('Retry refetches through the context', () => {
    const context = mockContext({
      notifications: null,
      loadStatus: 'error',
      notificationError: LOAD_ERROR,
    });
    render(<NotificationsPage />);
    fireEvent.click(screen.getByText('Try again'));
    expect(context.refreshNotifications).toHaveBeenCalledTimes(1);
  });

  it('after a successful retry shows the list, or the empty state for none', () => {
    mockContext({
      notifications: null,
      loadStatus: 'error',
      notificationError: LOAD_ERROR,
    });
    const { rerender } = render(<NotificationsPage />);

    mockContext({ notifications: [ROW], loadStatus: 'ready' });
    rerender(<NotificationsPage />);
    expect(screen.queryByTestId('notification-load-error')).toBeNull();
    expect(screen.getByTestId('notification-row')).toHaveTextContent('n-1');

    mockContext({ notifications: [], loadStatus: 'ready' });
    rerender(<NotificationsPage />);
    expect(screen.queryByTestId('notification-load-error')).toBeNull();
    expect(screen.getByText('No notifications')).toBeInTheDocument();
  });
});
