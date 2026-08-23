/**
 * CategoryEditModal concurrent-edit handling, driven through the REAL
 * useCategoryForm hook: the saved payload carries the record version so the
 * backend can reject a save that lost a race, and a rejection offers the user
 * a choice instead of discarding their edits.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Category } from '@my-eb-app/shared/types/budget-tracker';
import { VersionConflictError } from '@eb-app/sse-client';

const { mockData, mockService } = vi.hoisted(() => {
  const mockData = { categories: [] as unknown[] };
  const emitting = (get: () => unknown) => ({
    subscribe: (cb: (v: unknown) => void) => {
      cb(get());
      return { unsubscribe() {} };
    },
  });
  return {
    mockData,
    mockService: {
      categories$: emitting(() => mockData.categories),
      updateCategories: vi.fn(async (..._args: unknown[]) => undefined),
      deleteCategory: vi.fn(async (..._args: unknown[]) => undefined),
    },
  };
});

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: mockService,
    selectedBudget: { id: 'b1' },
  }),
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ isReadOnly: false }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: vi.fn() }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentWarning: vi.fn() }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({
    palette: { pal: ['#111111', '#222222'], inc: '#00aa00' },
    backgroundColor: '#ffffff',
  }),
}));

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
    const { children, isOpen, onSave, title, saveDisabled } = props;
    return isOpen ? (
      <div>
        <h1>{title}</h1>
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

vi.mock('@/core/components/SelectionModal', () => ({
  SelectionModal: () => null,
}));
vi.mock('./CategoryDeleteConfirmDialog', () => ({ default: () => null }));
vi.mock('@/core/components/IconPicker', () => ({
  default: ({ label }: any) => <span>{label}</span>,
}));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <label>{label}</label>,
}));
vi.mock('@/core/components/FormError', () => ({
  default: ({ message, show }: any) =>
    show ? <div role="alert">{message}</div> : null,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@/core/components/BudgetIcon', () => ({ BudgetIcon: () => <span /> }));

vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonList: Pass,
    IonItem: ({ children, onClick }: any) => (
      <div onClick={onClick}>{children}</div>
    ),
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
    IonInput: ({ onIonInput, value, placeholder }: any) => (
      <input
        placeholder={placeholder}
        value={value ?? ''}
        onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
      />
    ),
    IonSelect: ({ children, value }: any) => (
      <select value={value} onChange={() => {}}>
        {children}
      </select>
    ),
    IonSelectOption: ({ children, value }: any) => (
      <option value={value}>{children}</option>
    ),
    useIonAlert: () => [vi.fn()],
  };
});

import CategoryEditModal from './CategoryEditModal';

function makeCategory(overrides: Partial<Category> = {}): Category {
  return {
    id: 'cat-1',
    bgt: 'b1',
    nm: 'Groceries',
    des: '',
    typ: 'E',
    icn: 'FolderKanban',
    sort: 100,
    upd: '2026-05-01',
    ...overrides,
  } as unknown as Category;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockData.categories = [];
});

function renderEdit(category: Category, onSave: any, onClose = vi.fn()) {
  render(
    <CategoryEditModal
      isOpen
      onClose={onClose}
      onSave={onSave}
      isEditing
      category={category}
      isSaving={false}
    />,
  );
}

async function rename(to: string) {
  fireEvent.change(screen.getByPlaceholderText('Enter category name'), {
    target: { value: to },
  });
  const save = screen.getByTestId('save');
  await waitFor(() => expect(save.dataset.disabled).toBe('false'));
  fireEvent.click(save);
}

describe('CategoryEditModal - concurrent edits', () => {
  it('sends the category version so the backend can reject a stale save', async () => {
    const onSave = vi.fn(async (_category: Category) => undefined);
    renderEdit(makeCategory({ ver: 5 } as Partial<Category>), onSave);

    await rename('Food');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({ nm: 'Food', ver: 5 });
  });

  it('omits a legacy zero version, which the schema would reject outright', async () => {
    const onSave = vi.fn(async (_category: Category) => undefined);
    renderEdit(makeCategory({ ver: 0 } as Partial<Category>), onSave);

    await rename('Food');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('ver');
  });

  it('sends no version when creating, since there is nothing to conflict with', async () => {
    const onSave = vi.fn(async (_category: Category) => undefined);
    render(
      <CategoryEditModal
        isOpen
        onClose={vi.fn()}
        onSave={onSave}
        isEditing={false}
        isSaving={false}
      />,
    );

    await rename('Pets');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('ver');
  });

  it('offers the conflict choices instead of discarding the edit', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn(async () => {
      throw new VersionConflictError('conflict', 6, makeCategory({ ver: 6 }));
    });
    renderEdit(makeCategory({ ver: 5 } as Partial<Category>), onSave, onClose);

    await rename('Food');

    await screen.findByTestId('version-conflict');
    expect(screen.getByTestId('vc-entity').textContent).toBe('category');
    expect(screen.getByTestId('vc-name').textContent).toBe('Food');
    expect(screen.getByTestId('vc-version').textContent).toBe('6');
    expect(onClose).not.toHaveBeenCalled();
    expect(
      (screen.getByPlaceholderText('Enter category name') as HTMLInputElement)
        .value,
    ).toBe('Food');
  });

  it('retries against the server version', async () => {
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(
        new VersionConflictError('conflict', 6, makeCategory({ ver: 6 })),
      )
      .mockResolvedValueOnce(undefined);
    renderEdit(makeCategory({ ver: 5 } as Partial<Category>), onSave);

    await rename('Food');
    fireEvent.click(await screen.findByTestId('vc-retry'));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave.mock.calls[1][0]).toMatchObject({ nm: 'Food', ver: 6 });
  });

  it('closes without saving when the user takes the server version', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn(async () => {
      throw new VersionConflictError('conflict', 6, makeCategory({ ver: 6 }));
    });
    renderEdit(makeCategory({ ver: 5 } as Partial<Category>), onSave, onClose);

    await rename('Food');
    fireEvent.click(await screen.findByTestId('vc-use-server'));

    expect(onSave).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('surfaces a non-conflict failure to the modal layout instead of swallowing it', async () => {
    const onSave = vi.fn(async () => {
      throw new Error('network down');
    });
    renderEdit(makeCategory({ ver: 5 } as Partial<Category>), onSave);

    await rename('Food');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('version-conflict')).toBeNull();
  });
});

describe('CategoryEditModal: discard guard', () => {
  it('asks before discarding a dirty form, and not a clean one', async () => {
    mockAskDiscard.mockClear();
    renderEdit(makeCategory(), vi.fn());
    // Untouched: closes without a question.
    await expect(layoutProps.canDismiss()).resolves.toBe(true);
    expect(mockAskDiscard).not.toHaveBeenCalled();
    // Edited: the shared discard dialog is asked (it answers "discard" here).
    fireEvent.change(screen.getByPlaceholderText('Enter category name'), {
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
