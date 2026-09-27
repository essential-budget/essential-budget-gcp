/**
 * The dashboard's Notifications card reads the notification context's one
 * load status (bug batch R017, D-148) instead of re-deriving it: it shows the
 * failure with its Retry only when the status is `error`, and a list that
 * loaded stays on screen when a later background refresh fails. The real
 * HomeCard renders; the other cards' data sources are stubbed.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import type { Notification } from '@my-eb-app/shared/schemas';
import type { NotificationLoadStatus } from '@/core/features/notifications/contexts/NotificationContext';

const { mockUseNotifications } = vi.hoisted(() => ({
  mockUseNotifications: vi.fn(),
}));

vi.mock('@/core/features/notifications/contexts/NotificationContext', () => ({
  useNotifications: mockUseNotifications,
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgets: [],
    budgetListState: { status: 'ready', error: null },
    retryBudgetList: vi.fn(),
    isPostgresUserReady: true,
  }),
}));

vi.mock('react-router-dom', () => ({
  useHistory: () => ({ push: vi.fn() }),
}));

vi.mock('@/core/hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => true,
}));

vi.mock('../hooks/useHomeDashboard', () => ({
  useHomeDashboard: () => null,
}));

vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: {
    getBudgetClickDestination: vi.fn().mockResolvedValue('planner'),
  },
}));

vi.mock('@/core/components/AppHeader/AppHeader', () => ({
  default: () => <div data-testid="header" />,
}));
vi.mock('../components/RecentHomeCard', () => ({ default: () => null }));
vi.mock('../components/BudgetClickSettingsModal', () => ({
  default: () => null,
}));

import HomePage from './HomePage';

const LOAD_ERROR = 'Notifications could not load. Try again.';

const ROW: Notification = {
  id: 'n-1',
  type: 'system',
  data: { title: 'Scheduled maintenance', message: 'Tonight' },
  createdAt: '2026-09-26T12:00:00.000Z',
  readAt: null,
  actionedAt: null,
  responseAction: null,
};

function mockContext(state: {
  notifications: Notification[] | null;
  loadStatus: NotificationLoadStatus;
  notificationError: string | null;
}) {
  const value = {
    ...state,
    refreshNotifications: vi.fn().mockResolvedValue(undefined),
  };
  mockUseNotifications.mockReturnValue(value);
  return value;
}

function notificationsCard(): HTMLElement {
  const title = screen.getByText('Notifications', {
    selector: '.card-title-text',
  });
  const card = title.closest('ion-card');
  if (!(card instanceof HTMLElement)) {
    throw new Error('Notifications card not found');
  }
  return card;
}

describe('HomePage Notifications card load status (R017)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the failure with a Retry that refetches when the status is error', () => {
    const context = mockContext({
      notifications: null,
      loadStatus: 'error',
      notificationError: LOAD_ERROR,
    });
    render(<HomePage />);
    const card = within(notificationsCard());
    expect(card.getByTestId('home-card-error')).toHaveTextContent(
      'Notifications unavailable',
    );
    expect(card.getByTestId('home-card-error')).toHaveTextContent(LOAD_ERROR);
    fireEvent.click(card.getByText('Try again'));
    expect(context.refreshNotifications).toHaveBeenCalledTimes(1);
  });

  it('keeps a loaded list when a later refresh failed (status ready)', () => {
    mockContext({
      notifications: [ROW],
      loadStatus: 'ready',
      notificationError: LOAD_ERROR,
    });
    render(<HomePage />);
    const card = within(notificationsCard());
    expect(card.queryByTestId('home-card-error')).toBeNull();
    expect(card.getByText('Scheduled maintenance')).toBeInTheDocument();
  });

  it('shows no error while loading', () => {
    mockContext({
      notifications: null,
      loadStatus: 'loading',
      notificationError: null,
    });
    render(<HomePage />);
    const card = within(notificationsCard());
    expect(card.queryByTestId('home-card-error')).toBeNull();
    expect(card.queryByText('Try again')).toBeNull();
  });
});
