import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';
import { NOTIFICATION_CHANNEL_DEFAULTS } from '@my-eb-app/shared';

const {
  mockUpdatePrefs,
  mockEnablePush,
  mockUseNotifications,
  mockUsePushToken,
  mockUsePWAInstall,
  mockPresentError,
} = vi.hoisted(() => ({
  mockUpdatePrefs: vi.fn(),
  mockEnablePush: vi.fn(),
  mockUseNotifications: vi.fn(),
  mockUsePushToken: vi.fn(),
  mockUsePWAInstall: vi.fn(),
  mockPresentError: vi.fn(),
}));

vi.mock('../contexts/NotificationContext', () => ({
  useNotifications: mockUseNotifications,
}));

vi.mock('../hooks/usePushToken', () => ({
  usePushToken: mockUsePushToken,
}));

vi.mock('@/core/hooks/usePWAInstall', () => ({
  usePWAInstall: mockUsePWAInstall,
}));

vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentError: mockPresentError }),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({
    isOpen,
    onClose,
    title,
    children,
    onSave,
  }: {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    children: React.ReactNode;
    onSave: () => Promise<void>;
  }) =>
    isOpen ? (
      <div data-testid="modal" data-title={title}>
        <button data-testid="save-button" onClick={() => void onSave()}>
          Save
        </button>
        <button data-testid="close-button" onClick={onClose}>
          Close
        </button>
        {children}
      </div>
    ) : null,
}));

vi.mock('@/core/components/EBToggle', () => ({
  EBToggle: ({
    checked,
    disabled,
    onIonChange,
    'aria-label': ariaLabel,
  }: {
    checked: boolean;
    disabled?: boolean;
    onIonChange?: (e: { detail: { checked: boolean } }) => void;
    'aria-label'?: string;
  }) => (
    <input
      type="checkbox"
      aria-label={ariaLabel ?? 'toggle'}
      checked={checked}
      disabled={disabled}
      onChange={(e) => onIonChange?.({ detail: { checked: e.target.checked } })}
    />
  ),
}));

import NotificationSettingsModal, {
  ALERT_TYPE_DISPLAY_ORDER,
} from './NotificationSettingsModal';

const defaultPrefs = {
  pushEnabled: false,
  types: {},
  digestFrequency: 'daily' as const,
  digestWeekday: 1,
  includePastDue: false,
  deliveryHour: 9,
};

function mockPushToken(
  overrides: Partial<{
    permission: string;
    pushSupported: boolean | null;
    isEnabling: boolean;
  }> = {},
) {
  mockUsePushToken.mockReturnValue({
    permission: 'default',
    pushSupported: true,
    isEnabling: false,
    enablePush: mockEnablePush,
    disablePushOnThisDevice: vi.fn(),
    ...overrides,
  });
}

