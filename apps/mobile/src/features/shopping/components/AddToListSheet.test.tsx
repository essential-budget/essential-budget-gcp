/**
 * AddToListSheet: the one drop surface for recipes AND past receipts (plan
 * Section 11; D16). Verifies it lists active recipes and parsed product receipts,
 * filters out archived recipes + still-parsing / empty receipts, multi-selects,
 * switches sources via the segment, disables Save with nothing selected, and on
 * Save calls the right materialize handler with the selected ids (recipes carry
 * no explicit scale; receipts are id-only) then closes.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Recipe, Receipt } from '@my-eb-app/shared/schemas/budget-tracker';

const h = vi.hoisted(() => ({
  useRecipes: vi.fn(),
  useReceipts: vi.fn(),
}));

// StandardModalLayout: expose title + Save (with saveDisabled) + the children.
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children, onSave, saveDisabled }: any) =>
    isOpen ? (
      <div>
        <div>{title}</div>
        {children}
        <button disabled={saveDisabled} onClick={onSave}>
          Save
        </button>
      </div>
    ) : null,
}));

vi.mock('@ionic/react', () => ({
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonCheckbox: ({ onIonChange, checked, ...rest }: any) => (
    <input
      type="checkbox"
      aria-label={rest['aria-label']}
      checked={!!checked}
      onChange={() => onIonChange?.({})}
    />
  ),
  IonSegment: ({ children, onIonChange }: any) => (
    <div data-testid="segment">
      {children}
      <button
        aria-label="to-receipts"
        onClick={() => onIonChange?.({ detail: { value: 'receipts' } })}
      />
      <button
        aria-label="to-recipes"
        onClick={() => onIonChange?.({ detail: { value: 'recipes' } })}
      />
    </div>
  ),
  IonSegmentButton: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('@/features/recipes/hooks/useRecipes', () => ({
  useRecipes: h.useRecipes,
}));
vi.mock('@/features/receipts/hooks/useReceipts', () => ({
  useReceipts: h.useReceipts,
}));

import AddToListSheet from './AddToListSheet';

const recipe = (over: Partial<Recipe> = {}): Recipe => ({
  id: 'r1',
  bgt: 'b1',
  title: 'Pasta',
  arch: false,
  sort: 0,
  ingredientCount: 3,
  cre: new Date(),
  upd: new Date(),
  ver: 1,
  ...over,
});

const receipt = (over: Partial<Receipt> = {}): Receipt => ({
  id: 'rc1',
  bgt: 'b1',
  pst: 'C',
  lineCount: 4,
  mer: 'Trader Joes',
  tot: 4200,
  cur: 'USD',
  dismissed: [],
  corrected: false,
  review: false,
  segs: 1,
  src: 'camera',
  pdf: false,
  cre: new Date(),
  upd: new Date(),
  ver: 1,
  ...over,
});

// The two confirm-handler prop signatures, so a `vi.fn` mock typechecks against
// the strict `AddToListSheet` props (a bare `vi.fn()` infers a too-loose type).
type ConfirmRecipesFn = (
  recipes: Array<{ recipeId: string; scale?: number }>,
) => Promise<unknown>;
type ConfirmReceiptsFn = (receiptIds: string[]) => Promise<unknown>;

function setup(
  over: {
    recipes?: Recipe[];
    recipesLoading?: boolean;
    receipts?: Receipt[];
    receiptsLoading?: boolean;
    onConfirmRecipes?: ConfirmRecipesFn;
    onConfirmReceipts?: ConfirmReceiptsFn;
    onClose?: () => void;
  } = {},
) {
  h.useRecipes.mockReturnValue({
    recipes: over.recipes ?? [recipe()],
    isLoading: over.recipesLoading ?? false,
  });
  h.useReceipts.mockReturnValue({
    receipts: over.receipts ?? [receipt()],
    isLoading: over.receiptsLoading ?? false,
  });
  const onConfirmRecipes: ConfirmRecipesFn =
    over.onConfirmRecipes ?? vi.fn(async () => {});
  const onConfirmReceipts: ConfirmReceiptsFn =
    over.onConfirmReceipts ?? vi.fn(async () => {});
  const onClose = over.onClose ?? vi.fn();
  render(
    <AddToListSheet
      isOpen
      onClose={onClose}
      budgetId="b1"
      onConfirmRecipes={onConfirmRecipes}
      onConfirmReceipts={onConfirmReceipts}
    />,
  );
  return { onConfirmRecipes, onConfirmReceipts, onClose };
}

describe('AddToListSheet', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists active recipes (archived hidden) on the default segment', () => {
    setup({
      recipes: [
        recipe({ id: 'r1', title: 'Pasta' }),
        recipe({ id: 'r2', title: 'Old', arch: true }),
      ],
    });
    expect(screen.getByLabelText('Select Pasta')).toBeInTheDocument();
    expect(screen.queryByLabelText('Select Old')).not.toBeInTheDocument();
  });

  it('disables Save until something is selected, then enables it', () => {
    setup();
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Select Pasta'));
    expect(save).toBeEnabled();
  });

  it('confirms the selected recipes (id-only, no explicit scale) and closes', async () => {
    const { onConfirmRecipes, onClose } = setup({
      recipes: [
        recipe({ id: 'r1', title: 'Pasta' }),
        recipe({ id: 'r2', title: 'Tacos' }),
      ],
    });
    fireEvent.click(screen.getByLabelText('Select Pasta'));
    fireEvent.click(screen.getByLabelText('Select Tacos'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(onConfirmRecipes).toHaveBeenCalledWith([
        { recipeId: 'r1' },
        { recipeId: 'r2' },
      ]),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('switches to receipts and only offers parsed product receipts', () => {
    setup({
      receipts: [
        receipt({ id: 'rc1', mer: 'Trader Joes' }),
        receipt({ id: 'rc2', mer: 'Pending', pst: 'P', lineCount: 0 }),
        receipt({ id: 'rc3', mer: 'Empty', pst: 'C', lineCount: 0 }),
      ],
    });
    fireEvent.click(screen.getByLabelText('to-receipts'));
    expect(screen.getByLabelText('Select Trader Joes')).toBeInTheDocument();
    expect(screen.queryByLabelText('Select Pending')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Select Empty')).not.toBeInTheDocument();
  });

  it('confirms the selected receipts (ids only) and closes', async () => {
    const { onConfirmReceipts, onClose } = setup({
      receipts: [
        receipt({ id: 'rc1', mer: 'Trader Joes' }),
        receipt({ id: 'rc2', mer: 'Costco' }),
      ],
    });
    fireEvent.click(screen.getByLabelText('to-receipts'));
    fireEvent.click(screen.getByLabelText('Select Costco'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(onConfirmReceipts).toHaveBeenCalledWith(['rc2']),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('toggling a selection off removes it', () => {
    setup();
    const box = screen.getByLabelText('Select Pasta');
    fireEvent.click(box); // select
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    fireEvent.click(box); // deselect
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('shows the empty recipe hint when there are no recipes', () => {
    setup({ recipes: [] });
    expect(screen.getByText(/No recipes yet/i)).toBeInTheDocument();
  });

  it('shows the empty receipt hint when there are no parsed receipts', () => {
    setup({ receipts: [] });
    fireEvent.click(screen.getByLabelText('to-receipts'));
    expect(screen.getByText(/No scanned receipts yet/i)).toBeInTheDocument();
  });
});
