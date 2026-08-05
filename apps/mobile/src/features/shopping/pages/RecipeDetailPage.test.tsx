/**
 * RecipeDetailPage: one recipe priced in the viewer's context (plan sections
 * 7.3, 11). Covers loading/error/not-found, the header meta line, the ingredient
 * price cells (your price, a community estimate with its geo level, the unpriced
 * "Scan to see your price" affordance - never $0.00), instructions, and the edit
 * + delete actions over the reconciled `useRecipeDetail` store.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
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
// The gallery has its own suite; stubbing it here keeps the page test from
// pulling in the fullscreen overlay context and the shared image deck.
vi.mock('../components/RecipeImageGallery', () => ({
  RecipeImageGallery: ({
    images,
    imageUrl,
    onDelete,
    onSetPrimary,
  }: {
    images: Array<{ id: string }>;
    imageUrl: (id: string, variant: 'image' | 'thumb') => string;
    onDelete: (id: string) => void;
    onSetPrimary: (id: string) => void;
  }) => (
    <div
      data-testid="recipe-gallery-stub"
      data-urls={images.map((i) => i.id).join(',')}
    >
      {images.length}
      {images.map((i) => (
        <img
          key={i.id}
          data-testid={`gallery-img-${i.id}`}
          src={imageUrl(i.id, 'image')}
        />
      ))}
      <button data-testid="stub-delete" onClick={() => onDelete('img-1')} />
      <button
        data-testid="stub-primary"
        onClick={() => onSetPrimary('img-2')}
      />
    </div>
  ),
}));
// Photo bytes come back as object URLs from an authenticated fetch; the hook
// has its own suite, and stubbing it here keeps this file off the network.
const photoUrls = vi.hoisted(() => ({
  value: { urls: {} as Record<string, string>, ready: false },
}));
vi.mock('@/features/recipes/hooks/useRecipePhotoUrls', () => ({
  useRecipePhotoUrls: () => photoUrls.value,
}));
// The capture menu reads AppContext and the camera; it has its own suite.
vi.mock('../components/AddRecipePhotoMenu', () => ({
  default: ({
    isOpen,
    onClose,
    onTakePhoto,
    onChooseLibrary,
    onPickFiles,
    onDropFiles,
  }: {
    isOpen: boolean;
    onClose: () => void;
    onTakePhoto: () => void;
    onChooseLibrary: () => void;
    onPickFiles: () => void;
    onDropFiles: (files: File[]) => void;
  }) =>
    isOpen ? (
      <div data-testid="recipe-photo-menu">
        <button data-testid="menu-close" onClick={onClose} />
        <button data-testid="menu-take-photo" onClick={onTakePhoto} />
        <button data-testid="menu-library" onClick={onChooseLibrary} />
        <button data-testid="menu-pick-files" onClick={onPickFiles} />
        <button data-testid="menu-drop-files" onClick={() => onDropFiles([])} />
      </div>
    ) : null,
}));
const premium = { isPremium: true };
vi.mock('@/core/features/subscription/hooks/useSubscriptionInfo', () => ({
  useSubscriptionInfo: () => ({ isPremium: premium.isPremium }),
}));
vi.mock(
  '@/core/features/subscription/components/SubscribeToPremiumModal',
  () => ({
    SubscribeToPremiumModal: () => null,
  }),
);
const { prepareReceiptFiles } = vi.hoisted(() => ({
  prepareReceiptFiles: vi.fn(async () => []),
}));
const capture = vi.hoisted(() => ({
  captureFromCamera: vi.fn(async () => [] as unknown[]),
  pickFromLibrary: vi.fn(async () => [] as unknown[]),
  pickFiles: vi.fn(async () => [] as unknown[]),
}));
vi.mock('@/features/receipts/hooks/useReceiptCapture', () => ({
  useReceiptCapture: () => capture,
  prepareReceiptFiles,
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
  // `duration` is dropped rather than spread so it does not land on the div as
  // an unknown DOM attribute. The dismiss button stands in for the real toast's
  // own dismissal, which jsdom cannot deliver: IonToast is a custom element, so
  // React never wires `onDidDismiss` ("Unknown event handler property").
  IonToast: ({
    isOpen,
    message,
    duration: _duration,
    onDidDismiss,
    ...rest
  }: any) =>
    isOpen ? (
      <div {...rest}>
        {message}
        <button data-testid="toast-dismiss" onClick={onDidDismiss} />
      </div>
    ) : null,
  IonButtons: ({ children }: any) => <div>{children}</div>,
  IonButton: ({ children, onClick, ...rest }: any) => (
    <button aria-label={rest['aria-label']} onClick={onClick}>
      {children}
    </button>
  ),
  IonIcon: () => <span />,
}));

import RecipeDetailPage from './RecipeDetailPage';

/** What `useApiRequest` hands back for an upload: absent on a thrown failure. */
type UploadPhotoResult =
  | { ok: boolean; data?: { accepted: boolean; message: string } }
  | undefined;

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
  images: [],
  ...over,
});

