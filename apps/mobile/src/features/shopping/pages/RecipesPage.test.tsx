/**
 * RecipesPage: the recipe list surface (plan section 11). Mirrors the shopping
 * lists page behaviors over the reconciled `useRecipes` store: loading/error/
 * empty states, active vs archived, server-backed search filtering, opening a
 * recipe, the row actions (edit -> detail, archive/restore, delete), and create
 * via the editor (create header then replace ingredients).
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
import type { Recipe } from '@my-eb-app/shared/schemas/budget-tracker';

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  useRecipes: vi.fn(),
  setAppHeaderConfig: vi.fn(),
  searchRecipes: vi.fn(),
  replaceIngredients: vi.fn(),
  isPremium: vi.fn(() => true),
  presentApiError: vi.fn(),
  captureFromCamera: vi.fn(async () => [
    { base64: 'aW1n', mimeType: 'image/jpeg' },
  ]),
  pickFromLibrary: vi.fn(async () => [
    { images: [{ base64: 'lib', mimeType: 'image/jpeg' }], src: 'library' },
  ]),
  pickFiles: vi.fn(async () => [
    {
      images: [{ base64: 'doc', mimeType: 'image/jpeg' }],
      pdfBase64: 'cGRm',
      src: 'file',
    },
  ]),
}));

vi.mock('react-router', () => ({ useParams: () => ({ budgetId: 'b1' }) }));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: h.navigate }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useSetAppHeaderConfig: () => h.setAppHeaderConfig,
}));
vi.mock('@/core/components/DelayedSpinner', () => ({
  default: () => <div>loading</div>,
}));
vi.mock('@/core/features/app/Routes', () => ({
  ROUTES: {
    BUDGET_TRACKER_RECIPE_DETAIL: '/tracker/budget/:budgetId/recipes/:recipeId',
  },
}));
vi.mock('@/features/recipes/hooks/useRecipes', () => ({
  useRecipes: h.useRecipes,
}));
vi.mock('@/features/recipes/services/RecipeApiService', () => ({
  recipeApiService: {
    searchRecipes: h.searchRecipes,
    replaceIngredients: h.replaceIngredients,
  },
}));
// RecipeEditor: expose buttons that fire onSave (header + 1 ingredient) + onClose.
vi.mock('../components/RecipeEditor', () => ({
  default: ({ isOpen, onSave, onClose }: any) =>
    isOpen ? (
      <div>
        <button
          onClick={() =>
            onSave({ title: 'New', serv: 2 }, [{ nm: 'egg', raw: 'egg' }])
          }
        >
          editor-save
        </button>
        <button onClick={onClose}>editor-close</button>
      </div>
    ) : null,
}));
// ImportRecipeUrlSheet: expose an import button (fires onImport) + close.
vi.mock('../components/ImportRecipeUrlSheet', () => ({
  default: ({ isOpen, onImport, onClose }: any) =>
    isOpen ? (
      <div>
        <button onClick={() => onImport('https://example.com/r')}>
          import-save
        </button>
        <button onClick={onClose}>import-close</button>
      </div>
    ) : null,
}));
// StandardModalLayout: the scan capture sheet is the only one RecipesPage renders
// directly (RecipeEditor / ImportRecipeUrlSheet are mocked above). Render its
// children when open, plus a dismiss control standing in for the Close button.
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children, onClose }: any) =>
    isOpen ? (
      <div>
        {children}
        <button onClick={onClose}>scan-sheet-dismiss</button>
      </div>
    ) : null,
}));
vi.mock('@/core/features/subscription/hooks/useSubscriptionInfo', () => ({
  useSubscriptionInfo: () => ({
    subscriptionInfo: null,
    isPremium: h.isPremium(),
    hasActiveSubscription: h.isPremium(),
    canAccessPremiumFeatures: h.isPremium(),
  }),
}));
vi.mock(
  '@/core/features/subscription/components/SubscribeToPremiumModal',
  () => ({
    SubscribeToPremiumModal: ({ isOpen, onClose }: any) =>
      isOpen ? (
        <div>
          upgrade-modal
          <button onClick={onClose}>upgrade-close</button>
        </div>
      ) : null,
  }),
);
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentApiError: h.presentApiError }),
}));
vi.mock('@/features/receipts/hooks/useReceiptCapture', () => ({
  useReceiptCapture: () => ({
    captureFromCamera: h.captureFromCamera,
    pickFromLibrary: h.pickFromLibrary,
    pickFiles: h.pickFiles,
  }),
}));

vi.mock('@ionic/react', () => ({
  IonPage: ({ children }: any) => <div>{children}</div>,
  IonHeader: ({ children }: any) => <div>{children}</div>,
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children, onClick }: any) => (
    <div onClick={onClick}>{children}</div>
  ),
  IonItemSliding: ({ children }: any) => <div>{children}</div>,
  IonItemOptions: ({ children }: any) => <div>{children}</div>,
  IonItemOption: ({ children, onClick, ...rest }: any) => (
    <button aria-label={rest['aria-label']} onClick={onClick}>
      {children}
    </button>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
  IonIcon: () => <span />,
  IonFab: ({ children }: any) => <div>{children}</div>,
  IonFabButton: ({ children, onClick, ...rest }: any) => (
    <button aria-label={rest['aria-label']} onClick={onClick}>
      {children}
    </button>
  ),
  IonSegment: ({ children, onIonChange }: any) => (
    <div
      data-testid="segment"
      onClick={() => onIonChange?.({ detail: { value: 'archived' } })}
    >
      {children}
    </div>
  ),
  IonSegmentButton: ({ children }: any) => <div>{children}</div>,
}));

import RecipesPage from './RecipesPage';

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

interface HookShape {
  recipes: Recipe[] | null;
  isLoading: boolean;
  error: string | null;
  reload: ReturnType<typeof vi.fn>;
  createRecipe: ReturnType<typeof vi.fn>;
  deleteRecipe: ReturnType<typeof vi.fn>;
  renameRecipe: ReturnType<typeof vi.fn>;
  archiveRecipe: ReturnType<typeof vi.fn>;
  importRecipe: ReturnType<typeof vi.fn>;
  scanRecipe: ReturnType<typeof vi.fn>;
}

function mockHook(over: Partial<HookShape> = {}): HookShape {
  const base: HookShape = {
    recipes: [],
    isLoading: false,
    error: null,
    reload: vi.fn(),
    createRecipe: vi.fn(async () => recipe({ id: 'new-id' })),
    deleteRecipe: vi.fn(),
    renameRecipe: vi.fn(),
    archiveRecipe: vi.fn(),
    importRecipe: vi.fn(async () => recipe({ id: 'imported' })),
    scanRecipe: vi.fn(async () => recipe({ id: 'scanned' })),
    ...over,
  };
  h.useRecipes.mockReturnValue(base);
  return base;
}

/** The most recent config the page published to the shared AppHeader. Search
 * lives in the header now (the PlannerPage pattern), so tests drive it from the
 * published `onSearch` rather than an in-page searchbar. */
