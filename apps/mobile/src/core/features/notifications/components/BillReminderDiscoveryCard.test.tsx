import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';

const { mockGet, mockSet, mockUseNotifications } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockSet: vi.fn(),
  mockUseNotifications: vi.fn(),
}));

vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: { get: mockGet, set: mockSet },
}));

vi.mock('../contexts/NotificationContext', () => ({
  useNotifications: mockUseNotifications,
}));

import BillReminderDiscoveryCard, {
  BILL_REMINDER_CARD_DISMISSED_KEY,
} from './BillReminderDiscoveryCard';

describe('BillReminderDiscoveryCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockResolvedValue(null);
    mockSet.mockResolvedValue(undefined);
    mockUseNotifications.mockReturnValue({ prefs: null });
  });

  it('shows the card when never dismissed and push is off', async () => {
    const { findByText } = render(
      <BillReminderDiscoveryCard onOpenSettings={vi.fn()} />,
    );
    expect(
      await findByText('Get a reminder before bills are due'),
    ).toBeInTheDocument();
  });

  it('stays hidden when previously dismissed', async () => {
    mockGet.mockResolvedValue('true');
    const { queryByText } = render(
      <BillReminderDiscoveryCard onOpenSettings={vi.fn()} />,
    );
    await waitFor(() => {
      expect(mockGet).toHaveBeenCalledWith(BILL_REMINDER_CARD_DISMISSED_KEY);
    });
    expect(
      queryByText('Get a reminder before bills are due'),
    ).not.toBeInTheDocument();
  });

  it('stays hidden when push is already enabled', async () => {
    mockUseNotifications.mockReturnValue({
      prefs: {
        pushEnabled: true,
        types: {},
        digestFrequency: 'daily',
        digestWeekday: 1,
        includePastDue: false,
        deliveryHour: 9,
      },
    });
    const { queryByText } = render(
      <BillReminderDiscoveryCard onOpenSettings={vi.fn()} />,
    );
    await waitFor(() => {
      expect(mockGet).toHaveBeenCalled();
    });
    expect(
      queryByText('Get a reminder before bills are due'),
    ).not.toBeInTheDocument();
  });

  it('opens settings and persists dismissal on the call-to-action tap', async () => {
    const onOpenSettings = vi.fn();
    const { findByText } = render(
      <BillReminderDiscoveryCard onOpenSettings={onOpenSettings} />,
    );

    fireEvent.click(await findByText('Set up reminders'));

    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(mockSet).toHaveBeenCalledWith(
      BILL_REMINDER_CARD_DISMISSED_KEY,
      'true',
    );
  });

  it('dismisses without opening settings via the close button', async () => {
    const onOpenSettings = vi.fn();
    const { findByLabelText, queryByText } = render(
      <BillReminderDiscoveryCard onOpenSettings={onOpenSettings} />,
    );

    fireEvent.click(await findByLabelText('Dismiss'));

    expect(onOpenSettings).not.toHaveBeenCalled();
    expect(mockSet).toHaveBeenCalledWith(
      BILL_REMINDER_CARD_DISMISSED_KEY,
      'true',
    );
    expect(
      queryByText('Get a reminder before bills are due'),
    ).not.toBeInTheDocument();
  });
});
