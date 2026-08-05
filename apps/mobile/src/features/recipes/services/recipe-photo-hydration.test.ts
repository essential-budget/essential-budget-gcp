/**
 * Photos must survive the trip from the detail response to the store, because
 * the store REBUILDS the detail object rather than passing the server's
 * through.
 *
 * This is a regression guard against a bug this codebase has already shipped
 * once, one store over: `hydrateDetail` emitted `{ list, items, basket }` and
 * dropped the `closeout` the server sent alongside them, so the banner that
 * depended on it was permanently unreachable while having been screenshotted
 * and documented as visible (see closeout-hydration.test.ts).
 *
 * The recipe store has FOUR places that rebuild detail by hand
 * (`RecipeDetailPayload`, `composeDetail`, `sameComposedDetail`,
 * `hydrateDetail`). Photos have to be carried by all four; missing one loses
 * them silently between HTTP and `detail$`.
 *
 * Drives the REAL service + store; only ApiClient and the SSE transport are
 * mocked, so `getDetail` runs its real hydration path.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { mockRequest } = vi.hoisted(() => ({ mockRequest: vi.fn() }));

vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: { getInstance: () => ({ request: mockRequest }) },
  SanitizedApiError: class SanitizedApiError extends Error {},
}));
vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: { subscribe: vi.fn(() => () => {}) },
}));

import { RecipeApiService } from './RecipeApiService';
import type {
  Recipe,
  RecipeDetail,
  RecipeImage,
} from '@my-eb-app/shared/schemas/budget-tracker';

const BUDGET = 'budget-1';
const RECIPE_ID = 'recipe-1';

function recipe(): Recipe {
  return {
    id: RECIPE_ID,
    bgt: BUDGET,
    title: 'Weeknight pasta',
    arch: false,
    sort: 0,
    ingredientCount: 0,
    cre: new Date('2026-08-02T00:00:00.000Z'),
    upd: new Date('2026-08-02T00:00:00.000Z'),
    ver: 1,
  };
}

function photo(id: string, primary = false): RecipeImage {
  return {
    id,
    sort: 0,
    prim: primary,
    w: 800,
    h: 600,
    bytes: 1000,
    cre: new Date('2026-08-02T00:00:00.000Z'),
  };
}

function detail(images: RecipeImage[]): RecipeDetail {
  return {
    recipe: recipe(),
    ingredients: [],
    cost: {
      total: 0,
      pricedCount: 0,
      unpricedCount: 0,
      approxCount: 0,
      cur: 'USD',
    },
    images,
  };
}

let service: RecipeApiService;

beforeEach(() => {
  mockRequest.mockReset();
  service = RecipeApiService.getInstance();
  // RecipeStore is a singleton shared by every service instance, so detail
  // state survives between tests. `openRecipe` drops the previous recipe's
  // payload when the id changes, so switching away and back is a real reset
  // using the store's own documented behaviour, rather than a test-only
  // backdoor. (An earlier draft called `RecipeStore.resetForTests?.()`, which
  // does not exist: the optional call silently did nothing.)
  service.openRecipe('__reset__');
  service.openRecipe(RECIPE_ID);
});

async function emitted(): Promise<RecipeDetail | null> {
  let seen: RecipeDetail | null = null;
  const sub = service.detail$.subscribe((d) => {
    seen = d;
  });
  sub.unsubscribe();
  return seen;
}

describe('photo hydration', () => {
  it('carries photos from the response through to detail$', async () => {
    mockRequest.mockResolvedValueOnce(detail([photo('img-1', true)]));

    await service.getDetail(BUDGET, RECIPE_ID);

    const seen = await emitted();
    expect(seen?.images).toHaveLength(1);
    expect(seen?.images[0]?.id).toBe('img-1');
    expect(seen?.images[0]?.prim).toBe(true);
  });

  it('keeps an empty gallery empty rather than undefined', async () => {
    // `images` is required on the composed detail, so a recipe with no photos
    // must arrive as [] and never as undefined; the gallery reads `.length`.
    mockRequest.mockResolvedValueOnce(detail([]));

    await service.getDetail(BUDGET, RECIPE_ID);

    expect((await emitted())?.images).toEqual([]);
  });

  it('a later refetch REPLACES the gallery rather than merging it', async () => {
    // Deleting the last photo must empty the gallery. A merge would leave the
    // deleted photo on screen until a reload.
    mockRequest.mockResolvedValueOnce(detail([photo('img-1', true)]));
    await service.getDetail(BUDGET, RECIPE_ID);
    expect((await emitted())?.images).toHaveLength(1);

    mockRequest.mockResolvedValueOnce(detail([]));
    await service.getDetail(BUDGET, RECIPE_ID);
    expect((await emitted())?.images).toEqual([]);
  });

  it('reflects a changed primary after a refetch', async () => {
    mockRequest.mockResolvedValueOnce(
      detail([photo('img-1', true), photo('img-2')]),
    );
    await service.getDetail(BUDGET, RECIPE_ID);

    mockRequest.mockResolvedValueOnce(
      detail([photo('img-1'), photo('img-2', true)]),
    );
    await service.getDetail(BUDGET, RECIPE_ID);

    const seen = await emitted();
    expect(seen?.images.find((i) => i.id === 'img-2')?.prim).toBe(true);
    expect(seen?.images.find((i) => i.id === 'img-1')?.prim).toBe(false);
  });

  it('does not drop photos when the header changes optimistically', async () => {
    // A rename recomposes detail from the header cache plus the payload. If the
    // recompose forgot photos, editing the title would blank the gallery.
    mockRequest.mockResolvedValueOnce(detail([photo('img-1', true)]));
    await service.getDetail(BUDGET, RECIPE_ID);

    mockRequest.mockResolvedValueOnce({
      ...recipe(),
      title: 'Renamed',
      ver: 2,
    });
    await service.updateRecipe(BUDGET, RECIPE_ID, { title: 'Renamed' });

    const seen = await emitted();
    expect(seen?.images).toHaveLength(1);
    expect(seen?.images[0]?.id).toBe('img-1');
  });
});

describe('photo request shapes', () => {
  it('posts the image to the recipe images endpoint', async () => {
    mockRequest.mockResolvedValueOnce(photo('img-1', true));

    await service.uploadImage(BUDGET, RECIPE_ID, 'BASE64', 'image/jpeg');

    const [method, url, body] = mockRequest.mock.calls[0]!;
    expect(method).toBe('POST');
    expect(url).toBe(`/api/budgets/${BUDGET}/recipes/${RECIPE_ID}/images`);
    expect(body).toEqual({ imageBase64: 'BASE64', mimeType: 'image/jpeg' });
  });

  it('deletes and promotes through the right endpoints', async () => {
    mockRequest.mockResolvedValue({ success: true });

    await service.deleteImage(BUDGET, RECIPE_ID, 'img-1');
    expect(mockRequest.mock.calls[0]![0]).toBe('DELETE');
    expect(mockRequest.mock.calls[0]![1]).toBe(
      `/api/budgets/${BUDGET}/recipes/${RECIPE_ID}/images/img-1`,
    );

    await service.setPrimaryImage(BUDGET, RECIPE_ID, 'img-2');
    expect(mockRequest.mock.calls[1]![0]).toBe('PUT');
    expect(mockRequest.mock.calls[1]![1]).toBe(
      `/api/budgets/${BUDGET}/recipes/${RECIPE_ID}/images/img-2/primary`,
    );
  });

  it('builds the byte URL from ids only', async () => {
    // The payload carries no path, so a tampered response cannot point the
    // reader at another object.
    expect(service.imageUrl(BUDGET, RECIPE_ID, 'img-1', 'thumb')).toBe(
      `/api/budgets/${BUDGET}/recipes/${RECIPE_ID}/images/img-1/thumb`,
    );
    expect(service.imageUrl(BUDGET, RECIPE_ID, 'img-1', 'image')).toBe(
      `/api/budgets/${BUDGET}/recipes/${RECIPE_ID}/images/img-1/image`,
    );
  });
});
