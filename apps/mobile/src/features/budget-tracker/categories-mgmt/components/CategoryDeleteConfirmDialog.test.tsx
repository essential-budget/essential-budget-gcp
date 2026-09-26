import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { of } from 'rxjs';
import type { Category, Flow } from '@my-eb-app/shared/types/budget-tracker';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

const mockBudgetTrackerService = {
  flows$: of<Flow[]>([]),
  categories$: of<Category[]>([]),
};

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockBudgetTrackerService }),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  __esModule: true,
  default: ({ children, isOpen, title }: any) =>
    isOpen ? (
      <div data-testid="modal-layout">
        <h1>{title}</h1>
        <div>{children}</div>
      </div>
    ) : null,
}));

vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));

// Render IonButton as a native <button> so getByRole('button') resolves it,
// and IonSelect as a native <select> so a test can choose a replacement.
vi.mock('@ionic/react', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@ionic/react');
  return {
    ...actual,
    IonButton: ({ children, onClick, disabled }: any) => (
      <button onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
    IonSelect: ({ children, value, onIonChange, ...rest }: any) => (
      <select
        aria-label={rest['aria-label']}
        value={value}
        onChange={(e) => onIonChange({ detail: { value: e.target.value } })}
      >
        <option value="">{rest.placeholder}</option>
        {children}
      </select>
    ),
    IonSelectOption: ({ children, value }: any) => (
      <option value={value}>{children}</option>
    ),
  };
});

import CategoryDeleteConfirmDialog from './CategoryDeleteConfirmDialog';

const sampleCategory: Category = {
  id: 'cat-1',
  bgt: 'budget-1',
  typ: 'E',
  nm: 'Groceries',
  sort: 1,
  upd: '2026-05-01',
} as Category;

function makeCategory(overrides: Partial<Category>): Category {
  return { ...sampleCategory, ...overrides } as Category;
}

describe('CategoryDeleteConfirmDialog — loading state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBudgetTrackerService.flows$ = of([]);
    mockBudgetTrackerService.categories$ = of([]);
  });

  it('resets the inline "Deleting..." state when onConfirm rejects so the user can retry', async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error('delete failed'));

    render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        category={sampleCategory}
      />,
    );

    // Title also says "Delete Category", so query by role to disambiguate.
    const button = await screen.findByRole('button', {
      name: /Delete Category/i,
    });
    fireEvent.click(button);

    expect(
      await screen.findByRole('button', { name: /Deleting\.\.\./ }),
    ).toBeTruthy();

    await waitFor(() => {
      expect(screen.queryByText('Deleting...')).toBeNull();
      expect(
        screen.getByRole('button', { name: /Delete Category/i }),
      ).toBeTruthy();
    });
  });

  it('keeps the loading state when onConfirm resolves (parent closes the dialog on SSE confirm)', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);

    render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        category={sampleCategory}
      />,
    );

    const button = await screen.findByRole('button', {
      name: /Delete Category/i,
    });
    fireEvent.click(button);

    expect(
      await screen.findByRole('button', { name: /Deleting\.\.\./ }),
    ).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByRole('button', { name: /Deleting\.\.\./ })).toBeTruthy();
  });

  it('passes the selected replacement id through onConfirm (undefined when none selected)', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);

    render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        category={sampleCategory}
      />,
    );

    const button = await screen.findByRole('button', {
      name: /Delete Category/i,
    });
    fireEvent.click(button);

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(undefined));
  });
});

describe('CategoryDeleteConfirmDialog — blocking and replacement flows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBudgetTrackerService.flows$ = of([]);
    mockBudgetTrackerService.categories$ = of([]);
  });

  it('hides the delete button entirely when subcategories block deletion', async () => {
    mockBudgetTrackerService.categories$ = of([
      sampleCategory,
      makeCategory({ id: 'cat-2', nm: 'Produce', par: 'cat-1' }),
    ]);

    render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        category={sampleCategory}
      />,
    );

    expect(
      await screen.findByText(/Please delete or move the subcategor/i),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /Delete Category/i }),
    ).toBeNull();
  });

  it('requires a replacement when flows use the category: labeled picker, confirm disabled until chosen', async () => {
    mockBudgetTrackerService.flows$ = of([
      { id: 'item-1', nm: 'Apples', cat: 'cat-1' } as Flow,
    ]);
    mockBudgetTrackerService.categories$ = of([
      sampleCategory,
      makeCategory({ id: 'cat-3', nm: 'Dining Out' }),
      // Not offered: another type.
      makeCategory({ id: 'cat-4', nm: 'Salary', typ: 'I' }),
    ]);
    const onConfirm = vi.fn().mockResolvedValue(undefined);

    render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        category={sampleCategory}
      />,
    );

    expect(
      await screen.findByText(/1 flow currently uses this category/i),
    ).toBeTruthy();
    expect(screen.getByText('Replacement Category')).toBeTruthy();
    expect(screen.queryByText('Replacement Category (Optional)')).toBeNull();
    expect(
      screen.getByText('Flows will be reassigned to the selected category.'),
    ).toBeTruthy();
    expect(screen.queryByText(/permanently deleted/i)).toBeNull();

    const select = screen.getByRole('combobox', {
      name: 'Replacement Category',
    });
    expect(
      Array.from((select as HTMLSelectElement).options).map((o) => o.text),
    ).toEqual(['Select category', 'Dining Out']);

    const confirm = screen.getByRole('button', { name: /Delete Category/i });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.change(select, { target: { value: 'cat-3' } });
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('cat-3'));
  });

  it('offers no delete when flows use the category and no same-type category exists', async () => {
    mockBudgetTrackerService.flows$ = of([
      { id: 'item-1', nm: 'Apples', cat: 'cat-1' } as Flow,
      { id: 'item-2', nm: 'Bread', cat: 'cat-1' } as Flow,
    ]);
    mockBudgetTrackerService.categories$ = of([
      sampleCategory,
      makeCategory({ id: 'cat-4', nm: 'Salary', typ: 'I' }),
    ]);

    render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        category={sampleCategory}
      />,
    );

    const message = await screen.findByTestId('category-delete-no-candidates');
    expect(message.textContent).toBe(
      'Groceries is used by 2 flows. Create another Expense category first, then delete this one and move the flows to it.',
    );
    expect(
      screen.queryByRole('button', { name: /Delete Category/i }),
    ).toBeNull();
    expect(screen.queryByText(/permanently deleted/i)).toBeNull();
  });

  it('names the type and a single flow in the no-candidates message', async () => {
    const transfer = makeCategory({ typ: 'T', nm: 'Savings Moves' });
    mockBudgetTrackerService.flows$ = of([
      { id: 'item-1', nm: 'To savings', cat: 'cat-1' } as Flow,
    ]);
    mockBudgetTrackerService.categories$ = of([transfer]);

    render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        category={transfer}
      />,
    );

    expect(
      (await screen.findByTestId('category-delete-no-candidates')).textContent,
    ).toBe(
      'Savings Moves is used by 1 flow. Create another Transfer category first, then delete this one and move the flow to it.',
    );
  });

  it('shows no picker when no flows use the category and confirms with no replacement', async () => {
    mockBudgetTrackerService.categories$ = of([
      sampleCategory,
      makeCategory({ id: 'cat-3', nm: 'Dining Out' }),
    ]);
    const onConfirm = vi.fn().mockResolvedValue(undefined);

    render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        category={sampleCategory}
      />,
    );

    const confirm = await screen.findByRole('button', {
      name: /Delete Category/i,
    });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByText('Replacement Category')).toBeNull();
    fireEvent.click(confirm);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(undefined));
  });
});
