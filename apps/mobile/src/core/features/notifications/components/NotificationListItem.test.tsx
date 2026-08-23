/**
 * NotificationListItem render tests: the compact desktop row's title, the
 * unread dot, the shared "time ago" text (the one helper in
 * notificationPresentation.ts, "Just now" for an unparseable timestamp) and
 * the select callback.
 */

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type { Notification } from '@my-eb-app/shared/schemas';
import NotificationListItem from './NotificationListItem';

function buildNotification(
  overrides: Partial<Notification> = {},
): Notification {
  return {
    id: 'n-1',
    userId: 'user-1',
    type: 'budget_updated',
    data: {
      budgetId: 'budget-1',
      budgetName: 'Family Budget',
      editorUsername: 'sam',
    },
    createdAt: new Date(Date.now() - 3 * 60_000).toISOString(),
    readAt: null,
    actionedAt: null,
    responseAction: null,
    ...overrides,
  } as Notification;
}

describe('NotificationListItem', () => {
  it('renders the title, the unread dot, the description and the time ago', () => {
    render(
      <NotificationListItem
        notification={buildNotification()}
        isSelected={false}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText('Budget Updated')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Unread' })).toBeInTheDocument();
    expect(
      screen.getByText('"Family Budget" was updated by sam'),
    ).toBeInTheDocument();
    expect(screen.getByText('3 minutes ago')).toBeInTheDocument();
  });

  it('renders "Just now" for an unparseable timestamp and no dot once read', () => {
    render(
      <NotificationListItem
        notification={buildNotification({
          createdAt: 'not-a-date',
          readAt: new Date().toISOString(),
        })}
        isSelected
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText('Just now')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Unread' })).toBeNull();
  });

  it('calls onSelect with the notification id when tapped', () => {
    const onSelect = vi.fn();
    render(
      <NotificationListItem
        notification={buildNotification({ id: 'n-9' })}
        isSelected={false}
        onSelect={onSelect}
      />,
    );
    fireEvent.click(screen.getByText('Budget Updated'));
    expect(onSelect).toHaveBeenCalledWith('n-9');
  });
});