function lastHeaderConfig(): {
  featureName?: string;
  onSearch?: (q: string) => void;
  searchQuery?: string;
  filteredCount?: number;
} {
  const calls = h.setAppHeaderConfig.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : {};
}

describe('RecipesPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the spinner while first loading', () => {
    mockHook({ recipes: null, isLoading: true });
    render(<RecipesPage />);
    expect(screen.getByText('loading')).toBeInTheDocument();
  });

  it('shows the error state with a retry', () => {
    const reload = vi.fn();
    mockHook({ error: 'boom', reload });
    render(<RecipesPage />);
    expect(screen.getByText('boom')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Try again'));
    expect(reload).toHaveBeenCalledOnce();
  });

  it('shows the empty state and opens the create editor', async () => {
    const created = mockHook({ recipes: [] });
    render(<RecipesPage />);
    expect(screen.getByText('No recipes yet')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Create your first recipe'));
    fireEvent.click(screen.getByText('editor-save'));
    await waitFor(() => expect(created.createRecipe).toHaveBeenCalledOnce());
    // After creating the header, the typed ingredient is saved.
    expect(h.replaceIngredients).toHaveBeenCalledWith('b1', 'new-id', [
      { nm: 'egg', raw: 'egg' },
    ]);
  });

  it('opens the import sheet from the toolbar with no recipes yet', async () => {
    const hook = mockHook({ recipes: [] });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Import from a link'));
    fireEvent.click(screen.getByText('import-save'));
    await waitFor(() =>
      expect(hook.importRecipe).toHaveBeenCalledWith('https://example.com/r'),
    );
  });

  it('opens the import sheet from the toolbar when recipes exist', async () => {
    const hook = mockHook({ recipes: [recipe()] });
    render(<RecipesPage />);
    // The toolbar import button is always available.
    fireEvent.click(screen.getByLabelText('Import from a link'));
    fireEvent.click(screen.getByText('import-save'));
    await waitFor(() => expect(hook.importRecipe).toHaveBeenCalledOnce());
    // Closing the sheet hides it.
    fireEvent.click(screen.getByText('import-close'));
    expect(screen.queryByText('import-save')).not.toBeInTheDocument();
  });

  it('opens a recipe from its chevron, not a row-body tap', () => {
    mockHook({ recipes: [recipe({ title: 'Tacos' })] });
    render(<RecipesPage />);
    // Tapping the row body (the title) must not navigate; the chevron does.
    fireEvent.click(screen.getByText('Tacos'));
    expect(h.navigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Open Tacos'));
    expect(h.navigate).toHaveBeenCalledWith('/tracker/budget/b1/recipes/r1');
  });

  it('a free user tapping "Scan a recipe" sees the upgrade paywall (no capture)', () => {
    h.isPremium.mockReturnValue(false);
    mockHook({ recipes: [recipe()] });
    render(<RecipesPage />);
    // The toolbar Scan button is always available.
    fireEvent.click(screen.getByLabelText('Scan a recipe'));
    // Free -> the paywall, NOT the capture sheet.
    expect(screen.getByText('upgrade-modal')).toBeInTheDocument();
    expect(screen.queryByText('Take Photo')).not.toBeInTheDocument();
  });

  it('a premium user tapping "Scan a recipe" opens the capture sheet', () => {
    h.isPremium.mockReturnValue(true);
    mockHook({ recipes: [recipe()] });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Scan a recipe'));
    // Premium -> the capture options, NOT the paywall.
    expect(screen.getByText('Take Photo')).toBeInTheDocument();
    expect(screen.queryByText('upgrade-modal')).not.toBeInTheDocument();
  });

  it('scanning from the camera calls scanRecipe with the image and opens the new recipe', async () => {
    h.isPremium.mockReturnValue(true);
    const hook = mockHook({ recipes: [recipe()] });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Scan a recipe'));
    fireEvent.click(screen.getByText('Take Photo'));
    await waitFor(() =>
      expect(hook.scanRecipe).toHaveBeenCalledWith({ imageBase64: 'aW1n' }),
    );
    // On success it navigates to the scanned recipe's detail.
    await waitFor(() =>
      expect(h.navigate).toHaveBeenCalledWith(
        '/tracker/budget/b1/recipes/scanned',
      ),
    );
  });

  it('scanning a PDF from the file picker sends the pdfBase64', async () => {
    h.isPremium.mockReturnValue(true);
    const hook = mockHook({ recipes: [recipe()] });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Scan a recipe'));
    fireEvent.click(screen.getByText('Upload File or PDF'));
    await waitFor(() =>
      expect(hook.scanRecipe).toHaveBeenCalledWith({ pdfBase64: 'cGRm' }),
    );
  });

  it('scanning from the library sends the first picked image', async () => {
    h.isPremium.mockReturnValue(true);
    const hook = mockHook({ recipes: [recipe()] });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Scan a recipe'));
    fireEvent.click(screen.getByText('Choose from Library'));
    await waitFor(() =>
      expect(hook.scanRecipe).toHaveBeenCalledWith({ imageBase64: 'lib' }),
    );
  });

  it('dismissing the capture sheet closes it', () => {
    h.isPremium.mockReturnValue(true);
    mockHook({ recipes: [recipe()] });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Scan a recipe'));
    expect(screen.getByText('Take Photo')).toBeInTheDocument();
    fireEvent.click(screen.getByText('scan-sheet-dismiss'));
    expect(screen.queryByText('Take Photo')).not.toBeInTheDocument();
  });

  it('closing the upgrade paywall hides it', () => {
    h.isPremium.mockReturnValue(false);
    mockHook({ recipes: [recipe()] });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Scan a recipe'));
    expect(screen.getByText('upgrade-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByText('upgrade-close'));
    expect(screen.queryByText('upgrade-modal')).not.toBeInTheDocument();
  });

  it('a cancelled capture (no image) does not call scanRecipe', async () => {
    h.isPremium.mockReturnValue(true);
    h.captureFromCamera.mockResolvedValueOnce([]);
    const hook = mockHook({ recipes: [recipe()] });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Scan a recipe'));
    fireEvent.click(screen.getByText('Take Photo'));
    await waitFor(() => expect(h.captureFromCamera).toHaveBeenCalled());
    expect(hook.scanRecipe).not.toHaveBeenCalled();
    expect(h.navigate).not.toHaveBeenCalled();
  });

  it('routes a lapsed-premium 403 from the scan to the upgrade paywall', async () => {
    h.isPremium.mockReturnValue(true);
    mockHook({
      recipes: [recipe()],
      scanRecipe: vi.fn(async () => {
        throw new Error('Premium subscription required');
      }),
    });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Scan a recipe'));
    fireEvent.click(screen.getByText('Take Photo'));
    await waitFor(() =>
      expect(screen.getByText('upgrade-modal')).toBeInTheDocument(),
    );
    // The paywall IS the message here; a toast on top would double up.
    expect(h.presentApiError).not.toHaveBeenCalled();
  });

  // Every non-premium scan failure used to be swallowed: the hook suppresses its
  // own toast and this page's catch only matched /premium|subscription/, so an
  // unreadable photo, the daily limit and an exhausted AI budget all left the
  // screen unchanged. The page cannot claim the app tells you unless it does.
  it.each([
    [
      'an unreadable image (422)',
      "We couldn't read a recipe from that image. Try a clearer photo, or enter it manually.",
    ],
    ['the daily scan limit (429)', 'Too many scans. Try again in 12 minutes.'],
    ['an exhausted AI budget (429)', 'Monthly AI budget exceeded'],
  ])('surfaces %s to the user', async (_label, message) => {
    h.isPremium.mockReturnValue(true);
    mockHook({
      recipes: [recipe()],
      scanRecipe: vi.fn(async () => {
        throw new Error(message);
      }),
    });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Scan a recipe'));
    fireEvent.click(screen.getByText('Take Photo'));

    await waitFor(() => expect(h.presentApiError).toHaveBeenCalledOnce());
    expect(h.presentApiError).toHaveBeenCalledWith(
      expect.objectContaining({ message }),
      'scan recipe',
    );
    // A failed scan must not open the paywall or navigate anywhere.
    expect(screen.queryByText('upgrade-modal')).not.toBeInTheDocument();
    expect(h.navigate).not.toHaveBeenCalled();
  });

  it('re-enables the Scan button after a failed scan', async () => {
    h.isPremium.mockReturnValue(true);
    mockHook({
      recipes: [recipe()],
      scanRecipe: vi.fn(async () => {
        throw new Error('Server error. Please try again later.');
      }),
    });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Scan a recipe'));
    fireEvent.click(screen.getByText('Take Photo'));

    await waitFor(() => expect(h.presentApiError).toHaveBeenCalled());
    expect(screen.getByLabelText('Scan a recipe')).not.toBeDisabled();
  });

  it('offers Scan a recipe from the toolbar with no recipes yet', () => {
    h.isPremium.mockReturnValue(false);
    mockHook({ recipes: [] });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Scan a recipe'));
    expect(screen.getByText('upgrade-modal')).toBeInTheDocument();
  });

  it('opens the detail to edit via the row action', () => {
    mockHook({ recipes: [recipe()] });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Edit Pasta'));
    expect(h.navigate).toHaveBeenCalledWith('/tracker/budget/b1/recipes/r1');
  });

  it('switches to the archived segment', () => {
    mockHook({
      recipes: [recipe({ id: 'r2', title: 'Old', arch: true })],
    });
    render(<RecipesPage />);
    // The archived segment is offered because an archived recipe exists.
    fireEvent.click(screen.getByTestId('segment'));
    expect(screen.getByText('Old')).toBeInTheDocument();
  });

  it('opens and closes the create editor from the FAB', () => {
    mockHook({ recipes: [recipe()] });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('New recipe'));
    expect(screen.getByText('editor-save')).toBeInTheDocument();
    fireEvent.click(screen.getByText('editor-close'));
    expect(screen.queryByText('editor-save')).not.toBeInTheDocument();
  });

  it('publishes recipe search to the shared app header once recipes exist', () => {
    mockHook({ recipes: [recipe()] });
    render(<RecipesPage />);
    const config = lastHeaderConfig();
    expect(config.featureName).toBe('Recipes');
    expect(typeof config.onSearch).toBe('function');
  });

  it('does not offer header search until there are recipes', () => {
    mockHook({ recipes: [] });
    render(<RecipesPage />);
    const config = lastHeaderConfig();
    expect(config.featureName).toBe('Recipes');
    expect(config.onSearch).toBeUndefined();
  });

  it('shows no results gracefully when a search fails', async () => {
    mockHook({ recipes: [recipe({ title: 'Pasta' })] });
    h.searchRecipes.mockRejectedValue(new Error('search down'));
    render(<RecipesPage />);
    await act(async () => {
      lastHeaderConfig().onSearch?.('x');
    });
    // A failed search yields an empty hit set, not a crash.
    await waitFor(() =>
      expect(
        screen.getByText('No recipes match your search.'),
      ).toBeInTheDocument(),
    );
  });

  it('archives a recipe via the row action', () => {
    const hook = mockHook({ recipes: [recipe()] });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Archive Pasta'));
    expect(hook.archiveRecipe).toHaveBeenCalledWith('r1', true, 1);
  });

  it('deletes a recipe via the row action', () => {
    const hook = mockHook({ recipes: [recipe()] });
    render(<RecipesPage />);
    fireEvent.click(screen.getByLabelText('Delete Pasta'));
    expect(hook.deleteRecipe).toHaveBeenCalledWith('r1');
  });

  it('filters by the server search driven from the app header', async () => {
    mockHook({
      recipes: [
        recipe({ id: 'r1', title: 'Pasta' }),
        recipe({ id: 'r2', title: 'Tacos' }),
      ],
    });
    h.searchRecipes.mockResolvedValue([{ id: 'r2' }]);
    render(<RecipesPage />);
    await act(async () => {
      lastHeaderConfig().onSearch?.('tac');
    });
    await waitFor(() => {
      expect(h.searchRecipes).toHaveBeenCalledWith('b1', 'tac');
      expect(screen.queryByText('Pasta')).not.toBeInTheDocument();
      expect(screen.getByText('Tacos')).toBeInTheDocument();
    });
  });
});
