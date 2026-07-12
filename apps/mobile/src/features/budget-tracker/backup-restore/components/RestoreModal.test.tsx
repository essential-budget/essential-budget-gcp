import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

/**
 * Render tests for RestoreModal: the Flow-named user copy (slice 2.2 rename:
 * "Flows" file-info count, "All recurring flows will be rescheduled...",
 * "Flows to Restore", the confirm paragraph, and the "Successfully restored
 * {n} flows" success toast) and the file -> details -> confirm -> restore
 * walk that renders each of those strings. BackupRestoreService and
 * useApiRequest are mocked; the step machine and the rendered copy are real.
 */

const {
  validateBackupFile,
  parseBackupFile,
  restoreFromBackupData,
  present,
  presentWarning,
  presentError,
  request,
  successMessages,
  mockService,
} = vi.hoisted(() => {
  const successMessages: string[] = [];
  return {
    validateBackupFile: vi.fn(),
    parseBackupFile: vi.fn(),
    restoreFromBackupData: vi.fn(),
    present: vi.fn(),
    presentWarning: vi.fn(),
    presentError: vi.fn(),
    // Mirrors the real useApiRequest contract this modal relies on: run the
    // request fn with (opts), resolve the successMessage (which may be a
    // function of the result), then onSuccess and onSettled.
    request: vi.fn(
      async (
        fn: (opts: Record<string, never>) => Promise<unknown>,
        opts: {
          successMessage?: string | ((r: unknown) => string);
          onSuccess?: (r: unknown) => Promise<void> | void;
          onSettled?: () => void;
        },
      ) => {
        try {
          const result = await fn({});
          if (opts.successMessage) {
            successMessages.push(
              typeof opts.successMessage === 'function'
                ? opts.successMessage(result)
                : opts.successMessage,
            );
          }
          if (opts.onSuccess) await opts.onSuccess(result);
          return result;
        } finally {
          opts.onSettled?.();
        }
      },
    ),
    successMessages,
    mockService: {
      getBudgets: vi.fn(),
      loadBudgets: vi.fn(),
      selectBudget: vi.fn(),
    },
  };
});

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockService }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present, presentWarning, presentError }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request }),
}));
vi.mock('@/services/BackupRestoreService', () => ({
  BackupRestoreService: class {
    validateBackupFile = validateBackupFile;
    parseBackupFile = parseBackupFile;
    restoreFromBackupData = restoreFromBackupData;
  },
}));
vi.mock('@/utils/fileSaver', () => ({ setToastHandler: vi.fn() }));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@/core/components/DatePicker', () => ({
  default: ({ value }: { value?: string }) => (
    <input data-testid="date-picker" readOnly value={value ?? ''} />
  ),
}));
// Mirrors the real StandardModalLayout contract used here: children when open,
// Next/Back/Save buttons with their disabled state.
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({
    children,
    isOpen,
    onSave,
    saveDisabled,
    hideSave,
    onNext,
    nextDisabled,
    onBack,
  }: any) =>
    isOpen ? (
      <div data-testid="modal-layout">
        {onBack && (
          <button data-testid="back" onClick={() => onBack()}>
            Back
          </button>
        )}
        {onNext && (
          <button
            data-testid="next"
            disabled={!!nextDisabled}
            onClick={() => onNext()}
          >
            Next
          </button>
        )}
        {onSave && !hideSave && (
          <button
            data-testid="save"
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
    IonContent: Pass,
    IonList: Pass,
    IonItem: ({ children, onClick }: any) => (
      <div onClick={onClick}>{children}</div>
    ),
    IonLabel: Pass,
    IonItemDivider: Pass,
    IonNote: Pass,
    IonSpinner: () => <div data-testid="spinner" />,
    IonInput: ({ value, onIonInput, placeholder }: any) => (
      <input
        placeholder={placeholder}
        value={value || ''}
        onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
      />
    ),
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
  };
});

import { RestoreModal } from './RestoreModal';

const VALIDATION = {
  valid: true,
  flowCount: 3,
  accounts: [{ id: 'a1' }],
  categories: [{ id: 'c1' }, { id: 'c2' }],
  budget: { nm: 'Household' },
};

function backupFile(): File {
  return new File(['{"budget":{}}'], 'backup.json', {
    type: 'application/json',
  });
}

async function renderToDetailsStep(onDismiss = vi.fn()) {
  const { container } = render(<RestoreModal isOpen onDismiss={onDismiss} />);
  await screen.findByText('Drop your backup file here');

  const input = container.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  fireEvent.change(input, { target: { files: [backupFile()] } });

  // processFile advances straight to the details step.
  await screen.findByText('Budget Name');
  return { container, onDismiss };
}

beforeEach(() => {
  vi.clearAllMocks();
  successMessages.length = 0;
  validateBackupFile.mockResolvedValue(VALIDATION);
  parseBackupFile.mockResolvedValue({ budget: { nm: 'Household' } });
  restoreFromBackupData.mockResolvedValue({
    success: true,
    flowCount: 3,
    budgetId: 'budget-new',
  });
  mockService.getBudgets.mockResolvedValue([]);
  mockService.loadBudgets.mockResolvedValue(undefined);
});

describe('RestoreModal', () => {
  it('details step says recurring FLOWS are rescheduled from the start date', async () => {
    await renderToDetailsStep();

    expect(
      screen.getByText(
        'All recurring flows will be rescheduled starting from this date',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\brecurring items\b/)).toBeNull();
  });

  it('file-info list labels the budget-parent count "Flows" (Back from details)', async () => {
    await renderToDetailsStep();

    fireEvent.click(screen.getByTestId('back'));

    await screen.findByText('File Information');
    expect(screen.getByText('Flows')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('Accounts')).toBeInTheDocument();
    expect(screen.getByText('Categories')).toBeInTheDocument();
    expect(screen.queryByText('Items')).toBeNull();
  });

  it('confirm step shows "Flows to Restore" and the flows summary paragraph', async () => {
    await renderToDetailsStep();

    fireEvent.click(screen.getByTestId('next'));

    await screen.findByText('Flows to Restore');
    expect(screen.queryByText('Items to Restore')).toBeNull();
    expect(
      screen.getByText(
        (_, el) =>
          el?.tagName === 'P' &&
          /accounts, categories, and flows from the backup/.test(
            el.textContent ?? '',
          ),
      ),
    ).toBeInTheDocument();
  });

  it('restoring reports success with flow wording and opens the new budget', async () => {
    const { onDismiss } = await renderToDetailsStep();

    fireEvent.click(screen.getByTestId('next'));
    await screen.findByText('Flows to Restore');
    fireEvent.click(screen.getByTestId('save'));

    await waitFor(() =>
      expect(restoreFromBackupData).toHaveBeenCalledWith(
        { budget: { nm: 'Household' } },
        expect.objectContaining({
          targetType: 'new',
          newBudgetName: 'Household',
        }),
        expect.anything(),
      ),
    );
    expect(successMessages).toContain('Successfully restored 3 flows');
    expect(mockService.loadBudgets).toHaveBeenCalled();
    expect(mockService.selectBudget).toHaveBeenCalledWith('budget-new');
    expect(onDismiss).toHaveBeenCalled();
  });
});
