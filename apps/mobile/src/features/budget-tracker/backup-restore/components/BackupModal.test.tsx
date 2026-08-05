import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Flow, Category } from '@my-eb-app/shared/types/budget-tracker';

/**
 * Render tests for BackupModal: the Flow-named user copy (slice 2.2 rename:
 * "Select Flows", "{n} of {m} flows", success toast) and the select /
 * deselect / save flows it drives. The budget facade and BackupRestoreService
 * are mocked; the selection math and the rendered copy are real.
 */

const {
  createBackup,
  present,
  presentSuccess,
  guardOffline,
  presentApiError,
  mockService,
} = vi.hoisted(() => ({
  createBackup: vi.fn().mockResolvedValue(undefined),
  present: vi.fn(),
  presentSuccess: vi.fn(),
  guardOffline: vi.fn(() => false),
  presentApiError: vi.fn(),
  mockService: {
    getFlows: vi.fn(),
    getCategories: vi.fn(),
    getBudgets: vi.fn(),
  },
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockService }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({
    palette: { inc: '#10b981', pal: ['#3b82f6', '#ef4444'] },
    backgroundColor: '#ffffff',
  }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    present,
    presentSuccess,
    guardOffline,
    presentApiError,
  }),
}));
vi.mock('@/services/BackupRestoreService', () => ({
  BackupRestoreService: class {
    createBackup = createBackup;
  },
}));
vi.mock('@/utils/fileSaver', () => ({ setToastHandler: vi.fn() }));
vi.mock('@/core/features/icons/generated/BudgetingIconMap', () => ({
  getBudgetingIcon: () => () => null,
}));
vi.mock('@/core/features/icons/generated/BudgetingIcons', () => ({
  BudgetingIcons: { FolderKanban: 'FolderKanban' },
}));
vi.mock('@/core/components/EBToggle', () => ({
  EBToggle: ({ checked, onIonChange }: any) => (
    <input
      type="checkbox"
      data-testid="eb-toggle"
      checked={!!checked}
      onChange={() => onIonChange?.({ detail: { checked: !checked } })}
    />
  ),
}));
vi.mock('@/core/components/EBCheckbox', () => ({
  EBCheckbox: ({ checked, indeterminate, onIonChange }: any) => (
    <input
      type="checkbox"
      data-testid="eb-checkbox"
      data-indeterminate={String(!!indeterminate)}
      checked={!!checked}
      onChange={() => onIonChange?.()}
    />
  ),
}));
// Mirrors the real StandardModalLayout contract the modal relies on: renders
// children when open and exposes Save with its disabled state.
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen, onSave, saveDisabled, title }: any) =>
    isOpen ? (
      <div data-testid="modal-layout">
        <h1>{title}</h1>
        {onSave && (
          <button
            data-testid="save"
            data-disabled={String(!!saveDisabled)}
            disabled={!!saveDisabled}
            onClick={() => Promise.resolve(onSave()).catch(() => undefined)}
          >
            Save
          </button>
        )}
        {children}
      </div>
    ) : null,
}));
vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonList: Pass,
    IonItem: ({ children, onClick }: any) => (
      <div onClick={onClick}>{children}</div>
    ),
    IonLabel: Pass,
    IonItemDivider: Pass,
    IonNote: Pass,
    IonSpinner: () => <div data-testid="spinner" />,
    IonButtons: Pass,
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
    IonChip: ({ children }: any) => (
      <span data-testid="ion-chip">{children}</span>
    ),
  };
});

import { BackupModal } from './BackupModal';

const CATEGORY = { id: 'c1', nm: 'Housing', typ: 'E' } as unknown as Category;
const FLOWS = [
  {
    id: 'f1',
    nm: 'Rent',
    cat: 'c1',
    sch: [{ rep: true, amt: -120000 }],
  },
  { id: 'f2', nm: 'Utilities', cat: 'c1', sch: [] },
] as unknown as Flow[];

function chipTexts(): string[] {
  return screen.getAllByTestId('ion-chip').map((c) => c.textContent ?? '');
}

async function renderModal(onDismiss = vi.fn()) {
  render(<BackupModal isOpen onDismiss={onDismiss} budgetId="b1" />);
  await screen.findByText('Select Flows');
  return onDismiss;
}

beforeEach(() => {
  vi.clearAllMocks();
  guardOffline.mockReturnValue(false);
  createBackup.mockResolvedValue(undefined);
  mockService.getFlows.mockResolvedValue(FLOWS);
  mockService.getCategories.mockResolvedValue([CATEGORY]);
  mockService.getBudgets.mockResolvedValue([{ id: 'b1', cur: 'USD' }]);
});

describe('BackupModal', () => {
  it('renders Flow-named copy: "Select Flows", flow counts, and Complete Backup', async () => {
    await renderModal();

    expect(mockService.getFlows).toHaveBeenCalledWith('b1');
    expect(screen.getByText('Complete Backup')).toBeInTheDocument();
    expect(chipTexts()).toContain('2 of 2 flows');
    expect(
      screen.getByText(
        (_, el) =>
          el?.tagName === 'P' && el.textContent === '2 of 2 flows selected',
      ),
    ).toBeInTheDocument();
    // The parent noun is Flow everywhere in this modal now.
    expect(screen.queryByText(/\bitems\b/)).toBeNull();
  });

  it('deselecting a flow switches to a partial backup and updates the flow counts', async () => {
    await renderModal();

    // eb-checkbox order: category header, then one per flow (f1, f2)
    fireEvent.click(screen.getAllByTestId('eb-checkbox')[2]);

    expect(screen.getByText('Partial Backup')).toBeInTheDocument();
    expect(chipTexts()).toContain('1 of 2 flows');
    expect(
      screen.getByText(
        (_, el) =>
          el?.tagName === 'P' && el.textContent === '1 of 2 flows selected',
      ),
    ).toBeInTheDocument();
  });

  it('Deselect All disables Save; Select All restores the full selection', async () => {
    await renderModal();

    fireEvent.click(screen.getByText('Deselect All'));
    expect(chipTexts()).toContain('0 of 2 flows');
    expect(screen.getByTestId('save')).toHaveAttribute('data-disabled', 'true');

    fireEvent.click(screen.getByText('Select All'));
    expect(chipTexts()).toContain('2 of 2 flows');
    expect(screen.getByTestId('save')).toHaveAttribute(
      'data-disabled',
      'false',
    );
  });

  it('states that balances are never included (D-001)', async () => {
    await renderModal();
    expect(
      screen.getByText(/Account balances are not included in backups/),
    ).toBeInTheDocument();
  });

  it('Save creates a complete backup and reports success with flow wording', async () => {
    const onDismiss = await renderModal();

    fireEvent.click(screen.getByTestId('save'));

    await waitFor(() =>
      expect(createBackup).toHaveBeenCalledWith({
        budgetId: 'b1',
        selectedItemIds: undefined,
      }),
    );
    expect(presentSuccess).toHaveBeenCalledWith(
      'Backup created successfully (2 flows)',
    );
    expect(onDismiss).toHaveBeenCalled();
  });

  it('Save after deselecting passes only the remaining flow ids (partial backup)', async () => {
    await renderModal();

    fireEvent.click(screen.getAllByTestId('eb-checkbox')[2]); // uncheck f2
    fireEvent.click(screen.getByTestId('save'));

    await waitFor(() =>
      expect(createBackup).toHaveBeenCalledWith({
        budgetId: 'b1',
        selectedItemIds: ['f1'],
      }),
    );
    expect(presentSuccess).toHaveBeenCalledWith(
      'Backup created successfully (1 flows)',
    );
  });
});
