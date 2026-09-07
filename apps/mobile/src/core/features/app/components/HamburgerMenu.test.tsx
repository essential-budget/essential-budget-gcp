/**
 * HamburgerMenu - the main menu popover. Pins the credits-panel wiring added
 * for purchased AI credits (v2 pricing D8): the CreditsDisplay panel receives
 * an onAddAiCreditsClick callback, invoking it opens the AddAiCreditsModal,
 * and closing the modal hides it again (alongside the pre-existing icon
 * credits purchase modal, which must stay independently wired).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  betaFeature: { current: false },
  creditsDisplayProps: null as null | {
    onSubscribeClick: () => void;
    onPurchaseCreditsClick: () => void;
    onAddAiCreditsClick?: () => void;
  },
  addAiCreditsProps: null as null | { isOpen: boolean; onClose: () => void },
  purchaseCreditsProps: null as null | { isOpen: boolean },
}));

vi.mock('@/core/features/user-account/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { email: 'user@example.com', uid: 'fb-uid-1' },
    username: 'user1',
  }),
}));
vi.mock('@/core/config/firebase-config', () => ({ auth: {} }));
vi.mock('firebase/auth', () => ({ signOut: vi.fn() }));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: h.navigate }),
}));
vi.mock('@/core/hooks/useBetaFeature', () => ({
  useBetaFeature: () => h.betaFeature.current,
}));
vi.mock('@/core/hooks/usePWAInstall', () => ({
  usePWAInstall: () => ({
    canShowInstall: false,
    canPromptInstall: false,
    platform: 'desktop',
    promptInstall: vi.fn(),
  }),
}));
vi.mock('@/core/utils/VersionUtils', () => ({
  getCurrentVersion: () => '0.0.0-test',
}));
vi.mock('@/core/components/Icon', () => ({
  Icon: () => <span data-testid="icon" />,
}));
vi.mock('@/core/components/InstallAppModal', () => ({
  InstallAppModal: () => null,
}));
vi.mock(
  '@/core/features/subscription/components/SubscribeToPremiumModal',
  () => ({ SubscribeToPremiumModal: () => null }),
);
vi.mock('@/core/features/subscription/components/CreditsDisplay', () => ({
  CreditsDisplay: (props: never) => {
    h.creditsDisplayProps = props;
    return null;
  },
}));
vi.mock('@/features/credits', () => ({
  PurchaseCreditsModal: (props: { isOpen: boolean }) => {
    h.purchaseCreditsProps = props;
    return props.isOpen ? <div data-testid="icon-credits-modal-open" /> : null;
  },
  AddAiCreditsModal: (props: { isOpen: boolean; onClose: () => void }) => {
    h.addAiCreditsProps = props;
    return props.isOpen ? <div data-testid="ai-credits-modal-open" /> : null;
  },
}));
vi.mock('./HamburgerMenu.scss', () => ({}));

import HamburgerMenu from './HamburgerMenu';
import { ROUTES } from '@/core/features/app/Routes';
import { SUPPORT_STRINGS } from '@/core/features/support/supportStrings';

describe('HamburgerMenu credits wiring (D8)', () => {
  beforeEach(() => {
    h.creditsDisplayProps = null;
    h.addAiCreditsProps = null;
    h.purchaseCreditsProps = null;
    h.navigate.mockReset();
    h.betaFeature.current = false;
  });

  it('passes the Add-500-AI-Credits callback to the credits panel; invoking it opens the modal', () => {
    render(<HamburgerMenu />);

    expect(typeof h.creditsDisplayProps?.onAddAiCreditsClick).toBe('function');
    expect(screen.queryByTestId('ai-credits-modal-open')).toBeNull();

    act(() => h.creditsDisplayProps!.onAddAiCreditsClick!());
    expect(screen.getByTestId('ai-credits-modal-open')).toBeInTheDocument();

    act(() => h.addAiCreditsProps!.onClose());
    expect(screen.queryByTestId('ai-credits-modal-open')).toBeNull();
  });

  it('keeps the icon-credit purchase modal independently wired', () => {
    render(<HamburgerMenu />);

    act(() => h.creditsDisplayProps!.onPurchaseCreditsClick());
    expect(screen.getByTestId('icon-credits-modal-open')).toBeInTheDocument();
    // Opening icon credits never opens the AI pack modal.
    expect(screen.queryByTestId('ai-credits-modal-open')).toBeNull();
  });

  describe('Support & Feedback (A2, R8)', () => {
    it('shows no menu item while the support flag is off', () => {
      h.betaFeature.current = false;
      render(<HamburgerMenu />);
      expect(screen.queryByTestId('menu-support')).toBeNull();
    });

    it('navigates to the list, and closes the menu on the way', () => {
      h.betaFeature.current = true;
      const onDismiss = vi.fn();
      render(<HamburgerMenu onDismiss={onDismiss} />);

      const item = screen.getByTestId('menu-support');
      expect(item).toHaveTextContent(SUPPORT_STRINGS.featureName);

      act(() => {
        item.click();
      });
      expect(onDismiss).toHaveBeenCalledTimes(1);
      expect(h.navigate).toHaveBeenCalledWith(ROUTES.USER_SUPPORT);
    });
  });
});
