/**
 * PublishingApiService - the HTTP layer for the publish/unpublish + "my published
 * content" lifecycle (shopping-list + recipes plan, sections 8, 10, 11; D8).
 *
 * Publishing is GENERIC over lists and recipes (one backbone, D9): the same
 * service publishes either, so there is one source of truth for the publish API
 * rather than a copy in each feature. It wraps the already-built backend
 * (`POST /budgets/:b/{shopping-lists,recipes}/:id/publish`,
 * `DELETE /budgets/:b/publish/:id`, `GET /published-by-me`).
 *
 * These are simple authenticated CRUD calls, NOT optimistic entity mutations:
 * publishing freezes a snapshot to the owner's public profile and does not change
 * any list/recipe the optimistic stores hold, so there is no EntityStateStore op
 * to register and no SSE entity to reconcile. Each call is HTTP-authoritative: it
 * returns the server result or THROWS (no swallowing, so a caller's
 * `useApiRequest` shows the error and the modal stays open, per the canonical
 * mutation pattern). The "my published content" list is read on demand by the
 * management surface, not cached in a store (it is a low-traffic owner view).
 *
 * Security is enforced entirely server-side (publishing.ts): the routes are
 * requireAuth -> requireBudgetAccess('edit') -> the repo's atomic budget_access
 * RLS, and `published-by-me` is owner-scoped by pgUserId. This client never sees
 * a budget/owner id it could spoof.
 */

import { ApiClient } from '@/services/api/ApiClient';
import {
  PublicSnapshotViewSchema,
  type ImportResult,
  type PublicSnapshotView,
  type PublishHeadline,
  type PublishedItemSet,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { buildApiUrl } from '@/config/api';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

export class PublishingApiService {
  private static instance: PublishingApiService;

  private apiClient = ApiClient.getInstance();

  protected constructor() {}

  static getInstance(): PublishingApiService {
    if (!PublishingApiService.instance) {
      PublishingApiService.instance = new PublishingApiService();
    }
    return PublishingApiService.instance;
  }

  /**
   * Publish (or re-publish in place) a shopping list to the owner's profile.
   * `headlineTotal` is the one optional publisher opt-in (off by default, D8);
   * omit it to disclose nothing. Returns the published artifact (slug + frozen
   * snapshot) so the caller can show / copy the public link. Throws on failure.
   */
  async publishList(
    budgetId: string,
    listId: string,
    opts: PublishHeadline = {},
    apiOpts?: ApiCallOptions,
  ): Promise<PublishedItemSet> {
    return this.apiClient.request<PublishedItemSet>(
      'POST',
      `/api/budgets/${budgetId}/shopping-lists/${listId}/publish`,
      opts,
      { correlationId: apiOpts?.correlationId },
    );
  }

  /** Publish (or re-publish in place) a recipe to the owner's profile (D8). */
  async publishRecipe(
    budgetId: string,
    recipeId: string,
    opts: PublishHeadline = {},
    apiOpts?: ApiCallOptions,
  ): Promise<PublishedItemSet> {
    return this.apiClient.request<PublishedItemSet>(
      'POST',
      `/api/budgets/${budgetId}/recipes/${recipeId}/publish`,
      opts,
      { correlationId: apiOpts?.correlationId },
    );
  }

  /**
   * Unpublish a published artifact by its id. Owner-scoped + idempotent on the
   * server (a second unpublish or an unknown id still returns success), so the
   * caller may treat it like any delete. The target budget in the path is the one
   * the publish came from (requireBudgetAccess gates the caller can edit it).
   */
  async unpublish(
    budgetId: string,
    publishedId: string,
    apiOpts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiClient.request<{ success: boolean }>(
      'DELETE',
      `/api/budgets/${budgetId}/publish/${publishedId}`,
      undefined,
      { correlationId: apiOpts?.correlationId },
    );
  }

  /**
   * Owner-scoped unpublish by published-item id, with no budget context. Used by
   * the profile "my published lists & recipes" surface, which is budget-agnostic.
   * Idempotent on the server, like {@link unpublish}.
   */
  async unpublishOwn(
    publishedId: string,
    apiOpts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiClient.request<{ success: boolean }>(
      'DELETE',
      `/api/published-by-me/${publishedId}`,
      undefined,
      { correlationId: apiOpts?.correlationId },
    );
  }

  /**
   * List the caller's own published content across budgets, newest first, for the
   * "my published lists & recipes" management surface. Owner-scoped server-side by
   * pgUserId; read on demand (not stored).
   */
  async listOwnPublished(): Promise<PublishedItemSet[]> {
    const { published } = await this.apiClient.request<{
      published: PublishedItemSet[];
    }>('GET', '/api/published-by-me');
    return published;
  }

  /**
   * Read a published snapshot by its public slug (the CONSUMER side, plan
   * sections 8, 10; D8). This is the UNAUTHENTICATED public read: it must work
   * for a signed-out recipient who opened a shared link, so it goes through
   * `fetchWithAuth({ skipAuth: true })` (the canonical public-read path, like the
   * geolocation endpoint) rather than `ApiClient.request` (which requires a
   * token). Returns null for a 404 (an unknown / unpublished slug) so the page
   * can show a friendly "not available" state; throws on any other failure.
   *
   * The payload is deliberately price-free by construction (the backend snapshot
   * carries items + recipe metadata only, never prices or stores, D8). We
   * re-validate it with the shared schema so a malformed response is a clear
   * error, not a silent render bug.
   */
  async getPublicSnapshot(slug: string): Promise<PublicSnapshotView | null> {
    const response = await fetchWithAuth(
      buildApiUrl(`/api/published/${encodeURIComponent(slug)}`),
      { skipAuth: true, method: 'GET' },
    );
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error('Failed to load published content');
    }
    return PublicSnapshotViewSchema.parse(await response.json());
  }

  /**
   * URL for a PUBLISHED photo's bytes (recipe photos plan, P.9c).
   *
   * Unauthenticated by design: these bytes are on a page the publisher chose to
   * make public, and the reader may not be signed in at all. Built from the slug
   * and the image id, never from anything the snapshot carries as a path - the
   * snapshot has no path field precisely so a tampered payload cannot steer the
   * reader at another object, and the server checks the id against that
   * snapshot's own image list before it derives a path.
   */
  publicImageUrl(
    slug: string,
    imageId: string,
    variant: 'image' | 'thumb',
  ): string {
    return `/api/published/${encodeURIComponent(slug)}/images/${imageId}/${variant}`;
  }

  /**
   * Clone/import a published snapshot (addressed by its public slug) into one of
   * the caller's budgets (plan section 8, D8). A published LIST clones into a new
   * shopping list; a published RECIPE imports into a new recipe. Prices resolve
   * locally afterward in the importer's context (D8) - nothing about the
   * publisher's prices travels in the snapshot.
   *
   * HTTP-authoritative: returns the created entity's kind + id (so the caller can
   * navigate straight to it) or THROWS (no swallowing, so the ImportSheet shows
   * the error and stays open). The import is a budget write, gated server-side by
   * requireBudgetAccess('edit') on the target budget; this client never sees a
   * budget id it could spoof beyond the one the user picked + can edit.
   */
  async importSnapshot(
    budgetId: string,
    slug: string,
    apiOpts?: ApiCallOptions,
  ): Promise<ImportResult> {
    return this.apiClient.request<ImportResult>(
      'POST',
      `/api/budgets/${budgetId}/import`,
      { slug },
      { correlationId: apiOpts?.correlationId },
    );
  }
}

export const publishingApiService = PublishingApiService.getInstance();
