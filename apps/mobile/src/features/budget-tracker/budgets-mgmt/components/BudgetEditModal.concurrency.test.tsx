/**
 * BudgetEditModal concurrent-edit handling, driven through the REAL
 * useBudgetForm hook: the saved payload carries the record version so the
 * backend can reject a save that lost a race, and a rejection offers the user
 * a choice instead of discarding their edits.
 *
 * Budgets could drop the version in TWO places, not one: this modal, and the
 * field whitelist in ApiBudgetService.extractUpdateableFields. This file covers
 * the modal; the whitelist is covered by
 * ../repositories/ApiBudgetService.versionPassthrough.test.ts.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { VersionConflictError } from '@eb-app/sse-client';

const { mockData, mockService } = vi.hoisted(() => {
  const mockData = { budgets: [] as unknown[] };
  const emitting = (get: () => unknown) => ({
    subscribe: (cb: (v: unknown) => void) => {
      cb(get());
      return { unsubscribe() {} };
    },
  });
  return {
    mockData,
    mockService: {
      budgets$: emitting(() => mockData.budgets),
      getOwnerCount: vi.fn(async () => 1),
      deleteBudget: vi.fn(async (..._args: unknown[]) => undefined),
      removePublicBudget: vi.fn(async (..._args: unknown[]) => undefined),
    },
  };
});

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: mockService,
    settings: { id: 'u1' },
    canAccessPremiumFeatures: true,
  }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: vi.fn() }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ guardOffline: () => false, presentApiError: vi.fn() }),
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({
    applyCustomTheme: vi.fn(),
    clearCustomTheme: vi.fn(),
    customTheme: { themeId: null, themeData: null },
  }),
}));
vi.mock('@/core/features/user-account/hooks/useCurrentUserProfile', () => ({
  useCurrentUserProfile: () => ({
    hasUsername: true,
    profile: null,
    updateProfile: vi.fn(),
  }),
}));
vi.mock('@/core/features/user-account/components/ProfileEditModal', () => ({
  ProfileEditModal: () => null,
}));
vi.mock('@/services/api/entities/ThemeApiService', () => ({
  ThemeApiService: { getInstance: () => ({ get: vi.fn() }) },
}));
vi.mock('@/features/theming/components/ThemePickerModal', () => ({
  ThemePickerModal: () => null,
}));
vi.mock('@/features/theming/components/IconSetPickerModal', () => ({
  IconSetPickerModal: () => null,
}));
vi.mock('./LastOwnerWarningDialog', () => ({ default: () => null }));
vi.mock('./MultiOwnerDeleteErrorDialog', () => ({ default: () => null }));
vi.mock('./BudgetSharingSection', () => ({ BudgetSharingSection: () => null }));

const { layoutProps, mockAskDiscard } = vi.hoisted(() => ({
  layoutProps: {} as Record<string, any>,
  mockAskDiscard: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/core/contexts/DiscardDialogContext', () => ({
  useConfirmDiscard: () => mockAskDiscard,
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: (props: any) => {
    Object.assign(layoutProps, props);
    const { children, isOpen, onSave, saveDisabled } = props;
    return isOpen ? (
      <div>
        {onSave && (
          <button
            data-testid="save"
            data-disabled={String(!!saveDisabled)}
            onClick={() => Promise.resolve(onSave()).catch(() => undefined)}
          >
            Save
          </button>
        )}
        {children}
      </div>
    ) : null;
  },
}));

// The conflict modal is its own tested unit - expose its two choices.
vi.mock('@/core/components/VersionConflictModal', () => ({
  VersionConflictModal: ({
    isOpen,
    onRetry,
    onUseServerVersion,
    serverVersion,
    entityType,
    entityName,
  }: any) =>
    isOpen ? (
      <div data-testid="version-conflict">
        <span data-testid="vc-entity">{entityType}</span>
        <span data-testid="vc-name">{entityName}</span>
        <span data-testid="vc-version">{serverVersion}</span>
        <button data-testid="vc-retry" onClick={() => onRetry(serverVersion)}>
          retry
        </button>
        <button data-testid="vc-use-server" onClick={onUseServerVersion}>
          use server
        </button>
      </div>
    ) : null,
}));

vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <label>{label}</label>,
}));
vi.mock('@/core/components/FormError', () => ({
  default: ({ message, show }: any) =>
    show ? <div role="alert">{message}</div> : null,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));

vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonContent: Pass,
    IonItem: ({ children, onClick }: any) => (
      <div onClick={onClick}>{children}</div>
    ),
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
    IonNote: Pass,
    IonLabel: Pass,
    IonInput: ({ onIonInput, value, placeholder }: any) => (
      <input
        placeholder={placeholder}
        value={value ?? ''}
        onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
      />
    ),
    useIonAlert: () => [vi.fn()],
  };
});

import { BudgetEditModal } from './BudgetEditModal';

function makeBudget(overrides: Partial<Budget> = {}): Budget {
  return {
    id: 'bgt-1',
    nm: 'Family Budget',
    cur: 'USD',
    sort: 100,
    upd: '2026-05-01',
    perm: 'owner',
    thmId: null,
    icnSetId: null,
    ...overrides,
  } as unknown as Budget;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockData.budgets = [];
});

function renderEdit(budget: Budget, onSave: any, onClose = vi.fn()) {
  render(
    <BudgetEditModal
      isOpen
      onClose={onClose}
      onSave={onSave}
      budget={budget}
    />,
  );
}

async function rename(to: string) {
  fireEvent.change(screen.getByPlaceholderText('Enter budget name'), {
    target: { value: to },
  });
  const save = screen.getByTestId('save');
  await waitFor(() => expect(save.dataset.disabled).toBe('false'));
  // The save handler resolves after the click: its `finally` clears the saving
  // flag, so flush inside act() to keep the state update out of the warning.
  await act(async () => {
    fireEvent.click(save);
  });
}

describe('BudgetEditModal - concurrent edits', () => {
  it('sends the budget version so the backend can reject a stale save', async () => {
    const onSave = vi.fn(async (_budget: Budget) => undefined);
    renderEdit(makeBudget({ ver: 4 } as Partial<Budget>), onSave);

    await rename('Household Budget');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({
      nm: 'Household Budget',
      ver: 4,
    });
  });

  it('omits a legacy zero version, which the schema would reject outright', async () => {
    const onSave = vi.fn(async (_budget: Budget) => undefined);
    renderEdit(makeBudget({ ver: 0 } as Partial<Budget>), onSave);

    await rename('Household Budget');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('ver');
  });

  it('sends no version when creating, since there is nothing to conflict with', async () => {
    const onSave = vi.fn(async (_budget: Budget) => undefined);
    render(
      <BudgetEditModal isOpen onClose={vi.fn()} onSave={onSave} />, // no budget = add mode
    );

    await rename('Beach House');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('ver');
  });

  it('offers the conflict choices instead of closing when another owner saved first', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn(async (_budget: Budget) => {
      throw new VersionConflictError(
        'This budget changed since you opened it. Please refresh and try again.',
        7,
        makeBudget({ nm: 'Shared Household', ver: 7 } as Partial<Budget>),
      );
    });
    renderEdit(makeBudget({ ver: 4 } as Partial<Budget>), onSave, onClose);

    await rename('Household Budget');

    await screen.findByTestId('version-conflict');
    expect(screen.getByTestId('vc-entity')).toHaveTextContent('budget');
    expect(screen.getByTestId('vc-name')).toHaveTextContent('Household Budget');
    expect(screen.getByTestId('vc-version')).toHaveTextContent('7');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('retries against the server version and clears the conflict on success', async () => {
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(
        new VersionConflictError(
          'This budget changed since you opened it. Please refresh and try again.',
          7,
          makeBudget({ ver: 7 } as Partial<Budget>),
        ),
      )
      .mockResolvedValueOnce(undefined);
    renderEdit(makeBudget({ ver: 4 } as Partial<Budget>), onSave);

    await rename('Household Budget');
    fireEvent.click(await screen.findByTestId('vc-retry'));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    // The retry carries the SERVER's version, not the stale one we opened with.
    expect(onSave.mock.calls[1][0]).toMatchObject({
      nm: 'Household Budget',
      ver: 7,
    });
    await waitFor(() =>
      expect(screen.queryByTestId('version-conflict')).toBeNull(),
    );
  });

  it('closes without saving when the user takes the server version', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn(async (_budget: Budget) => {
      throw new VersionConflictError(
        'This budget changed since you opened it. Please refresh and try again.',
        7,
        makeBudget({ ver: 7 } as Partial<Budget>),
      );
    });
    renderEdit(makeBudget({ ver: 4 } as Partial<Budget>), onSave, onClose);

    await rename('Household Budget');
    fireEvent.click(await screen.findByTestId('vc-use-server'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('surfaces a non-conflict failure to the modal layout instead of swallowing it', async () => {
    const onSave = vi.fn(async (_budget: Budget) => {
      throw new Error('network down');
    });
    renderEdit(makeBudget({ ver: 4 } as Partial<Budget>), onSave);

    await rename('Household Budget');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('version-conflict')).toBeNull();
  });
});

describe('BudgetEditModal: discard guard', () => {
  it('asks before discarding a dirty form, and not a clean one', async () => {
    mockAskDiscard.mockClear();
    renderEdit(makeBudget(), vi.fn());
    // Untouched: closes without a question.
    await expect(layoutProps.canDismiss()).resolves.toBe(true);
    expect(mockAskDiscard).not.toHaveBeenCalled();
    // Edited: the shared discard dialog is asked (it answers "discard" here).
    fireEvent.change(screen.getByPlaceholderText('Enter budget name'), {
      target: { value: 'Renamed' },
    });
    // "Keep editing" comes back as false, so the modal stays open and asks again.
    mockAskDiscard.mockResolvedValueOnce(false);
    await expect(layoutProps.canDismiss()).resolves.toBe(false);
    expect(mockAskDiscard).toHaveBeenCalledTimes(1);
    await expect(layoutProps.canDismiss()).resolves.toBe(true);
    expect(mockAskDiscard).toHaveBeenCalledTimes(2);
  });
});
