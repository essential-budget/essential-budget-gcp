/**
 * RecipeEditor: the create/edit form (plan sections 6.2, 7.3). Verifies it
 * pre-fills from an existing recipe + its ingredients, builds clean ingredient
 * entries from the typed lines (blank lines dropped), carries the recipe version
 * for optimistic concurrency, and supports add/remove lines.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type {
  Recipe,
  RecipeDetail,
  RecipeIngredientInput,
  UpdateRecipe,
} from '@my-eb-app/shared/schemas/budget-tracker';

/** A typed onSave mock so `.mock.calls[0]` indexes are well-typed. */
type SaveFn = (
  header: UpdateRecipe & { title: string },
  ingredients: RecipeIngredientInput[],
  ver?: number,
) => Promise<void>;
const makeOnSave = () => vi.fn<SaveFn>(async () => {});

// StandardModalLayout: expose title + a Save button that invokes onSave.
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

// The field info popovers render an Ionicon under @ionic/react, which this
// suite mocks; stub the popover so FieldLabel renders just its label here.
vi.mock('@/core/components/InfoPopover', () => ({
  default: () => null,
}));

vi.mock('@ionic/react', () => ({
  IonInput: ({ onIonInput, value, ...rest }: any) => (
    <input
      aria-label={rest['aria-label']}
      value={value ?? ''}
      onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonTextarea: ({ onIonInput, value, ...rest }: any) => (
    <textarea
      aria-label={rest['aria-label']}
      value={value ?? ''}
      onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonButton: ({ children, onClick, ...rest }: any) => (
    <button aria-label={rest['aria-label']} onClick={onClick}>
      {children}
    </button>
  ),
  IonIcon: () => <span />,
  IonReorder: () => <span />,
  IonReorderGroup: ({ children, onIonItemReorder }: any) => (
    <div
      data-testid="reorder"
      onClick={() =>
        onIonItemReorder?.({
          detail: { from: 0, to: 1, complete: () => {} },
        })
      }
    >
      {children}
    </div>
  ),
}));

import RecipeEditor from './RecipeEditor';

const recipe = (over: Partial<Recipe> = {}): Recipe => ({
  id: 'r1',
  bgt: 'b1',
  title: 'Pasta',
  serv: 4,
  prep: 10,
  cook: 20,
  instr: 'Boil water.',
  arch: false,
  sort: 0,
  ingredientCount: 2,
  cre: new Date(),
  upd: new Date(),
  ver: 3,
  ...over,
});

const ingredient = (
  over: Partial<RecipeDetail['ingredients'][number]> = {},
): RecipeDetail['ingredients'][number] => ({
  id: 'i1',
  recipeId: 'r1',
  bgt: 'b1',
  nm: 'flour',
  qty: 2,
  unit: 'cups',
  taxonomyVer: 1,
  sort: 0,
  cre: new Date(),
  estSource: 'none',
  ...over,
});

describe('RecipeEditor', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the create title and a blank line when no recipe is given', () => {
    render(
      <RecipeEditor isOpen onClose={vi.fn()} onSave={vi.fn(async () => {})} />,
    );
    expect(screen.getByText('New recipe')).toBeInTheDocument();
    expect(
      (screen.getByLabelText('Recipe title') as HTMLInputElement).value,
    ).toBe('');
  });

  it('pre-fills the header + ingredient lines when editing', () => {
    render(
      <RecipeEditor
        isOpen
        onClose={vi.fn()}
        recipe={recipe()}
        ingredients={[
          ingredient(),
          ingredient({ id: 'i2', nm: 'eggs', qty: 3, unit: undefined }),
        ]}
        onSave={vi.fn(async () => {})}
      />,
    );
    expect(screen.getByText('Edit recipe')).toBeInTheDocument();
    expect(
      (screen.getByLabelText('Recipe title') as HTMLInputElement).value,
    ).toBe('Pasta');
    expect((screen.getByLabelText('Servings') as HTMLInputElement).value).toBe(
      '4',
    );
    expect(
      (screen.getByLabelText('Ingredient 1') as HTMLInputElement).value,
    ).toBe('2 cups flour');
    expect(
      (screen.getByLabelText('Ingredient 2') as HTMLInputElement).value,
    ).toBe('3 eggs');
  });

  it('saves the header + non-blank ingredient entries and carries the version', async () => {
    const onSave = makeOnSave();
    render(
      <RecipeEditor
        isOpen
        onClose={vi.fn()}
        recipe={recipe()}
        ingredients={[ingredient(), ingredient({ id: 'i2', nm: 'eggs' })]}
        onSave={onSave}
      />,
    );
    // Blank out the second line; it must be dropped from the saved entries.
    fireEvent.change(screen.getByLabelText('Ingredient 2'), {
      target: { value: '   ' },
    });
    fireEvent.click(screen.getByText('Save'));

    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    const [header, entries, ver] = onSave.mock.calls[0];
    expect(header).toMatchObject({
      title: 'Pasta',
      serv: 4,
      instr: 'Boil water.',
    });
    expect(entries).toEqual([{ nm: '2 cups flour', raw: '2 cups flour' }]);
    expect(ver).toBe(3);
  });

  it('captures edits to prep, cook, and instructions', async () => {
    const onSave = makeOnSave();
    render(
      <RecipeEditor
        isOpen
        onClose={vi.fn()}
        recipe={recipe({ prep: undefined, cook: undefined, instr: undefined })}
        ingredients={[ingredient()]}
        onSave={onSave}
      />,
    );
    fireEvent.change(screen.getByLabelText('Recipe title'), {
      target: { value: 'Renamed' },
    });
    fireEvent.change(screen.getByLabelText('Prep minutes'), {
      target: { value: '5' },
    });
    fireEvent.change(screen.getByLabelText('Cook minutes'), {
      target: { value: '15' },
    });
    fireEvent.change(screen.getByLabelText('Instructions'), {
      target: { value: 'Mix and bake.' },
    });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0]).toMatchObject({
      title: 'Renamed',
      prep: 5,
      cook: 15,
      instr: 'Mix and bake.',
    });
  });

  it('reorders ingredient lines and keeps their text', async () => {
    const onSave = makeOnSave();
    render(
      <RecipeEditor
        isOpen
        onClose={vi.fn()}
        recipe={recipe()}
        ingredients={[
          ingredient({ id: 'i1', nm: 'flour', qty: 2, unit: 'cups' }),
          ingredient({ id: 'i2', nm: 'eggs', qty: 3, unit: undefined }),
        ]}
        onSave={onSave}
      />,
    );
    // Move line 1 below line 2; the saved order must reflect it.
    fireEvent.click(screen.getByTestId('reorder'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][1]).toEqual([
      { nm: '3 eggs', raw: '3 eggs' },
      { nm: '2 cups flour', raw: '2 cups flour' },
    ]);
  });

  it('clears optional numeric fields to null when emptied', async () => {
    const onSave = makeOnSave();
    render(
      <RecipeEditor
        isOpen
        onClose={vi.fn()}
        recipe={recipe()}
        ingredients={[ingredient()]}
        onSave={onSave}
      />,
    );
    fireEvent.change(screen.getByLabelText('Servings'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].serv).toBeNull();
  });

  it('adds and removes ingredient lines', () => {
    render(
      <RecipeEditor
        isOpen
        onClose={vi.fn()}
        recipe={recipe()}
        ingredients={[ingredient()]}
        onSave={vi.fn(async () => {})}
      />,
    );
    expect(screen.getByLabelText('Ingredient 1')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Add ingredient'));
    expect(screen.getByLabelText('Ingredient 2')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Remove ingredient 2'));
    expect(screen.queryByLabelText('Ingredient 2')).not.toBeInTheDocument();
  });

  it('keeps at least one line when removing the last ingredient', () => {
    render(
      <RecipeEditor
        isOpen
        onClose={vi.fn()}
        recipe={recipe()}
        ingredients={[ingredient()]}
        onSave={vi.fn(async () => {})}
      />,
    );
    fireEvent.click(screen.getByLabelText('Remove ingredient 1'));
    // A fresh blank line remains so the form is never empty.
    expect(screen.getByLabelText('Ingredient 1')).toBeInTheDocument();
    expect(
      (screen.getByLabelText('Ingredient 1') as HTMLInputElement).value,
    ).toBe('');
  });
});
