/**
 * RecipeDetailPage: one recipe priced in the viewer's context (plan sections
 * 7.3, 11). Covers loading/error/not-found, the header meta line, the ingredient
 * price cells (your price, a community estimate with its geo level, the unpriced
 * "Scan to see your price" affordance - never $0.00), instructions, and the edit
 * + delete actions over the reconciled `useRecipeDetail` store.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type {
  RecipeDetail,
  EnrichedRecipeIngredient,
} from '@my-eb-app/shared/schemas/budget-tracker';

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  goBack: vi.fn(),
  useRecipeDetail: vi.fn(),
  publishRecipe: vi.fn(async () => ({ slug: 's', title: 't' })),
  sharePublished: vi.fn(),
}));

vi.mock('react-router', () => ({
  useParams: () => ({ budgetId: 'b1', recipeId: 'r1' }),
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: h.navigate, goBack: h.goBack }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useSetAppHeaderConfig: () => vi.fn(),
}));
vi.mock('@/core/components/DelayedSpinner', () => ({
  default: () => <div>loading</div>,
}));
vi.mock('@/core/features/app/Routes', () => ({
  ROUTES: {
    BUDGET_TRACKER_RECEIPTS: '/tracker/budget/:budgetId/receipts',
    BUDGET_TRACKER_RECIPES: '/tracker/budget/:budgetId/recipes',
  },
}));
vi.mock('@/features/recipes/hooks/useRecipeDetail', () => ({
  useRecipeDetail: h.useRecipeDetail,
}));
vi.mock('../components/RecipeEditor', () => ({
  default: ({ isOpen, onClose, onSave }: any) =>
    isOpen ? (
      <div>
        <div>editor-open</div>
        <button
          onClick={() =>
            void onSave({ title: 'Edited' }, [{ nm: 'x', raw: 'x' }], 2)
          }
        >
          editor-save
        </button>
        <button onClick={onClose}>editor-close</button>
      </div>
    ) : null,
}));
vi.mock('../components/RecipeCostBar', () => ({
  default: ({ cost, hasIngredients }: any) =>
    hasIngredients ? <div>cost-bar-{cost.total}</div> : null,
}));
vi.mock('@/features/publishing/hooks/usePublishing', () => ({
  usePublishing: () => ({
    publishRecipe: h.publishRecipe,
    sharePublished: h.sharePublished,
  }),
}));
vi.mock('@/features/publishing/components/PublishSheet', () => ({
  default: ({ isOpen, onPublish, onClose, kind }: any) =>
    isOpen ? (
      <div>
        <div>publish-sheet-{kind}</div>
        <button onClick={() => void onPublish({})}>publish-confirm</button>
        <button onClick={onClose}>publish-close</button>
      </div>
    ) : null,
}));
vi.mock('@/core/components/ConfirmDeleteDialog', () => ({
  default: ({ isOpen, onConfirm, onClose, confirmLabel }: any) =>
    isOpen ? (
      <div>
        <button onClick={() => void onConfirm()}>{confirmLabel}</button>
        <button onClick={onClose}>cancel-delete</button>
      </div>
    ) : null,
}));

vi.mock('@ionic/react', () => ({
  IonPage: ({ children }: any) => <div>{children}</div>,
  IonHeader: ({ children }: any) => <div>{children}</div>,
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonButtons: ({ children }: any) => <div>{children}</div>,
  IonButton: ({ children, onClick, ...rest }: any) => (
    <button aria-label={rest['aria-label']} onClick={onClick}>
      {children}
    </button>
  ),
  IonIcon: () => <span />,
}));

import RecipeDetailPage from './RecipeDetailPage';

const ing = (
  over: Partial<EnrichedRecipeIngredient> = {},
): EnrichedRecipeIngredient => ({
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

const detail = (over: Partial<RecipeDetail> = {}): RecipeDetail => ({
  recipe: {
    id: 'r1',
    bgt: 'b1',
    title: 'Pasta',
    serv: 4,
    prep: 10,
    cook: 20,
    instr: 'Boil water.',
    arch: false,
    sort: 0,
    ingredientCount: 1,
    cre: new Date(),
    upd: new Date(),
    ver: 2,
  },
  ingredients: [ing()],
  cost: {
    total: 500,
    pricedCount: 1,
    unpricedCount: 0,
    approxCount: 0,
    cur: 'USD',
  },
  ...over,
});

function mockHook(over: Record<string, unknown> = {}) {
  const base = {
    detail: detail(),
    isLoading: false,
    error: null,
    reload: vi.fn(),
    saveRecipe: vi.fn(async () => {}),
    deleteRecipe: vi.fn(async () => {}),
    ...over,
  };
  h.useRecipeDetail.mockReturnValue(base);
  return base;
}

describe('RecipeDetailPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the spinner while first loading', () => {
    mockHook({ detail: null, isLoading: true });
    render(<RecipeDetailPage />);
    expect(screen.getByText('loading')).toBeInTheDocument();
  });

  it('shows a not-found state when the recipe is gone', () => {
    mockHook({ detail: null, isLoading: false });
    render(<RecipeDetailPage />);
    expect(screen.getByText(/could not be found/i)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Back to recipes'));
    expect(h.navigate).toHaveBeenCalledWith('/tracker/budget/b1/recipes');
  });

  it('shows the error state with a retry', () => {
    const hook = mockHook({ detail: null, error: 'nope' });
    render(<RecipeDetailPage />);
    expect(screen.getByText('nope')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Try again'));
    expect(hook.reload).toHaveBeenCalledOnce();
  });

  it('renders the header meta, instructions and the cost bar', () => {
    mockHook();
    render(<RecipeDetailPage />);
    expect(
      screen.getByText(/4 servings · 10 min prep · 20 min cook/),
    ).toBeInTheDocument();
    expect(screen.getByText('Boil water.')).toBeInTheDocument();
    expect(screen.getByText('cost-bar-500')).toBeInTheDocument();
  });

  it('labels the Ingredients and Instructions sections', () => {
    mockHook();
    render(<RecipeDetailPage />);
    expect(screen.getByText('Ingredients')).toBeInTheDocument();
    expect(screen.getByText('Instructions')).toBeInTheDocument();
  });

  it('shows no price for an unpriced ingredient (no $0.00, no scan)', () => {
    mockHook({
      detail: detail({ ingredients: [ing({ estSource: 'none' })] }),
    });
    render(<RecipeDetailPage />);
    // A plain ingredient row: the name shows, with no fabricated zero and no
    // tap-out-to-scan affordance.
    expect(screen.getByText('flour')).toBeInTheDocument();
    expect(
      screen.queryByText(/Scan to see your price/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/\$0\.00/)).not.toBeInTheDocument();
  });

  it('shows a personal price as a line total', () => {
    mockHook({
      detail: detail({
        ingredients: [
          ing({ estSource: 'personal', estUnitPrice: 250, lineTotal: 500 }),
        ],
      }),
    });
    render(<RecipeDetailPage />);
    expect(screen.getByText('$5.00')).toBeInTheDocument();
  });

  it('labels a community estimate with its geo level', () => {
    mockHook({
      detail: detail({
        ingredients: [
          ing({
            estSource: 'community',
            estUnitPrice: 300,
            lineTotal: 600,
            communityLevel: 'C',
          }),
        ],
      }),
    });
    render(<RecipeDetailPage />);
    expect(screen.getByText('$6.00')).toBeInTheDocument();
    expect(screen.getByText(/est\. your city/i)).toBeInTheDocument();
  });

  it('marks an approximate (cross-dimension) estimate', () => {
    mockHook({
      detail: detail({
        ingredients: [
          ing({ estSource: 'personal', estUnitPrice: 200, approx: true }),
        ],
      }),
    });
    render(<RecipeDetailPage />);
    expect(screen.getByText(/approx\./i)).toBeInTheDocument();
  });

  it('shows the empty-ingredients state and opens the editor', () => {
    mockHook({
      detail: detail({
        ingredients: [],
        cost: {
          total: 0,
          pricedCount: 0,
          unpricedCount: 0,
          approxCount: 0,
          cur: 'USD',
        },
      }),
    });
    render(<RecipeDetailPage />);
    expect(screen.getByText('No ingredients yet')).toBeInTheDocument();
    // The empty state replaces the list, so the Ingredients section heading is
    // not shown until there is something to label.
    expect(screen.queryByText('Ingredients')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Add ingredients'));
    expect(screen.getByText('editor-open')).toBeInTheDocument();
  });

  it('opens the editor from the edit button, saves, and closes', async () => {
    const hook = mockHook();
    render(<RecipeDetailPage />);
    fireEvent.click(screen.getByLabelText('Edit recipe'));
    expect(screen.getByText('editor-open')).toBeInTheDocument();

    fireEvent.click(screen.getByText('editor-save'));
    await waitFor(() => expect(hook.saveRecipe).toHaveBeenCalledOnce());
    expect(hook.saveRecipe).toHaveBeenCalledWith(
      { title: 'Edited' },
      [{ nm: 'x', raw: 'x' }],
      2,
    );

    fireEvent.click(screen.getByText('editor-close'));
    expect(screen.queryByText('editor-open')).not.toBeInTheDocument();
  });

  it('cancels a pending delete', () => {
    mockHook();
    render(<RecipeDetailPage />);
    fireEvent.click(screen.getByLabelText('Delete recipe'));
    fireEvent.click(screen.getByText('cancel-delete'));
    expect(screen.queryByText('cancel-delete')).not.toBeInTheDocument();
  });

  it('confirms a delete then returns to the list', async () => {
    const hook = mockHook();
    render(<RecipeDetailPage />);
    fireEvent.click(screen.getByLabelText('Delete recipe'));
    fireEvent.click(screen.getByText('Delete recipe', { selector: 'button' }));
    await waitFor(() => expect(hook.deleteRecipe).toHaveBeenCalledOnce());
    expect(h.navigate).toHaveBeenCalledWith('/tracker/budget/b1/recipes');
  });

  it('opens the publish sheet, publishes this recipe, and closes it', async () => {
    mockHook();
    render(<RecipeDetailPage />);
    fireEvent.click(screen.getByLabelText('Publish recipe'));
    expect(screen.getByText('publish-sheet-recipe')).toBeInTheDocument();
    fireEvent.click(screen.getByText('publish-confirm'));
    await waitFor(() => expect(h.publishRecipe).toHaveBeenCalledWith('r1', {}));
    fireEvent.click(screen.getByText('publish-close'));
    expect(screen.queryByText('publish-sheet-recipe')).not.toBeInTheDocument();
  });
});
