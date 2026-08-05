import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';
import { NOTIFICATION_CHANNEL_DEFAULTS } from '@my-eb-app/shared';

const {
  mockUpdatePrefs,
  mockEnablePush,
  mockSetDeviceEnabled,
  mockUseNotifications,
  mockUsePushToken,
  mockUsePWAInstall,
  mockPresentError,
} = vi.hoisted(() => ({
  mockUpdatePrefs: vi.fn(),
  mockEnablePush: vi.fn(),
  mockSetDeviceEnabled: vi.fn(),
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
    onSave?: () => Promise<void>;
  }) =>
    isOpen ? (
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
    deviceEnabled: boolean | null;
  }> = {},
) {
  mockUsePushToken.mockReturnValue({
    permission: 'default',
    pushSupported: true,
    isEnabling: false,
    enablePush: mockEnablePush,
    disablePushOnThisDevice: vi.fn(),
    deviceEnabled: null,
    setDeviceEnabled: mockSetDeviceEnabled,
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
    expect(getByText('Bank connection needs attention')).toBeInTheDocument();
    expect(getByText('Bank connection expiring')).toBeInTheDocument();
    expect(getByText('Bank connections ending')).toBeInTheDocument();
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
      'Bank connection needs attention',
      'Bank connection expiring',
      'Bank connections ending',
      'Bank connection restored',
    ]);
    const renderedTitles = getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent)
      .filter((text): text is string => !!text && typeTitles.has(text));

    expect(renderedTitles).toEqual([
      'Bill reminders',
      'Budget invitations',
      'Bank connection needs attention',
      'Bank connection expiring',
      'Bank connections ending',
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

  it('renders no Save button: every change applies immediately', () => {
    const { queryByTestId } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );
    expect(queryByTestId('save-button')).not.toBeInTheDocument();
  });

  it('persists a type-toggle change immediately as a partial update', async () => {
    const { getByLabelText } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );

    // Mute the budget invite toast.
    fireEvent.click(getByLabelText('Budget invitations: in-app alert'));

    await waitFor(() => {
      // Only the changed field is sent. `pushEnabled` stays deliberately
      // ABSENT (D-017): it is this device's switch, written straight to the
      // token endpoint by the master toggle.
      expect(mockUpdatePrefs).toHaveBeenCalledWith({
        types: { budget_invite: { inApp: false } },
      });
    });
  });

  it('persists a bill-reminder change immediately as a partial update', async () => {
    const { getByLabelText } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );

    fireEvent.click(getByLabelText('Show past-due bills'));

    await waitFor(() => {
      expect(mockUpdatePrefs).toHaveBeenCalledWith({ includePastDue: true });
    });
  });

  it('rolls the controls back and shows an error when a change fails to save', async () => {
    mockUpdatePrefs.mockRejectedValue(new Error('offline'));
    const { getByLabelText } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );

    const toggle = getByLabelText('Budget invitations: in-app alert');
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(mockPresentError).toHaveBeenCalledWith(
        "Couldn't save notification settings",
      );
    });
    // Reverted to the canonical prefs (matrix default: in-app on).
    expect(getByLabelText('Budget invitations: in-app alert')).toBeChecked();
  });

  it('disables per-type push toggles until push is active', () => {
    const { getByLabelText } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );
    expect(
      getByLabelText('Budget invitations: push notification'),
    ).toBeDisabled();
  });

  describe('"Enable on this device" is per device (D-017)', () => {
    it('turning the toggle OFF writes this device only, not the account prefs', async () => {
      mockPushToken({ permission: 'granted', deviceEnabled: true });
      const { getByLabelText } = render(
        <NotificationSettingsModal isOpen onClose={vi.fn()} />,
      );

      fireEvent.click(getByLabelText('toggle'));

      await waitFor(() =>
        expect(mockSetDeviceEnabled).toHaveBeenCalledWith(false),
      );
      // The regression this defect is about: an account-level write here
      // stopped push on every device the user owned.
      expect(mockUpdatePrefs).not.toHaveBeenCalled();
    });

    it('turning the toggle ON registers this device and enables it', async () => {
      mockPushToken({ permission: 'default', deviceEnabled: null });
      mockEnablePush.mockResolvedValue('granted-and-registered');
      const { getByLabelText } = render(
        <NotificationSettingsModal isOpen onClose={vi.fn()} />,
      );

      fireEvent.click(getByLabelText('toggle'));

      await waitFor(() => expect(mockEnablePush).toHaveBeenCalled());
      // Explicit, because a token that was switched off here keeps that state
      // through re-registration; the default only applies to a brand new row.
      await waitFor(() =>
        expect(mockSetDeviceEnabled).toHaveBeenCalledWith(true),
      );
    });

    it('seeds the toggle from THIS device, not the account flag', () => {
      // Account says push is on (another device enabled it); this device is
      // off. The toggle must show this device.
      mockUseNotifications.mockReturnValue({
        prefs: { ...defaultPrefs, pushEnabled: true },
        updatePrefs: mockUpdatePrefs,
      });
      mockPushToken({ permission: 'granted', deviceEnabled: false });

      const { getByLabelText } = render(
        <NotificationSettingsModal isOpen onClose={vi.fn()} />,
      );
      expect(getByLabelText('toggle')).not.toBeChecked();
    });

    it('falls back to the account flag only while the device state is unknown', () => {
      // deviceEnabled === null means the token has not registered yet, which
      // is not the same as off.
      mockUseNotifications.mockReturnValue({
        prefs: { ...defaultPrefs, pushEnabled: true },
        updatePrefs: mockUpdatePrefs,
      });
      mockPushToken({ permission: 'granted', deviceEnabled: null });

      const { getByLabelText } = render(
        <NotificationSettingsModal isOpen onClose={vi.fn()} />,
      );
      expect(getByLabelText('toggle')).toBeChecked();
    });

    it('reverts the toggle and warns when ENABLING the device fails', async () => {
      // Permission was granted and the token registered, but the enable write
      // did not land. The toggle must not claim push is on.
      mockPushToken({ permission: 'default', deviceEnabled: null });
      mockEnablePush.mockResolvedValue('granted-and-registered');
      mockSetDeviceEnabled.mockRejectedValueOnce(new Error('offline'));
      const { getByLabelText } = render(
        <NotificationSettingsModal isOpen onClose={vi.fn()} />,
      );

      fireEvent.click(getByLabelText('toggle'));

      await waitFor(() =>
        expect(mockPresentError).toHaveBeenCalledWith(
          "Couldn't turn on notifications on this device",
        ),
      );
      expect(getByLabelText('toggle')).not.toBeChecked();
    });

    it('reverts the toggle and warns when the device write fails', async () => {
      mockPushToken({ permission: 'granted', deviceEnabled: true });
      mockSetDeviceEnabled.mockRejectedValueOnce(new Error('offline'));
      const { getByLabelText } = render(
        <NotificationSettingsModal isOpen onClose={vi.fn()} />,
      );

      fireEvent.click(getByLabelText('toggle'));

      await waitFor(() => expect(mockPresentError).toHaveBeenCalled());
      expect(getByLabelText('toggle')).toBeChecked();
    });
  });
});