describe('NotificationSettingsModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseNotifications.mockReturnValue({
      prefs: defaultPrefs,
      updatePrefs: mockUpdatePrefs,
    });
    mockPushToken();
    mockUsePWAInstall.mockReturnValue({
      platform: 'desktop',
      isInstalled: false,
      canShowInstall: true,
      canPromptInstall: false,
      promptInstall: vi.fn(),
    });
    mockUpdatePrefs.mockResolvedValue(defaultPrefs);
  });

  it('hides the push options and shows a not-available note when push is unsupported', () => {
    mockPushToken({ pushSupported: false });
    const { getByText, queryByText, queryAllByText } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );

    expect(getByText('Not available on this device')).toBeInTheDocument();
    // The enable toggle and the per-type push rows are gone.
    expect(queryByText('Enable on this device')).not.toBeInTheDocument();
    expect(queryAllByText('Also send a push notification')).toHaveLength(0);
  });

  it('renders per-type alert rows from the channel matrix', () => {
    const { getByText, getByLabelText } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );

    expect(getByText('Budget invitations')).toBeInTheDocument();
    expect(getByText('Bank reconnection needed')).toBeInTheDocument();
    expect(getByText('Bank access expiring')).toBeInTheDocument();
    expect(getByText('Bank connection restored')).toBeInTheDocument();

    // Matrix defaults: in-app toggles on.
    expect(getByLabelText('Budget invitations: in-app alert')).toBeChecked();
  });

  it('renders the alert type rows in the specified display order', () => {
    const { getAllByRole } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );

    const typeTitles = new Set([
      'Bill reminders',
      'Budget invitations',
      'Bank reconnection needed',
      'Bank access expiring',
      'Bank connection restored',
    ]);
    const renderedTitles = getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent)
      .filter((text): text is string => !!text && typeTitles.has(text));

    expect(renderedTitles).toEqual([
      'Bill reminders',
      'Budget invitations',
      'Bank reconnection needed',
      'Bank access expiring',
      'Bank connection restored',
    ]);
  });

  it('display order covers exactly the channel matrix types (parity guard)', () => {
    // Adding a type to the matrix without placing it here must fail CI
    // instead of silently dropping the row from the dialog.
    const matrixTypes = Object.keys(NOTIFICATION_CHANNEL_DEFAULTS).sort();
    expect([...ALERT_TYPE_DISPLAY_ORDER].sort()).toEqual(matrixTypes);
    expect(new Set(ALERT_TYPE_DISPLAY_ORDER).size).toBe(
      ALERT_TYPE_DISPLAY_ORDER.length,
    );
  });

  it('does not render a push toggle for toast-only types (connection restored)', () => {
    const { queryByLabelText, getByLabelText } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );
    expect(
      getByLabelText('Budget invitations: push notification'),
    ).toBeInTheDocument();
    expect(
      queryByLabelText('Bank connection restored: push notification'),
    ).not.toBeInTheDocument();
  });

  it('requests the OS permission from the master toggle gesture', async () => {
    mockEnablePush.mockResolvedValue('granted-and-registered');
    const { getByLabelText } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );

    fireEvent.click(getByLabelText('toggle'));

    await waitFor(() => {
      expect(mockEnablePush).toHaveBeenCalledTimes(1);
    });
    expect(mockPresentError).not.toHaveBeenCalled();
  });

  it('shows an error toast when enabling push fails', async () => {
    mockEnablePush.mockResolvedValue('failed');
    const { getByLabelText } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );

    fireEvent.click(getByLabelText('toggle'));

    await waitFor(() => {
      expect(mockPresentError).toHaveBeenCalledWith(
        "Couldn't turn on notifications on this device",
      );
    });
    expect(getByLabelText('toggle')).not.toBeChecked();
  });

  it('shows no toast when the user declines the OS prompt', async () => {
    mockEnablePush.mockResolvedValue('declined');
    const { getByLabelText } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );

    fireEvent.click(getByLabelText('toggle'));

    await waitFor(() => {
      expect(mockEnablePush).toHaveBeenCalledTimes(1);
    });
    expect(mockPresentError).not.toHaveBeenCalled();
    expect(getByLabelText('toggle')).not.toBeChecked();
  });

  it('shows the blocked callout with a help link when permission is denied', () => {
    mockPushToken({ permission: 'denied' });
    const { getByTestId, getByRole, getByLabelText } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );

    const callout = getByTestId('blocked-callout');
    expect(callout).toHaveClass('notification-blocked-callout');
    expect(callout.querySelector('ion-icon')).not.toBeNull();
    expect(callout.textContent).toContain(
      'Notifications are blocked for this site.',
    );

    const link = getByRole('link', { name: 'Learn more' });
    expect(link).toHaveAttribute(
      'href',
      'https://eb.app/learn/troubleshooting/#im-not-receiving-push-notifications',
    );

    expect(getByLabelText('toggle')).toBeDisabled();
  });

  it('clears the callout and flips the toggle on when permission becomes granted', () => {
    mockPushToken({ permission: 'denied' });
    const onClose = vi.fn();
    const { rerender, queryByTestId, getByLabelText } = render(
      <NotificationSettingsModal isOpen onClose={onClose} />,
    );
    expect(queryByTestId('blocked-callout')).toBeInTheDocument();
    expect(getByLabelText('toggle')).not.toBeChecked();

    // The user unblocks the site and returns; the hook reports granted live.
    mockPushToken({ permission: 'granted' });
    rerender(<NotificationSettingsModal isOpen onClose={onClose} />);

    expect(queryByTestId('blocked-callout')).not.toBeInTheDocument();
    expect(getByLabelText('toggle')).toBeChecked();
  });

  it('shows Add to Home Screen guidance instead of the toggle on iOS browser tabs', () => {
    mockUsePWAInstall.mockReturnValue({
      platform: 'ios',
      isInstalled: false,
      canShowInstall: true,
      canPromptInstall: false,
      promptInstall: vi.fn(),
    });
    const { getByText, queryByLabelText } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );

    expect(getByText('Add to Home Screen first')).toBeInTheDocument();
    expect(queryByLabelText('toggle')).not.toBeInTheDocument();
  });

  it('persists the draft via updatePrefs on save and closes', async () => {
    const onClose = vi.fn();
    const { getByLabelText, getByTestId } = render(
      <NotificationSettingsModal isOpen onClose={onClose} />,
    );

    // Mute the budget invite toast.
    fireEvent.click(getByLabelText('Budget invitations: in-app alert'));
    fireEvent.click(getByTestId('save-button'));

    await waitFor(() => {
      expect(mockUpdatePrefs).toHaveBeenCalledWith({
        pushEnabled: false,
        types: { budget_invite: { inApp: false } },
        digestFrequency: 'daily',
        digestWeekday: 1,
        includePastDue: false,
        deliveryHour: 9,
      });
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('disables per-type push toggles until push is active', () => {
    const { getByLabelText } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );
    expect(
      getByLabelText('Budget invitations: push notification'),
    ).toBeDisabled();
  });
});
