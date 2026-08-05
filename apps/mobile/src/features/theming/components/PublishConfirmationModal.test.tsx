import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

/**
 * Unit tests for PublishConfirmationModal
 *
 * Tests the icon count validation for publishing icon sets:
 * - Icon sets must have at least 20 icons to be published
 * - Themes don't require icon count validation
 * - Username is required before publishing
 */

const { mockIsPremium } = vi.hoisted(() => ({ mockIsPremium: vi.fn() }));

// Mock Firebase modules before any imports that might use it
vi.mock('firebase/app', () => ({
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({
    currentUser: null,
    onAuthStateChanged: vi.fn(),
  })),
  // firebase-config runs `new GoogleAuthProvider()`, and this file's import
  // chain now reaches it (via SubscriptionView -> fetchWithAuth). Vitest
  // constructs the implementation itself, so an arrow function throws "is not
  // a constructor"; the mock has to be genuinely constructible.
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
  connectAuthEmulator: vi.fn(),
}));

vi.mock('firebase/storage', () => ({
  getStorage: vi.fn(() => ({})),
}));

// Mock dependencies
vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick, disabled, color }: any) => (
    <button onClick={onClick} disabled={disabled} data-color={color}>
      {children}
    </button>
  ),
  IonList: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children, className }: any) => (
    <span className={className}>{children}</span>
  ),
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonSpinner: () => <span data-testid="spinner">Loading...</span>,
}));

vi.mock('@/core/components/Icon', () => ({
  Icon: ({ ionIcon, src, icon }: any) => (
    <span data-testid="icon" data-icon={ionIcon || src || icon} />
  ),
}));

vi.mock('@capacitor/browser', () => ({
  Browser: {
    open: vi.fn(),
  },
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, onClose, title, children }: any) =>
    isOpen ? (
      <div data-testid="modal" data-title={title}>
        <button onClick={onClose} data-testid="close-button">
          Close
        </button>
        {children}
      </div>
    ) : null,
}));

vi.mock('@/core/features/user-account/components/ProfileEditModal', () => ({
  ProfileEditModal: ({ isOpen }: any) =>
    isOpen ? <div data-testid="profile-edit-modal">Profile Edit</div> : null,
}));

// Community Publishing is premium-gated, and that branch comes first, so the
// username and icon-count states are only reachable for a premium user.
vi.mock('@/core/features/subscription/services/SubscriptionService', () => ({
  subscriptionService: { isPremium: mockIsPremium },
}));
vi.mock('@/core/features/subscription/components/SubscriptionView', () => ({
  SubscriptionView: () => <div>subscription-view</div>,
}));

vi.mock('@/core/features/user-account/hooks/useCurrentUserProfile', () => ({
  useCurrentUserProfile: vi.fn(() => ({
    profile: { username: 'testuser' },
    hasUsername: true,
    updateProfile: vi.fn(),
  })),
}));

// Import after mocks
import { useCurrentUserProfile } from '@/core/features/user-account/hooks/useCurrentUserProfile';
import { PublishConfirmationModal } from './PublishConfirmationModal';

