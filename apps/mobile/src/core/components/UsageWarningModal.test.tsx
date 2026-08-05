/**
 * UsageWarningModal tests.
 *
 * The dialog title is built from `resourceType`, which is a TWO-WORD value for
 * icon sets. Uppercasing only its first character rendered "Icon set In Use"
 * (defect D-015), a broken title on a destructive-action dialog. These tests
 * pin the title for both resource types so the regression cannot come back.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { UsageWarningModal, type UsageData } from './UsageWarningModal';

vi.mock('@ionic/react', () => ({
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <ul>{children}</ul>,
  IonItem: ({ children, onClick, button }: any) => (
    <li onClick={onClick} data-button={button}>
      {children}
    </li>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children }: any) => <small>{children}</small>,
  IonSpinner: () => <span data-testid="spinner" />,
  IonButton: ({ children, onClick, disabled }: any) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}));

vi.mock('./Icon', () => ({
  Icon: ({ icon }: any) => <span data-icon={icon} />,
}));

vi.mock('./StandardModalLayout', () => ({
  default: ({ children, isOpen, title }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
}));

vi.mock('ionicons/icons', () => ({
  warningOutline: 'warning-outline',
  downloadOutline: 'download-outline',
  lockClosedOutline: 'lock-closed-outline',
}));

const usage: UsageData = {
  totalBudgets: 2,
  accessibleBudgets: [{ id: 'b1', name: 'Household' }],
  inaccessibleCount: 1,
};

function renderModal(resourceType: 'theme' | 'icon set') {
  return render(
    <UsageWarningModal
      isOpen
      onDismiss={vi.fn()}
      resourceType={resourceType}
      resourceName="Midnight"
      usage={usage}
      onForceDelete={vi.fn()}
    />,
  );
}

describe('UsageWarningModal title (D-015)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('title-cases every word of a two-word resource type', () => {
    renderModal('icon set');
    expect(
      screen.getByRole('heading', { name: 'Icon Set In Use' }),
    ).toBeInTheDocument();
    // The exact broken string this defect was filed for.
    expect(screen.queryByText('Icon set In Use')).not.toBeInTheDocument();
  });

  it('still capitalizes a one-word resource type', () => {
    renderModal('theme');
    expect(
      screen.getByRole('heading', { name: 'Theme In Use' }),
    ).toBeInTheDocument();
  });

  it('leaves the resource type lowercase in body copy', () => {
    // Only the title is title-cased; mid-sentence the type stays lowercase.
    renderModal('icon set');
    expect(
      screen.getByText('Budgets using this icon set:'),
    ).toBeInTheDocument();
  });
});
