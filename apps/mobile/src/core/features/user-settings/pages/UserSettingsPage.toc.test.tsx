/**
 * UserSettingsPage table-of-contents test
 *
 * Invariant: every settings card rendered in the content column has a
 * matching entry in the left navigation (settings-toc), in the same order.
 * The Notifications card once rendered without a nav entry; this test pins
 * the two lists together so they cannot drift apart again.
 */
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import React from 'react';

const { mockNotificationApi, mockNavigate, betaFeature } = vi.hoisted(() => ({
  mockNotificationApi: {
    getBlockedUsers: vi.fn().mockResolvedValue([]),
    unblockUser: vi.fn(),
  },
  mockNavigate: vi.fn(),
  betaFeature: { current: false },
}));

vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

vi.mock('@/core/hooks/useBetaFeature', () => ({
  useBetaFeature: () => betaFeature.current,
}));

vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({ isDark: false, toggleTheme: vi.fn() }),
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ settings: { tz: 'UTC' }, refreshSettings: vi.fn() }),
}));

vi.mock('@/core/features/user-account/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock('@/core/features/user-account/repositories/ApiUserRepository', () => ({
  ApiUserRepository: class {
    updateSettings = vi.fn();
  },
}));

vi.mock('@/core/hooks/useFontSize', () => ({
  useFontSize: () => ({
    fontSize: 100,
    setFontSize: vi.fn(),
    isLoading: false,
  }),
}));

vi.mock('@/core/contexts/DateFormatContext', () => ({
  useDateFormatContext: () => ({
    dateFormat: 'short',
    setDateFormat: vi.fn(),
    isLoading: false,
  }),
}));

vi.mock('@/services/api/entities/NotificationApiService', () => ({
  notificationApi: mockNotificationApi,
}));

vi.mock(
  '@/core/features/notifications/components/NotificationSettingsModal',
  () => ({ default: () => null }),
);

vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: { clearAll: vi.fn() },
}));

vi.mock('@/features/plaid', () => ({
  ConnectedBanksSettings: () => null,
  usePlaidAccess: () => ({ canUsePlaid: false }),
  usePlaidAccounts: () => ({ items: [], loading: false, refresh: vi.fn() }),
  usePlaidLink: () => ({ openLink: vi.fn(), loading: false }),
}));

vi.mock('@/features/receipts/sharing/ReceiptShareSettings', () => ({
  default: () => null,
}));

vi.mock('@/core/components/AppHeader/AppHeader', () => ({
  default: () => null,
}));

vi.mock('@/core/components/Icon', () => ({
  Icon: () => null,
}));

vi.mock('@/core/components/IconButton/IconButton', () => ({
  IconButton: () => null,
}));

vi.mock('@/core/components/EBToggle', () => ({
  EBToggle: () => null,
}));

import { UserSettingsPage } from './UserSettingsPage';
import { ROUTES } from '@/core/features/app/Routes';
import { SUPPORT_STRINGS } from '@/core/features/support/supportStrings';

beforeEach(() => {
  mockNavigate.mockReset();
  betaFeature.current = false;
});

function sectionIds(container: HTMLElement): (string | null)[] {
  return Array.from(
    container.querySelectorAll('.settings-toc button[data-section-id]'),
  ).map((el) => el.getAttribute('data-section-id'));
}

describe('UserSettingsPage table of contents', () => {
  it('lists every rendered settings card, in card order', () => {
    const { container } = render(<UserSettingsPage />);

    const tocSectionIds = Array.from(
      container.querySelectorAll('.settings-toc button[data-section-id]'),
    ).map((el) => el.getAttribute('data-section-id'));

    const cardIds = Array.from(container.querySelectorAll('ion-card[id]')).map(
      (el) => el.getAttribute('id'),
    );

    expect(tocSectionIds.length).toBeGreaterThan(0);
    expect(tocSectionIds).toEqual(cardIds);
  });

  it('keeps the two lists together with the support card on (A2, R8)', () => {
    betaFeature.current = true;
    const { container } = render(<UserSettingsPage />);

    const cardIds = Array.from(container.querySelectorAll('ion-card[id]')).map(
      (el) => el.getAttribute('id'),
    );
    expect(cardIds).toContain('support');
    expect(sectionIds(container)).toEqual(cardIds);
  });
});

describe('the Support & Feedback settings card (A2, R8)', () => {
  it('is absent while the support flag is off', () => {
    const { container } = render(<UserSettingsPage />);
    expect(container.querySelector('ion-card#support')).toBeNull();
    expect(sectionIds(container)).not.toContain('support');
  });

  it('navigates to the list rather than opening the modal', () => {
    betaFeature.current = true;
    const { getByTestId, getByText } = render(<UserSettingsPage />);

    expect(getByText(SUPPORT_STRINGS.settingsCard.description)).toBeTruthy();
    getByTestId('settings-open-support').click();
    expect(mockNavigate).toHaveBeenCalledWith(ROUTES.USER_SUPPORT);
  });
});