describe('PublishConfirmationModal', () => {
  const defaultProps = {
    isOpen: true,
    onDismiss: vi.fn(),
    resourceType: 'icon set' as const,
    resourceName: 'Test Icon Set',
    onPublish: vi.fn(),
    username: 'testuser',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockIsPremium.mockReturnValue(true);
    // Reset the mock to return a username
    vi.mocked(useCurrentUserProfile).mockReturnValue({
      profile: { username: 'testuser' } as any,
      hasUsername: true,
      updateProfile: vi.fn(),
      loading: false,
      error: null,
      refresh: vi.fn(),
    });
  });

  describe('Premium gate', () => {
    it('offers to upgrade instead of publishing when the user is not premium', () => {
      mockIsPremium.mockReturnValue(false);

      render(<PublishConfirmationModal {...defaultProps} iconCount={50} />);

      expect(screen.getByText('subscription-view')).toBeInTheDocument();
      expect(screen.queryByText('Publish Permanently')).not.toBeInTheDocument();
    });

    it('gates themes too, not just icon sets', () => {
      mockIsPremium.mockReturnValue(false);

      render(
        <PublishConfirmationModal {...defaultProps} resourceType="theme" />,
      );

      expect(screen.getByText('subscription-view')).toBeInTheDocument();
      expect(
        screen.queryByText('This Cannot Be Undone'),
      ).not.toBeInTheDocument();
    });

    it('takes priority over the username prompt', () => {
      mockIsPremium.mockReturnValue(false);
      vi.mocked(useCurrentUserProfile).mockReturnValue({
        profile: null,
        hasUsername: false,
        updateProfile: vi.fn(),
        loading: false,
        error: null,
        refresh: vi.fn(),
      });

      render(<PublishConfirmationModal {...defaultProps} username={null} />);

      expect(screen.getByText('subscription-view')).toBeInTheDocument();
      expect(screen.queryByText('Username Required')).not.toBeInTheDocument();
    });

    it('shows the publish confirmation for a premium user', () => {
      render(<PublishConfirmationModal {...defaultProps} iconCount={50} />);

      expect(screen.queryByText('subscription-view')).not.toBeInTheDocument();
      expect(screen.getByText('Publish Permanently')).toBeInTheDocument();
    });
  });

  describe('Icon count validation for icon sets', () => {
    it('should show "More Icons Needed" when icon count is less than 20', () => {
      render(<PublishConfirmationModal {...defaultProps} iconCount={5} />);

      expect(screen.getByText('More Icons Needed')).toBeInTheDocument();
      expect(screen.getByText('5 of 20 icons')).toBeInTheDocument();
      expect(screen.getByText(/Add 15 more icons to/)).toBeInTheDocument();
    });

    it('should show singular "icon" when only 1 more is needed', () => {
      render(<PublishConfirmationModal {...defaultProps} iconCount={19} />);

      expect(screen.getByText('More Icons Needed')).toBeInTheDocument();
      expect(screen.getByText('19 of 20 icons')).toBeInTheDocument();
      expect(screen.getByText(/Add 1 more icon to/)).toBeInTheDocument();
    });

    it('should show "More Icons Needed" when icon count is 0', () => {
      render(<PublishConfirmationModal {...defaultProps} iconCount={0} />);

      expect(screen.getByText('More Icons Needed')).toBeInTheDocument();
      expect(screen.getByText('0 of 20 icons')).toBeInTheDocument();
      expect(screen.getByText(/Add 20 more icons to/)).toBeInTheDocument();
    });

    it('should show normal publish confirmation when icon count is exactly 20', () => {
      render(<PublishConfirmationModal {...defaultProps} iconCount={20} />);

      expect(screen.queryByText('More Icons Needed')).not.toBeInTheDocument();
      expect(screen.getByText('This Cannot Be Undone')).toBeInTheDocument();
      expect(screen.getByText('Publish Permanently')).toBeInTheDocument();
    });

    it('should show normal publish confirmation when icon count is greater than 20', () => {
      render(<PublishConfirmationModal {...defaultProps} iconCount={50} />);

      expect(screen.queryByText('More Icons Needed')).not.toBeInTheDocument();
      expect(screen.getByText('This Cannot Be Undone')).toBeInTheDocument();
      expect(screen.getByText('Publish Permanently')).toBeInTheDocument();
    });

    it('should show normal publish confirmation when iconCount is undefined (backwards compatibility)', () => {
      render(<PublishConfirmationModal {...defaultProps} />);

      expect(screen.queryByText('More Icons Needed')).not.toBeInTheDocument();
      expect(screen.getByText('This Cannot Be Undone')).toBeInTheDocument();
    });
  });

  describe('Themes do not require icon count validation', () => {
    it('should show normal publish confirmation for themes regardless of icon count', () => {
      render(
        <PublishConfirmationModal
          {...defaultProps}
          resourceType="theme"
          resourceName="Test Theme"
          iconCount={5}
        />,
      );

      expect(screen.queryByText('More Icons Needed')).not.toBeInTheDocument();
      expect(screen.getByText('This Cannot Be Undone')).toBeInTheDocument();
    });
  });

  describe('Username validation takes priority', () => {
    beforeEach(() => {
      // Mock no username
      vi.mocked(useCurrentUserProfile).mockReturnValue({
        profile: null,
        hasUsername: false,
        updateProfile: vi.fn(),
        loading: false,
        error: null,
        refresh: vi.fn(),
      });
    });

    it('should show username required message even if icon count is low', () => {
      render(
        <PublishConfirmationModal
          {...defaultProps}
          username={null}
          iconCount={5}
        />,
      );

      expect(screen.getByText('Username Required')).toBeInTheDocument();
      expect(screen.queryByText('More Icons Needed')).not.toBeInTheDocument();
    });

    it('should show Edit Profile button when username is not set', () => {
      render(
        <PublishConfirmationModal
          {...defaultProps}
          username={null}
          iconCount={5}
        />,
      );

      expect(screen.getByText('Edit Profile')).toBeInTheDocument();
    });
  });

  describe('Modal closed state', () => {
    it('should not render anything when isOpen is false', () => {
      render(
        <PublishConfirmationModal
          {...defaultProps}
          isOpen={false}
          iconCount={5}
        />,
      );

      expect(screen.queryByTestId('modal')).not.toBeInTheDocument();
    });
  });

  describe('Resource name in messages', () => {
    it('should display the icon set name in the insufficient icons message', () => {
      render(
        <PublishConfirmationModal
          {...defaultProps}
          resourceName="My Custom Icons"
          iconCount={10}
        />,
      );

      expect(screen.getByText(/My Custom Icons/)).toBeInTheDocument();
    });
  });
});
