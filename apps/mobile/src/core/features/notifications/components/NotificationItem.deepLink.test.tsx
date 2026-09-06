/**
 * The notification row's tap behaviour (support modal A2, R11 / S9).
 *
 * A `support_reply` row is the only way into a thread from the bell panel, so
 * the tap must do three things in order: mark the row read, close the panel
 * (it is a modal over the app - navigating under it leaves the destination
 * hidden), and navigate to that ticket's thread. Every other type keeps the
 * behaviour it has always had: mark read, stay put.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import type { Notification } from '@my-eb-app/shared/schemas';

const { mockNavigate, mockClosePanel, mockMarkAsRead } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockClosePanel: vi.fn(),
  mockMarkAsRead: vi.fn(),
}));

vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

vi.mock('../contexts/NotificationContext', () => ({
  useNotifications: () => ({
    closePanel: mockClosePanel,
    applyAppUpdate: vi.fn(),
  }),
}));

import NotificationItem from './NotificationItem';
import { supportTicketPath, ROUTES } from '@/core/features/app/Routes';

const TICKET_ID = '44444444-4444-4444-8444-444444444444';

function buildNotification(
  overrides: Partial<Notification> & Pick<Notification, 'type' | 'data'>,
): Notification {
  return {
    id: 'n-1',
    userId: 'u-1',
    createdAt: new Date().toISOString(),
    readAt: null,
    actionedAt: null,
    responseAction: null,
    ...overrides,
  } as Notification;
}

function renderRow(notification: Notification) {
  render(
    <NotificationItem
      notification={notification}
      onRespond={vi.fn()}
      onMarkAsRead={mockMarkAsRead}
    />,
  );
  return document.querySelector('ion-item') as HTMLElement;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('a support reply row', () => {
  it('marks it read, closes the panel and opens the thread', () => {
    const row = renderRow(
      buildNotification({
        type: 'support_reply',
        data: { ticketId: TICKET_ID },
      }),
    );

    fireEvent.click(row);

    expect(mockMarkAsRead).toHaveBeenCalledWith('n-1');
    expect(mockClosePanel).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith(supportTicketPath(TICKET_ID));
  });

  it('still opens the thread when the row was already read', () => {
    const row = renderRow(
      buildNotification({
        type: 'support_reply',
        data: { ticketId: TICKET_ID },
        readAt: new Date().toISOString(),
      }),
    );

    fireEvent.click(row);

    expect(mockMarkAsRead).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith(supportTicketPath(TICKET_ID));
  });

  it('falls back to the list when the payload carries no ticket id', () => {
    const row = renderRow(
      buildNotification({ type: 'support_reply', data: {} }),
    );

    fireEvent.click(row);

    expect(mockNavigate).toHaveBeenCalledWith(ROUTES.USER_SUPPORT);
  });

  it('renders the row as tappable', () => {
    // Ionic is hydrated here, so a boolean prop lands as a property on the
    // host and is reflected to an attribute only after an async render.
    const row = renderRow(
      buildNotification({
        type: 'support_reply',
        data: { ticketId: TICKET_ID },
      }),
    ) as HTMLElement & { button?: boolean };
    expect(row.button).toBe(true);
  });
});

describe('every other row', () => {
  it('marks read without navigating or closing the panel', () => {
    const row = renderRow(
      buildNotification({
        type: 'budget_updated',
        data: { budgetId: 'b-1', budgetName: 'Family' },
      }),
    );

    fireEvent.click(row);

    expect(mockMarkAsRead).toHaveBeenCalledWith('n-1');
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockClosePanel).not.toHaveBeenCalled();
  });

  it('leaves an actionable row alone: its buttons own the tap', () => {
    const row = renderRow(
      buildNotification({
        type: 'budget_invite',
        data: { budgetId: 'b-1', budgetName: 'Family', inviteId: 'i-1' },
      }),
    );

    fireEvent.click(row);

    expect(mockMarkAsRead).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
