import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';

const {
  mockUpdatePrefs,
  mockEnablePush,
  mockUseNotifications,
  mockUsePushToken,
  mockUsePWAInstall,
} = vi.hoisted(() => ({
  mockUpdatePrefs: vi.fn(),
  mockEnablePush: vi.fn(),
  mockUseNotifications: vi.fn(),
  mockUsePushToken: vi.fn(),
  mockUsePWAInstall: vi.fn(),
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

import NotificationSettingsModal from './NotificationSettingsModal';

const defaultPrefs = {
  pushEnabled: false,
  types: {},
  billLeadDays: 3,
  deliveryHour: 9,
};

describe('NotificationSettingsModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseNotifications.mockReturnValue({
      prefs: defaultPrefs,
      updatePrefs: mockUpdatePrefs,
    });
    mockUsePushToken.mockReturnValue({
      permission: 'default',
      isEnabling: false,
      enablePush: mockEnablePush,
      disablePushOnThisDevice: vi.fn(),
    });
    mockUsePWAInstall.mockReturnValue({
      platform: 'desktop',
      isInstalled: false,
      canShowInstall: true,
      canPromptInstall: false,
      promptInstall: vi.fn(),
    });
    mockUpdatePrefs.mockResolvedValue(defaultPrefs);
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
    mockEnablePush.mockResolvedValue(true);
    const { getByLabelText } = render(
      <NotificationSettingsModal isOpen onClose={vi.fn()} />,
    );

    fireEvent.click(getByLabelText('toggle'));

    await waitFor(() => {
      expect(mockEnablePush).toHaveBeenCalledTimes(1);
    });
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
        billLeadDays: 3,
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
