/**
 * NotificationDetail render tests: the placeholder when nothing is selected,
 * and the heading with the shared "time ago" text (the one helper in
 * notificationPresentation.ts, "Just now" for an unparseable timestamp).
 */

import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import type { Notification } from '@my-eb-app/shared/schemas';

vi.mock('../contexts/NotificationContext', () => ({
  useNotifications: () => ({ applyAppUpdate: vi.fn() }),
}));

import NotificationDetail from './NotificationDetail';

function buildNotification(
  overrides: Partial<Notification> = {},
): Notification {
  return {
    id: 'n-1',
    userId: 'user-1',
    type: 'access_changed',
    data: {
      budgetId: 'budget-1',
      budgetName: 'Family Budget',
      oldPermission: 'view',
      newPermission: 'edit',
    },
    createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    readAt: null,
    actionedAt: null,
    responseAction: null,
    ...overrides,
  } as Notification;
}

describe('NotificationDetail', () => {
  it('renders the placeholder when nothing is selected', () => {
    render(<NotificationDetail notification={null} onRespond={vi.fn()} />);
    expect(
      screen.getByText('Select a notification to see its details.'),
    ).toBeInTheDocument();
  });

  it('renders the title, the description and the time ago', () => {
    render(
      <NotificationDetail
        notification={buildNotification()}
        onRespond={vi.fn()}
      />,
    );
    expect(screen.getByText('Access Changed')).toBeInTheDocument();
    expect(screen.getByText('5 minutes ago')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Your access to "Family Budget" changed: View Only to Can Edit',
      ),
    ).toBeInTheDocument();
  });

  it('renders "Just now" for an unparseable timestamp', () => {
    render(
      <NotificationDetail
        notification={buildNotification({ createdAt: 'not-a-date' })}
        onRespond={vi.fn()}
      />,
    );
    expect(screen.getByText('Just now')).toBeInTheDocument();
  });
});
