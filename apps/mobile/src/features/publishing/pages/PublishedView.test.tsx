/**
 * PublishedView (plan section 8, D8) - the PUBLIC consumer page. Verifies: it reads
 * the snapshot by slug and renders the items (+ recipe instructions / servings /
 * the publisher's opt-in rough total); a 404 / error shows the "not available"
 * state; "Add to my budget" routes a SIGNED-OUT viewer to login (with a return
 * URL) and does NOT open the import sheet; a SIGNED-IN viewer gets the ImportSheet
 * with only their EDITABLE budgets; importing navigates to the new list/recipe
 * detail in the chosen budget.
 *
 * The service, hook, app/auth contexts, router, navigation, ImportSheet, and Ionic
 * are mocked so the page's own state machine + wiring is what is under test.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { PublicSnapshotView } from '@my-eb-app/shared/schemas/budget-tracker';

const h = vi.hoisted(() => ({
  getPublicSnapshot: vi.fn(),
  importSnapshot: vi.fn(async () => ({ kind: 'list', id: 'new-1' })),
  navigate: vi.fn(),
  push: vi.fn(),
  user: { uid: 'u1' } as { uid: string } | null,
  budgets: [
    { id: 'b1', nm: 'Home', perm: 'owner' },
    { id: 'b2', nm: 'Shared view', perm: 'view' },
    { id: 'b3', nm: 'Editable', perm: 'edit' },
  ] as Array<{ id: string; nm: string; perm: string }> | null,
}));

vi.mock('react-router', () => ({
  useParams: () => ({ slug: 'my-list-abc' }),
  useHistory: () => ({ push: h.push }),
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: h.navigate }),
}));
vi.mock('@/core/features/app/Routes', () => ({
  ROUTES: {
    LOGIN: '/login',
    BUDGET_TRACKER_RECIPE_DETAIL: '/tracker/budget/:budgetId/recipes/:recipeId',
    BUDGET_TRACKER_SHOPPING_LIST_DETAIL:
      '/tracker/budget/:budgetId/shopping-lists/:listId',
  },
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgets: h.budgets }),
}));
vi.mock('@/core/features/user-account/contexts/AuthContext', () => ({
  useAuth: () => ({ user: h.user }),
}));
vi.mock('@/core/components/AppHeader/AppHeader', () => ({
  default: () => <div data-testid="app-header" />,
}));
vi.mock('../services/PublishingApiService', () => ({
  publishingApiService: {
    getPublicSnapshot: h.getPublicSnapshot,
    publicImageUrl: (slug: string, imageId: string, variant: string) =>
      `/api/published/${slug}/images/${imageId}/${variant}`,
  },
}));
// The gallery has its own suite; a stub here reports exactly what the page
// handed it, which is what this page is responsible for.
vi.mock('@/features/shopping/components/RecipeImageGallery', () => ({
  RecipeImageGallery: ({
    images,
    imageUrl,
    canEdit,
  }: {
    images: Array<{ id: string; prim: boolean }>;
    imageUrl: (id: string, v: 'image' | 'thumb') => string;
    canEdit?: boolean;
  }) =>
    images.length === 0 ? null : (
      <div data-testid="published-gallery" data-can-edit={String(canEdit)}>
        {images.map((i) => (
          <img
            key={i.id}
            data-testid={`published-photo-${i.id}`}
            src={imageUrl(i.id, 'image')}
          />
        ))}
      </div>
    ),
}));
vi.mock('../hooks/usePublishing', () => ({
  usePublishing: () => ({ importSnapshot: h.importSnapshot }),
}));
// Render ImportSheet as a thin harness: shows the budget ids it was given and an
// "import" button that drives onImport with the first one.
vi.mock('../components/ImportSheet', () => ({
  default: ({ isOpen, budgets, onImport, onClose }: any) =>
    isOpen ? (
      <div data-testid="import-sheet">
        <span>budgets:{budgets.map((b: any) => b.id).join(',')}</span>
        <button onClick={() => void onImport(budgets[0].id)}>do-import</button>
        <button onClick={() => onClose()}>close-sheet</button>
      </div>
    ) : null,
}));
vi.mock('@ionic/react', () => ({
  IonPage: ({ children }: any) => <div>{children}</div>,
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <ul>{children}</ul>,
  IonItem: ({ children }: any) => <li>{children}</li>,
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonIcon: () => <span />,
  IonSpinner: () => <span>spinner</span>,
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
}));

import PublishedView from './PublishedView';

const LIST_VIEW: PublicSnapshotView = {
  slug: 'my-list-abc',
  kind: 'list',
  title: 'Weekly groceries',
  snapshot: {
    kind: 'list',
    title: 'Weekly groceries',
    items: [
      { nm: 'Milk', qty: 2, unit: 'gal' },
      { nm: 'Eggs', qty: 1 },
    ],
  },
};

const RECIPE_VIEW: PublicSnapshotView = {
  slug: 'soup-xyz',
  kind: 'recipe',
  title: 'Tomato soup',
  snapshot: {
    kind: 'recipe',
    title: 'Tomato soup',
    items: [{ nm: 'Tomatoes', qty: 4 }],
    instructions: 'Simmer everything.',
    servings: 4,
    headlineTotal: 650,
  },
};

describe('PublishedView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.user = { uid: 'u1' };
    h.budgets = [
      { id: 'b1', nm: 'Home', perm: 'owner' },
      { id: 'b2', nm: 'Shared view', perm: 'view' },
      { id: 'b3', nm: 'Editable', perm: 'edit' },
    ];
    h.importSnapshot.mockResolvedValue({ kind: 'list', id: 'new-1' });
  });

  it('shows a loading state, then renders the list items', async () => {
    h.getPublicSnapshot.mockResolvedValueOnce(LIST_VIEW);
    render(<PublishedView />);
    expect(screen.getByText('spinner')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByText('Weekly groceries')).toBeTruthy(),
    );
    expect(screen.getByText('Milk')).toBeTruthy();
    expect(screen.getByText('Eggs')).toBeTruthy();
    expect(screen.getByText('2 gal')).toBeTruthy(); // qty + unit
  });

  it('renders recipe instructions, servings, and the opt-in rough total', async () => {
    h.getPublicSnapshot.mockResolvedValueOnce(RECIPE_VIEW);
    render(<PublishedView />);
    await waitFor(() => expect(screen.getByText('Tomato soup')).toBeTruthy());
    expect(screen.getByText('Simmer everything.')).toBeTruthy();
    expect(screen.getByText('Serves 4')).toBeTruthy();
    expect(screen.getByText(/About \$6\.50/)).toBeTruthy();
    expect(screen.getByText('Ingredients')).toBeTruthy();
  });

  it('shows the not-available state for an unknown slug (null)', async () => {
    h.getPublicSnapshot.mockResolvedValueOnce(null);
    render(<PublishedView />);
    await waitFor(() => expect(screen.getByText('Not available')).toBeTruthy());
  });

  it('shows the not-available state when the read throws', async () => {
    h.getPublicSnapshot.mockRejectedValueOnce(new Error('boom'));
    render(<PublishedView />);
    await waitFor(() => expect(screen.getByText('Not available')).toBeTruthy());
  });

  it('routes a signed-out viewer to login (with a return url) on Add, not the sheet', async () => {
    h.user = null;
    h.getPublicSnapshot.mockResolvedValueOnce(LIST_VIEW);
    render(<PublishedView />);
    await waitFor(() =>
      expect(screen.getByText('Weekly groceries')).toBeTruthy(),
    );
    fireEvent.click(screen.getByText('Add to my budget'));
    expect(h.push).toHaveBeenCalledWith(
      expect.stringContaining('/login?redirect='),
    );
    expect(screen.queryByTestId('import-sheet')).toBeNull();
  });

  it('opens the import sheet with EDITABLE budgets only for a signed-in viewer', async () => {
    h.getPublicSnapshot.mockResolvedValueOnce(LIST_VIEW);
    render(<PublishedView />);
    await waitFor(() =>
      expect(screen.getByText('Weekly groceries')).toBeTruthy(),
    );
    fireEvent.click(screen.getByText('Add to my budget'));
    // b2 (view-only) must be filtered out; owner + edit remain.
    expect(screen.getByText('budgets:b1,b3')).toBeTruthy();
  });

  it('closes the import sheet without importing', async () => {
    h.getPublicSnapshot.mockResolvedValueOnce(LIST_VIEW);
    render(<PublishedView />);
    await waitFor(() =>
      expect(screen.getByText('Weekly groceries')).toBeTruthy(),
    );
    fireEvent.click(screen.getByText('Add to my budget'));
    expect(screen.getByTestId('import-sheet')).toBeTruthy();
    fireEvent.click(screen.getByText('close-sheet'));
    await waitFor(() =>
      expect(screen.queryByTestId('import-sheet')).toBeNull(),
    );
    expect(h.importSnapshot).not.toHaveBeenCalled();
  });

  it('navigates to the new list detail after importing', async () => {
    h.getPublicSnapshot.mockResolvedValueOnce(LIST_VIEW);
    h.importSnapshot.mockResolvedValueOnce({ kind: 'list', id: 'list-9' });
    render(<PublishedView />);
    await waitFor(() =>
      expect(screen.getByText('Weekly groceries')).toBeTruthy(),
    );
    fireEvent.click(screen.getByText('Add to my budget'));
    fireEvent.click(screen.getByText('do-import'));
    await waitFor(() =>
      expect(h.importSnapshot).toHaveBeenCalledWith('b1', 'my-list-abc'),
    );
    expect(h.navigate).toHaveBeenCalledWith(
      '/tracker/budget/b1/shopping-lists/list-9',
    );
  });

  it('navigates to the new recipe detail when a recipe is imported', async () => {
    h.getPublicSnapshot.mockResolvedValueOnce(RECIPE_VIEW);
    h.importSnapshot.mockResolvedValueOnce({ kind: 'recipe', id: 'rec-9' });
    render(<PublishedView />);
    await waitFor(() => expect(screen.getByText('Tomato soup')).toBeTruthy());
    fireEvent.click(screen.getByText('Add to my budget'));
    fireEvent.click(screen.getByText('do-import'));
    await waitFor(() =>
      expect(h.navigate).toHaveBeenCalledWith(
        '/tracker/budget/b1/recipes/rec-9',
      ),
    );
  });
});

describe('the publisher photos on the public page (P.9c)', () => {
  const IMG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const IMG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const WITH_PHOTOS: PublicSnapshotView = {
    ...RECIPE_VIEW,
    snapshot: {
      ...RECIPE_VIEW.snapshot,
      images: [
        { id: IMG_A, sort: 0, prim: true, w: 1200, h: 900 },
        { id: IMG_B, sort: 1, prim: false, w: 800, h: 600 },
      ],
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    h.user = null; // the page must work SIGNED OUT
  });

  it('renders the gallery for a signed-out reader', async () => {
    h.getPublicSnapshot.mockResolvedValue(WITH_PHOTOS);
    render(<PublishedView />);
    await waitFor(() =>
      expect(screen.getByTestId('published-gallery')).toBeTruthy(),
    );
    expect(screen.getByTestId(`published-photo-${IMG_A}`)).toBeTruthy();
    expect(screen.getByTestId(`published-photo-${IMG_B}`)).toBeTruthy();
  });

  it('renders it READ-ONLY: no control a reader could press', async () => {
    // There is nothing to mutate here and nobody authenticated to do it, so the
    // deck keeps its arrows, dots, counter and fullscreen and loses every
    // control that writes.
    h.getPublicSnapshot.mockResolvedValue(WITH_PHOTOS);
    render(<PublishedView />);
    await waitFor(() =>
      expect(screen.getByTestId('published-gallery')).toBeTruthy(),
    );
    expect(
      screen.getByTestId('published-gallery').getAttribute('data-can-edit'),
    ).toBe('false');
  });

  it('addresses the bytes through the PUBLIC slug route, not a budget one', async () => {
    // A budget-scoped URL would need a token the reader does not have, and
    // would put a live budget id on a public page (D8).
    h.getPublicSnapshot.mockResolvedValue(WITH_PHOTOS);
    render(<PublishedView />);
    await waitFor(() =>
      expect(screen.getByTestId(`published-photo-${IMG_A}`)).toBeTruthy(),
    );
    const src = screen
      .getByTestId(`published-photo-${IMG_A}`)
      .getAttribute('src');
    expect(src).toBe(`/api/published/soup-xyz/images/${IMG_A}/image`);
    expect(src).not.toContain('/budgets/');
  });

  it('renders exactly as before for a recipe with no photos', async () => {
    // The `images` key is absent on every snapshot published before this
    // feature, so the page has to be unchanged for them.
    h.getPublicSnapshot.mockResolvedValue(RECIPE_VIEW);
    render(<PublishedView />);
    await waitFor(() => expect(screen.getByText('Tomato soup')).toBeTruthy());
    expect(screen.queryByTestId('published-gallery')).toBeNull();
    expect(screen.getByText('Simmer everything.')).toBeTruthy();
  });

  it('renders no gallery for a published LIST', async () => {
    h.getPublicSnapshot.mockResolvedValue(LIST_VIEW);
    render(<PublishedView />);
    await waitFor(() => expect(screen.getByText('Milk')).toBeTruthy());
    expect(screen.queryByTestId('published-gallery')).toBeNull();
  });
});
