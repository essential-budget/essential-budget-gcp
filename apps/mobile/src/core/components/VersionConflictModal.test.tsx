import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { VersionConflictModal } from './VersionConflictModal';

// Mock Ionic components
vi.mock('@ionic/react', () => ({
  IonContent: ({ children }: any) => (
    <div data-testid="ion-content">{children}</div>
  ),
  IonText: ({ children, color }: any) => (
    <span data-color={color}>{children}</span>
  ),
  IonButton: ({ children, onClick, disabled, expand, fill, color }: any) => (
    <button
      onClick={onClick}
      disabled={disabled}
      data-expand={expand}
      data-fill={fill}
      data-color={color}
    >
      {children}
    </button>
  ),
  IonIcon: ({ icon }: any) => <span data-icon={icon} />,
}));

// Mock StandardModalLayout to render children directly
vi.mock('./StandardModalLayout', () => ({
  default: ({ children, isOpen, title }: any) =>
    isOpen ? (
      <div data-testid="modal" data-title={title}>
        {children}
      </div>
    ) : null,
}));

// Mock ionicons
vi.mock('ionicons/icons', () => ({
  alertCircleOutline: 'alert-circle-outline',
  refreshOutline: 'refresh-outline',
  checkmarkOutline: 'checkmark-outline',
}));

// Mock SCSS
vi.mock('./VersionConflictModal.scss', () => ({}));

describe('VersionConflictModal', () => {
  const defaultProps = {
    isOpen: true,
    onClose: vi.fn(),
    serverData: { id: 'a1', nm: 'Server Name' },
    serverVersion: 5,
    onRetry: vi.fn(),
    onUseServerVersion: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders when isOpen is true', () => {
    render(<VersionConflictModal {...defaultProps} />);
    expect(screen.getByTestId('modal')).toBeTruthy();
  });

  it('does not render when isOpen is false', () => {
    render(<VersionConflictModal {...defaultProps} isOpen={false} />);
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it('shows default entity type "record" in a neutral heading', () => {
    render(<VersionConflictModal {...defaultProps} />);
    expect(screen.getByText('This record has changed')).toBeTruthy();
  });

  it('shows custom entity type', () => {
    render(<VersionConflictModal {...defaultProps} entityType="item" />);
    expect(screen.getByText('This item has changed')).toBeTruthy();
  });

  it('names the entity in the heading when provided', () => {
    render(
      <VersionConflictModal
        {...defaultProps}
        entityType="item"
        entityName="Coffee"
      />,
    );
    expect(screen.getByText('"Coffee" has changed')).toBeTruthy();
  });

  describe('who changed it (R005c)', () => {
    const attribution = () =>
      screen.getByTestId('version-conflict-attribution').textContent;

    it('self: the user changed it in another tab or device', () => {
      render(
        <VersionConflictModal
          {...defaultProps}
          entityType="account"
          modifiedBy={{ kind: 'self' }}
        />,
      );
      expect(attribution()).toBe(
        'You changed this account in another tab or device since you opened it.',
      );
    });

    it('member: names the member by the label the server sent', () => {
      render(
        <VersionConflictModal
          {...defaultProps}
          entityType="account"
          modifiedBy={{ kind: 'member', label: 'sam' }}
        />,
      );
      expect(attribution()).toBe(
        'sam changed this account since you opened it.',
      );
    });

    it('unknown: neutral copy', () => {
      render(
        <VersionConflictModal
          {...defaultProps}
          entityType="account"
          modifiedBy={{ kind: 'unknown' }}
        />,
      );
      expect(attribution()).toBe('This account changed since you opened it.');
    });

    it('absent: neutral copy that never guesses "another user"', () => {
      const { container } = render(
        <VersionConflictModal
          {...defaultProps}
          entityType="item"
          entityName="Coffee"
        />,
      );
      expect(attribution()).toBe('This item changed since you opened it.');
      const text = container.textContent ?? '';
      expect(text).not.toMatch(/another user/i);
      expect(text).not.toMatch(/someone else/i);
      expect(text).not.toMatch(/other user/i);
    });
  });

  describe('"Use Server Version" button', () => {
    it('calls onUseServerVersion and onClose', () => {
      render(<VersionConflictModal {...defaultProps} />);
      const buttons = screen.getAllByRole('button');
      // First button is "Use Server Version"
      fireEvent.click(buttons[0]);
      expect(defaultProps.onUseServerVersion).toHaveBeenCalled();
      expect(defaultProps.onClose).toHaveBeenCalled();
    });
  });

  describe('"Retry My Changes" button', () => {
    it('calls onRetry with serverVersion', () => {
      render(<VersionConflictModal {...defaultProps} />);
      const buttons = screen.getAllByRole('button');
      // Second button is "Retry My Changes"
      fireEvent.click(buttons[1]);
      expect(defaultProps.onRetry).toHaveBeenCalledWith(5);
    });
  });

  describe('isRetrying state', () => {
    it('disables both buttons when isRetrying is true', () => {
      render(<VersionConflictModal {...defaultProps} isRetrying={true} />);
      const buttons = screen.getAllByRole('button');
      buttons.forEach((button) => {
        expect(button).toBeDisabled();
      });
    });

    it('shows "Retrying..." text when isRetrying', () => {
      render(<VersionConflictModal {...defaultProps} isRetrying={true} />);
      expect(screen.getByText('Retrying...')).toBeTruthy();
    });
  });

  describe('renderServerDataPreview', () => {
    it('renders server data preview when provided', () => {
      render(
        <VersionConflictModal
          {...defaultProps}
          renderServerDataPreview={(data: any) => (
            <div data-testid="preview">Name: {data.nm}</div>
          )}
        />,
      );
      expect(screen.getByTestId('preview')).toBeTruthy();
      expect(screen.getByText('Name: Server Name')).toBeTruthy();
    });

    it('does not render preview section when not provided', () => {
      render(<VersionConflictModal {...defaultProps} />);
      expect(screen.queryByText('Current server version:')).toBeNull();
    });
  });
});
