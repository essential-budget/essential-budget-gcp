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

  it('shows default entity type "record"', () => {
    render(<VersionConflictModal {...defaultProps} />);
    expect(screen.getByText(/Someone else edited this record/)).toBeTruthy();
  });

  it('shows custom entity type', () => {
    render(<VersionConflictModal {...defaultProps} entityType="item" />);
    expect(screen.getByText(/Someone else edited this item/)).toBeTruthy();
  });

  it('shows entity name when provided', () => {
    render(
      <VersionConflictModal
        {...defaultProps}
        entityType="item"
        entityName="Coffee"
      />,
    );
    expect(screen.getByText(/The item "Coffee" was modified/)).toBeTruthy();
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
