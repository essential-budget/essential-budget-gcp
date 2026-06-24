/**
 * usePublishing: wires the publish/unpublish/share actions to the service through
 * the canonical useApiRequest path. Verifies it calls the right service method,
 * passes `sseRequiresBudget: false` (publishing is not a budget SSE mutation),
 * propagates a publish failure (so the sheet stays open), routes unpublish through
 * `request`, and toasts the share outcome ("Link copied" on the copy path,
 * silent on a native share / cancel, error toast on failure).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const h = vi.hoisted(() => ({
  publishList: vi.fn(async () => ({ slug: 's', title: 't' })),
  publishRecipe: vi.fn(async () => ({ slug: 's', title: 't' })),
  unpublish: vi.fn(async () => {}),
  importSnapshot: vi.fn(async () => ({ kind: 'list', id: 'new-1' })),
  sharePublicLink: vi.fn(async () => 'copied' as string),
  presentSuccess: vi.fn(),
  presentError: vi.fn(),
  lastRequestOpts: undefined as unknown,
  lastRequestOrThrowOpts: undefined as unknown,
}));

vi.mock('../services/PublishingApiService', () => ({
  publishingApiService: {
    publishList: h.publishList,
    publishRecipe: h.publishRecipe,
    unpublish: h.unpublish,
    importSnapshot: h.importSnapshot,
  },
}));
vi.mock('../publicLink', () => ({
  sharePublicLink: h.sharePublicLink,
  publicUrlForSlug: (slug: string) => `/published/${slug}`,
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    // requestOrThrow runs the fn and returns its value (throws if it rejects).
    requestOrThrow: async (fn: (o: unknown) => unknown, opts: unknown) => {
      h.lastRequestOrThrowOpts = opts;
      return fn({ correlationId: 'c' });
    },
    // request resolves to an ApiResult; we surface ok=true after the fn runs.
    request: async (fn: (o: unknown) => unknown, opts: unknown) => {
      h.lastRequestOpts = opts;
      await fn({ correlationId: 'c' });
      return { ok: true, data: undefined, error: null };
    },
  }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    presentSuccess: h.presentSuccess,
    presentError: h.presentError,
  }),
}));

import { usePublishing } from './usePublishing';

describe('usePublishing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.sharePublicLink.mockResolvedValue('copied');
  });

  it('publishes a list with sseRequiresBudget=false and surfaces no error toast', async () => {
    const { result } = renderHook(() => usePublishing('b1'));
    await act(async () => {
      await result.current.publishList('list-1', { headlineTotal: 500 });
    });
    expect(h.publishList).toHaveBeenCalledWith(
      'b1',
      'list-1',
      { headlineTotal: 500 },
      { correlationId: 'c' },
    );
    expect(h.lastRequestOrThrowOpts).toMatchObject({
      sseRequiresBudget: false,
      showErrorToast: false,
    });
  });

  it('publishes a recipe through the recipe service method', async () => {
    const { result } = renderHook(() => usePublishing('b1'));
    await act(async () => {
      await result.current.publishRecipe('r-1');
    });
    expect(h.publishRecipe).toHaveBeenCalledWith(
      'b1',
      'r-1',
      {},
      { correlationId: 'c' },
    );
  });

  it('propagates a publish failure (so the sheet stays open)', async () => {
    h.publishList.mockRejectedValueOnce(new Error('Failed to publish list'));
    const { result } = renderHook(() => usePublishing('b1'));
    await expect(result.current.publishList('list-1')).rejects.toThrow(
      'Failed to publish list',
    );
  });

  it('unpublishes through request with sseRequiresBudget=false and a success message', async () => {
    const { result } = renderHook(() => usePublishing('b1'));
    await act(async () => {
      const res = await result.current.unpublish('pub-1');
      expect(res.ok).toBe(true);
    });
    expect(h.unpublish).toHaveBeenCalledWith('b1', 'pub-1', {
      correlationId: 'c',
    });
    expect(h.lastRequestOpts).toMatchObject({
      sseRequiresBudget: false,
      successMessage: 'Unpublished',
    });
  });

  it('imports a snapshot into an EXPLICIT target budget (not the hook budgetId) via requestOrThrow', async () => {
    const { result } = renderHook(() => usePublishing('hook-budget'));
    let out: unknown;
    await act(async () => {
      out = await result.current.importSnapshot('target-budget', 'slug-1');
    });
    expect(out).toEqual({ kind: 'list', id: 'new-1' });
    // The target budget is the explicit arg, never the hook's budgetId.
    expect(h.importSnapshot).toHaveBeenCalledWith('target-budget', 'slug-1', {
      correlationId: 'c',
    });
    expect(h.lastRequestOrThrowOpts).toMatchObject({
      sseRequiresBudget: false,
      showErrorToast: false,
    });
  });

  it('propagates an import failure (so the ImportSheet stays open)', async () => {
    h.importSnapshot.mockRejectedValueOnce(new Error('Failed to import'));
    const { result } = renderHook(() => usePublishing('b1'));
    await expect(result.current.importSnapshot('b2', 'slug')).rejects.toThrow(
      'Failed to import',
    );
  });

  it('toasts "Link copied" when sharing falls back to the clipboard', async () => {
    h.sharePublicLink.mockResolvedValueOnce('copied');
    const { result } = renderHook(() => usePublishing('b1'));
    await act(async () => {
      await result.current.sharePublished({ slug: 's', title: 't' });
    });
    expect(h.presentSuccess).toHaveBeenCalledWith('Link copied');
    expect(h.presentError).not.toHaveBeenCalled();
  });

  it('is silent after a native share (or a user-cancelled one)', async () => {
    const { result } = renderHook(() => usePublishing('b1'));
    for (const outcome of ['shared', 'cancelled']) {
      h.sharePublicLink.mockResolvedValueOnce(outcome);
      await act(async () => {
        await result.current.sharePublished({ slug: 's', title: 't' });
      });
    }
    expect(h.presentSuccess).not.toHaveBeenCalled();
    expect(h.presentError).not.toHaveBeenCalled();
  });

  it('shows an error toast when sharing fails entirely', async () => {
    h.sharePublicLink.mockResolvedValueOnce('failed');
    const { result } = renderHook(() => usePublishing('b1'));
    await act(async () => {
      await result.current.sharePublished({ slug: 's', title: 't' });
    });
    expect(h.presentError).toHaveBeenCalledWith(
      'Could not share the link',
      'share link',
    );
  });
});