function mockHook(over: Record<string, unknown> = {}) {
  const base = {
    detail: detail(),
    isLoading: false,
    error: null,
    images: [],
    reload: vi.fn(),
    saveRecipe: vi.fn(async () => {}),
    deleteRecipe: vi.fn(async () => {}),
    // `useApiRequest`'s result shape, which the page reads to tell a moderation
    // refusal (`ok` with `accepted: false`) from a real failure. Typed here
    // rather than inferred, because `async () => {}` infers Promise<void> and
    // every `mockResolvedValue` of a real result is then a type error.
    uploadPhoto: vi.fn(
      async (): Promise<UploadPhotoResult> => undefined,
    ) as Mock<(base64: string, mime: string) => Promise<UploadPhotoResult>>,
    deletePhoto: vi.fn(async () => {}),
    setPrimaryPhoto: vi.fn(async () => {}),
    ...over,
  };
  h.useRecipeDetail.mockReturnValue(base);
  return base;
}

describe('RecipeDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset here rather than at the end of the free-user test: a restore that
    // lives inside the test that changed it does not run if that test fails,
    // and every later test then silently runs as a free user.
    premium.isPremium = true;
  });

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

describe('the gallery callbacks reach the hook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    premium.isPremium = true;
  });

  it('deletes and promotes the photo the gallery names', () => {
    const hook = mockHook();
    render(<RecipeDetailPage />);

    fireEvent.click(screen.getByTestId('stub-delete'));
    expect(hook.deletePhoto).toHaveBeenCalledWith('img-1');

    fireEvent.click(screen.getByTestId('stub-primary'));
    expect(hook.setPrimaryPhoto).toHaveBeenCalledWith('img-2');
  });

  it('opens the capture menu from the toolbar for a premium user', () => {
    mockHook();
    render(<RecipeDetailPage />);
    fireEvent.click(screen.getByTestId('recipe-add-photo'));
    expect(screen.getByTestId('recipe-photo-menu')).toBeTruthy();
  });

  it('closes the capture menu when it asks to be closed', () => {
    // Dismissing the sheet has to actually clear the state, or the menu can
    // never be reopened from the toolbar.
    mockHook();
    render(<RecipeDetailPage />);
    fireEvent.click(screen.getByTestId('recipe-add-photo'));
    expect(screen.getByTestId('recipe-photo-menu')).toBeTruthy();

    fireEvent.click(screen.getByTestId('menu-close'));
    expect(screen.queryByTestId('recipe-photo-menu')).toBeNull();

    fireEvent.click(screen.getByTestId('recipe-add-photo'));
    expect(screen.getByTestId('recipe-photo-menu')).toBeTruthy();
  });

  it('shows the paywall instead of the menu for a free user', async () => {
    // The gate is on the toolbar action now, so a free user never reaches the
    // picker and is never asked to choose a photo the server would refuse.
    premium.isPremium = false;
    mockHook();
    render(<RecipeDetailPage />);
    fireEvent.click(screen.getByTestId('recipe-add-photo'));
    expect(screen.queryByTestId('recipe-photo-menu')).toBeNull();
  });

  it('uploads nothing when the picker is cancelled', async () => {
    const hook = mockHook();
    render(<RecipeDetailPage />);
    fireEvent.click(screen.getByTestId('recipe-add-photo'));

    fireEvent.click(screen.getByTestId('menu-take-photo'));
    await waitFor(() => expect(capture.captureFromCamera).toHaveBeenCalled());

    fireEvent.click(screen.getByTestId('menu-library'));
    await waitFor(() => expect(capture.pickFromLibrary).toHaveBeenCalled());

    fireEvent.click(screen.getByTestId('menu-pick-files'));
    await waitFor(() => expect(capture.pickFiles).toHaveBeenCalled());

    fireEvent.click(screen.getByTestId('menu-drop-files'));
    await waitFor(() => expect(prepareReceiptFiles).toHaveBeenCalledTimes(0));

    // Every source was reached and none of them uploaded, because each
    // resolved to an empty selection: cancelling the picker must not call the
    // API.
    await waitFor(() => expect(hook.uploadPhoto).not.toHaveBeenCalled());
  });
});

