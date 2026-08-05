/**
 * ThemeApiService - Handles all theme-related API operations
 *
 * Responsibilities:
 * - Theme CRUD operations
 * - Theme listing and search
 * - Community/template browsing
 * - Like operations
 * - AI color generation
 */

import { BehaviorSubject, Subject } from 'rxjs';
import { ApiClient } from '../ApiClient';
import { EntityStateStore } from '../EntityStateStore';
import { dataSyncSSE, type ThemeChangeEvent } from '../../DataSyncSSEService';
import {
  CreateThemeSchema,
  UpdateThemeSchema,
  DEFAULT_TIME_PERIOD,
  type Theme,
  type ThemeListItem,
  type CreateTheme,
  type UpdateTheme,
  type TimePeriod,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

interface ThemeListResponse {
  themes: ThemeListItem[];
  total?: number;
}

interface CommunityThemeResponse {
  themes: ThemeListItem[];
  totalCount: number;
}

interface ThemeResponse {
  theme: Theme;
}

interface ThemeVersionResponse {
  version: number;
}

interface ToggleLikeResponse {
  isLiked: boolean;
  likeCount: number;
}

interface ToggleBookmarkResponse {
  isBookmarked: boolean;
}

export interface ThemeUsageResponse {
  totalBudgets: number;
  accessibleBudgets: Array<{ id: string; name: string }>;
  inaccessibleCount: number;
}

export class ThemeApiService {
  private static instance: ThemeApiService;
  private apiClient = ApiClient.getInstance();

  // Subject for theme update notifications (emits themeId when a theme is updated)
  private themeUpdatedSubject = new Subject<string>();
  public readonly themeUpdated$ = this.themeUpdatedSubject.asObservable();

  // Cached themes list (null = not loaded, array = loaded)
  private themesSubject = new BehaviorSubject<ThemeListItem[] | null>(null);
  public readonly themes$ = this.themesSubject.asObservable();

  private constructor() {
    // Clear cache on SSE reconnection to ensure fresh data
    EntityStateStore.getInstance().sseReconnected$.subscribe(() => {
      this.clearCache();
    });

    // Subscribe to SSE theme events for real-time updates
    this.setupSSESubscriptions();
  }

  /**
   * Set up SSE subscriptions for real-time theme updates
   */
  private setupSSESubscriptions(): void {
    // Handle theme created events (includes new community themes from other users)
    dataSyncSSE.subscribe('theme.created', (event: ThemeChangeEvent) => {
      if (!event.data) return;
      const current = this.themesSubject.value;
      if (current === null) return; // Cache not loaded yet

      // Check if theme already exists (avoid duplicates)
      if (current.some((t) => t.id === event.data!.id)) return;

      // Add to cache
      const listItem: ThemeListItem = {
        id: event.data.id,
        nm: event.data.nm,
        desc: event.data.desc,
        pub: event.data.pub,
        ai: event.data.ai,
        likeCnt: 0,
        ver: event.data.ver ?? 1,
        crt: event.data.crt,
        upd: event.data.upd,
      };
      this.themesSubject.next([...current, listItem]);
    });

    // Handle theme updated events (owner's own themes only - community themes are immutable)
    dataSyncSSE.subscribe('theme.updated', (event: ThemeChangeEvent) => {
      if (!event.data) return;
      const current = this.themesSubject.value;
      if (current === null) return;

      // Update in cache
      this.themesSubject.next(
        current.map((t) =>
          t.id === event.data!.id
            ? {
                ...t,
                nm: event.data!.nm,
                desc: event.data!.desc,
                pub: event.data!.pub,
              }
            : t,
        ),
      );

      // Notify theme update subscribers
      this.themeUpdatedSubject.next(event.data.id);
    });

    // Handle theme deleted events
    dataSyncSSE.subscribe('theme.deleted', (event: ThemeChangeEvent) => {
      const current = this.themesSubject.value;
      if (current === null) return;

      // Remove from cache
      this.themesSubject.next(current.filter((t) => t.id !== event.entityId));
    });
  }

  static getInstance(): ThemeApiService {
    if (!ThemeApiService.instance) {
      ThemeApiService.instance = new ThemeApiService();
    }
    return ThemeApiService.instance;
  }

  /**
   * Get cached themes (returns null if not loaded)
   */
  get cachedThemes(): ThemeListItem[] | null {
    return this.themesSubject.value;
  }

  /** Seed the shared list cache from the consolidated Home dashboard read. */
  hydrateThemes(themes: ThemeListItem[]): void {
    this.themesSubject.next(themes);
  }

  /**
   * List user's themes (uses cache if available)
   */
  async list(forceRefresh = false): Promise<ThemeListResponse> {
    // Return cached data if available and not forcing refresh
    if (!forceRefresh && this.themesSubject.value !== null) {
      return { themes: this.themesSubject.value };
    }

    const response = await this.apiClient.request<ThemeListResponse>(
      'GET',
      '/api/themes',
    );
    this.themesSubject.next(response.themes);
    return response;
  }

  /**
   * Clear the themes cache (call on logout)
   */
  clearCache(): void {
    this.themesSubject.next(null);
  }

  /**
   * Browse community themes (public published themes)
   */
  async community(params: {
    search?: string;
    sortBy?: 'popular' | 'likes' | 'recent' | 'downloads';
    limit?: number;
    offset?: number;
    bookmarkedOnly?: boolean;
    likedOnly?: boolean;
  }): Promise<CommunityThemeResponse> {
    const queryParams = new URLSearchParams();
    if (params.search) queryParams.set('q', params.search);
    if (params.sortBy) queryParams.set('sortBy', params.sortBy);
    if (params.limit) queryParams.set('limit', params.limit.toString());
    if (params.offset) queryParams.set('offset', params.offset.toString());
    if (params.bookmarkedOnly) queryParams.set('bookmarkedOnly', 'true');
    if (params.likedOnly) queryParams.set('likedOnly', 'true');

    const queryString = queryParams.toString();
    const path = queryString
      ? `/api/themes/public?${queryString}`
      : '/api/themes/public';

    return this.apiClient.request<CommunityThemeResponse>('GET', path);
  }

  /**
   * Get a single theme by ID
   */
  async get(themeId: string): Promise<ThemeResponse> {
    return this.apiClient.request<ThemeResponse>(
      'GET',
      `/api/themes/${themeId}`,
    );
  }

  /**
   * Get theme version for cache validation
   */
  async getVersion(themeId: string): Promise<ThemeVersionResponse> {
    return this.apiClient.request<ThemeVersionResponse>(
      'GET',
      `/api/themes/${themeId}/version`,
    );
  }

  /**
   * Track a theme download (increments download counter)
   */
  async trackDownload(
    themeId: string,
  ): Promise<{ success: boolean; downloadCount: number }> {
    return this.apiClient.request<{ success: boolean; downloadCount: number }>(
      'POST',
      `/api/themes/${themeId}/download`,
    );
  }

  /**
   * Create a new theme
   */
  async create(
    data: CreateTheme,
    opts?: ApiCallOptions,
  ): Promise<ThemeResponse> {
    const validationResult = CreateThemeSchema.safeParse(data);
    if (!validationResult.success) {
      console.error(
        '[ThemeApiService.create] Validation failed:',
        validationResult.error,
      );
      throw new Error(
        'Invalid theme data. Please check all fields and try again.',
      );
    }

    const response = await this.apiClient.request<ThemeResponse>(
      'POST',
      '/api/themes',
      data,
      {
        correlationId: opts?.correlationId,
      },
    );

    // Update cache with new theme
    const current = this.themesSubject.value;
    if (current !== null) {
      const theme = response.theme;
      const listItem: ThemeListItem = {
        id: theme.id,
        nm: theme.nm,
        desc: theme.desc,
        pub: theme.pub,
        ai: theme.ai,
        likeCnt: 0,
        ver: 1,
        crt: theme.crt,
        upd: theme.upd,
      };
      this.themesSubject.next([...current, listItem]);
    }

    return response;
  }

  /**
   * Update a theme
   */
  async update(
    themeId: string,
    updates: UpdateTheme,
    opts?: ApiCallOptions,
  ): Promise<ThemeResponse> {
    const validationResult = UpdateThemeSchema.safeParse(updates);
    if (!validationResult.success) {
      console.error(
        '[ThemeApiService.update] Validation failed:',
        validationResult.error,
      );
      throw new Error(
        'Invalid theme data. Please check all fields and try again.',
      );
    }

    const response = await this.apiClient.request<ThemeResponse>(
      'PUT',
      `/api/themes/${themeId}`,
      updates,
      { correlationId: opts?.correlationId },
    );

    // Update cache with new values
    const current = this.themesSubject.value;
    if (current !== null) {
      this.themesSubject.next(
        current.map((t) =>
          t.id === themeId
            ? {
                ...t,
                nm: response.theme.nm,
                desc: response.theme.desc,
                pub: response.theme.pub,
              }
            : t,
        ),
      );
    }

    // Notify subscribers that this theme was updated
    this.themeUpdatedSubject.next(themeId);

    return response;
  }

  /**
   * Delete a theme (will fail if theme is in use)
   */
  async delete(themeId: string, opts?: ApiCallOptions): Promise<void> {
    await this.apiClient.request(
      'DELETE',
      `/api/themes/${themeId}`,
      undefined,
      {
        correlationId: opts?.correlationId,
      },
    );
    this.removeFromCache(themeId);
  }

  /**
   * Force delete a theme even if it's in use
   */
  async deleteForce(themeId: string, opts?: ApiCallOptions): Promise<void> {
    await this.apiClient.request(
      'DELETE',
      `/api/themes/${themeId}?force=true`,
      undefined,
      {
        correlationId: opts?.correlationId,
      },
    );
    this.removeFromCache(themeId);
  }

  /**
   * Remove a theme from the cache
   */
  private removeFromCache(themeId: string): void {
    const current = this.themesSubject.value;
    if (current !== null) {
      this.themesSubject.next(current.filter((t) => t.id !== themeId));
    }
  }

  /**
   * Get usage information for a theme
   *
   * The route wraps its payload as `{ usage }`. Returning the response
   * unwrapped used to be typed as the bare payload, so `totalBudgets` read
   * `undefined`, `undefined > 0` was false, and the "Theme In Use" warning
   * could never open. Unwrap here, not at the call sites.
   */
  async getUsage(themeId: string): Promise<ThemeUsageResponse> {
    const response = await this.apiClient.request<{
      usage: ThemeUsageResponse;
    }>('GET', `/api/themes/${themeId}/usage`);
    return response.usage;
  }

  /**
   * Revoke permissions on a theme (becomes read-only)
   */
  async revoke(themeId: string, opts?: ApiCallOptions): Promise<void> {
    await this.apiClient.request(
      'POST',
      `/api/themes/${themeId}/revoke`,
      undefined,
      {
        correlationId: opts?.correlationId,
      },
    );
  }

  /**
   * Toggle like on a theme
   */
  async toggleLike(
    themeId: string,
    opts?: ApiCallOptions,
  ): Promise<ToggleLikeResponse> {
    return this.apiClient.request<ToggleLikeResponse>(
      'POST',
      `/api/themes/${themeId}/like`,
      undefined,
      { correlationId: opts?.correlationId },
    );
  }

  /**
   * Toggle bookmark on a theme
   */
  async toggleBookmark(
    themeId: string,
    opts?: ApiCallOptions,
  ): Promise<ToggleBookmarkResponse> {
    return this.apiClient.request<ToggleBookmarkResponse>(
      'POST',
      `/api/themes/${themeId}/bookmark`,
      undefined,
      { correlationId: opts?.correlationId },
    );
  }

  /**
   * Publish/unpublish a theme
   */
  async setPublished(
    themeId: string,
    published: boolean,
    opts?: ApiCallOptions,
  ): Promise<ThemeResponse> {
    return this.update(themeId, { pub: published }, opts);
  }

  // =====================================================
  // Discover (Featured Content)
  // =====================================================

  /**
   * Get top-liked themes for Discover page
   * @param period - 'day', 'week', 'month', or 'year'
   */
  async getTopThemes(
    period: TimePeriod = DEFAULT_TIME_PERIOD,
    limit = 10,
  ): Promise<{
    themes: Array<{
      id: string;
      name: string;
      description: string | null;
      likeCnt: number;
      dlCnt: number;
      periodLikes: number;
      isLiked: boolean;
      creatorUn: string | null;
      palette: string[];
    }>;
  }> {
    return this.apiClient.request(
      'GET',
      `/api/themes/discover?period=${period}&limit=${limit}`,
    );
  }

  /**
   * Generate theme colors using AI
   */
  async generateColors(
    description: string,
    preset?: string,
  ): Promise<{
    data?: Theme['data'];
    error?: string;
    /** True if error was due to content filter (not a system error) */
    moderationRejection?: boolean;
  }> {
    // Only send description if non-empty (backend accepts preset OR description)
    const payload: { description?: string; preset?: string } = {};
    if (description.trim()) {
      payload.description = description.trim();
    }
    if (preset) {
      payload.preset = preset;
    }
    return this.apiClient.request(
      'POST',
      '/api/generate/theme-colors',
      payload,
      {
        timeoutMs: 180000,
        maxRetries: 1,
      },
    );
  }
}