describe('a refused photo is not an error', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    premium.isPremium = true;
  });

  it('shows the refusal as a plain notice, not through the error path', async () => {
    // The user chose a picture the app cannot use. That is an ordinary answer,
    // so it must not arrive as a red "Failed to..." toast, and the request
    // itself must not be a 4xx that the browser logs as a failed resource.
    const hook = mockHook();
    hook.uploadPhoto.mockResolvedValue({
      ok: true,
      data: {
        accepted: false,
        message: 'We could not use that picture. Please try a different one.',
      },
    });
    capture.pickFiles.mockResolvedValueOnce([
      { images: [{ base64: 'A', mimeType: 'image/jpeg' }] },
    ]);

    render(<RecipeDetailPage />);
    fireEvent.click(screen.getByTestId('recipe-add-photo'));
    fireEvent.click(screen.getByTestId('menu-pick-files'));

    await waitFor(() =>
      expect(screen.getByTestId('recipe-photo-refused')).toBeTruthy(),
    );
  });

  it('clears the refusal on dismiss, so the next refusal notifies again', async () => {
    // The notice is driven by `refusal !== null`. If dismissing did not clear
    // it, the state would stay set and a SECOND refusal carrying the same
    // message would change nothing observable: the user would choose another
    // unusable picture and be told nothing at all.
    const hook = mockHook();
    hook.uploadPhoto.mockResolvedValue({
      ok: true,
      data: { accepted: false, message: 'We could not use that picture.' },
    });
    capture.pickFiles.mockResolvedValue([
      { images: [{ base64: 'A', mimeType: 'image/jpeg' }] },
    ]);

    render(<RecipeDetailPage />);
    fireEvent.click(screen.getByTestId('recipe-add-photo'));
    fireEvent.click(screen.getByTestId('menu-pick-files'));
    await waitFor(() =>
      expect(screen.getByTestId('recipe-photo-refused')).toBeTruthy(),
    );

    fireEvent.click(screen.getByTestId('toast-dismiss'));
    expect(screen.queryByTestId('recipe-photo-refused')).toBeNull();

    fireEvent.click(screen.getByTestId('menu-pick-files'));
    await waitFor(() =>
      expect(screen.getByTestId('recipe-photo-refused')).toBeTruthy(),
    );
  });

  it('stops the batch at the first refusal', async () => {
    // If one picture was not usable the rest very likely came from the same
    // place, and a burst of refusal notices would be worse than one.
    const hook = mockHook();
    hook.uploadPhoto.mockResolvedValue({
      ok: true,
      data: { accepted: false, message: 'no' },
    });
    capture.pickFiles.mockResolvedValueOnce([
      {
        images: [
          { base64: 'A', mimeType: 'image/jpeg' },
          { base64: 'B', mimeType: 'image/jpeg' },
        ],
      },
    ]);

    render(<RecipeDetailPage />);
    fireEvent.click(screen.getByTestId('recipe-add-photo'));
    fireEvent.click(screen.getByTestId('menu-pick-files'));

    await waitFor(() => expect(hook.uploadPhoto).toHaveBeenCalledTimes(1));
  });
});

describe('photo bytes reach the gallery as object URLs (P.10)', () => {
  const IMG = { id: 'img-1', sort: 0, prim: true, w: 1, h: 1, bytes: 1 };

  beforeEach(() => {
    vi.clearAllMocks();
    premium.isPremium = true;
    photoUrls.value = { urls: {}, ready: false };
  });

  it('renders no photos until every one has resolved', async () => {
    // The API path cannot be an `<img src>`: that route needs a bearer token a
    // browser image request does not send. Painting before the bytes resolve
    // would show broken images, which is the bug this wiring fixes.
    mockHook({ images: [IMG] });
    render(<RecipeDetailPage />);
    await waitFor(() =>
      expect(screen.getByTestId('recipe-gallery-stub')).toBeTruthy(),
    );
    expect(
      screen.getByTestId('recipe-gallery-stub').getAttribute('data-urls'),
    ).toBe('');
  });

  it('hands the gallery the resolved object URL, never the API path', async () => {
    photoUrls.value = { urls: { 'img-1': 'blob:resolved' }, ready: true };
    mockHook({ images: [IMG] });
    render(<RecipeDetailPage />);
    await waitFor(() =>
      expect(
        screen.getByTestId('recipe-gallery-stub').getAttribute('data-urls'),
      ).toBe('img-1'),
    );
    const src = screen.getByTestId('gallery-img-img-1').getAttribute('src');
    expect(src).toBe('blob:resolved');
    expect(src).not.toContain('/api/');
  });
});
