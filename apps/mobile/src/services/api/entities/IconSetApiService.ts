/**
 * IconSetApiService - Handles all icon set-related API operations
 *
 * Responsibilities:
 * - Icon set CRUD operations
 * - Icon set listing and search
 * - Icon management within sets
 * - AI icon generation
 * - Community browsing
 */

import { BehaviorSubject } from 'rxjs';
import { ApiClient } from '../ApiClient';
import { EntityStateStore } from '../EntityStateStore';
import { dataSyncSSE, type IconSetChangeEvent } from '../../DataSyncSSEService';
import {
  CreateIconSetSchema,
  UpdateIconSetSchema,
  CreateIconSchema,
  DEFAULT_TIME_PERIOD,
  type IconSet,
  type IconSetListItem,
  type IconSetWithIcons,
  type IconItem,
  type EffectiveIcon,
  type CreateIconSet,
  type UpdateIconSet,
  type CreateIcon,
  type ImagenQuality,
  type TimePeriod,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

interface IconSetListResponse {
  iconSets: IconSetListItem[];
  total?: number;
}

interface CommunityIconSetResponse {
  iconSets: IconSetListItem[];
  totalCount: number;
}

interface IconSetResponse {
  iconSet: IconSetWithIcons;
  icons: EffectiveIcon[];
  version: number;
  /** Whether the current user owns this icon set */
  isMine: boolean;
}

interface IconSetVersionResponse {
  version: number;
}

/** AI-suggested metadata for icons */
interface IconMetadata {
  category: string;
  tags: string[];
  /** Expanded visual description for generating variations */
  expandedDescription?: string;
}

/** Which step in the generation pipeline failed */
type IconGenerationStep =
  | 'text-moderation'
  | 'image-generation'
  | 'image-moderation'
  | 'svg-conversion';

interface IconGenerationResponse {
  success: boolean;
  svg?: string;
  png?: string;
  error?: string;
  /** Which step failed (only set on failure) */
  failedStep?: IconGenerationStep;
  /** True if error was due to content filter (not a system error) */
  moderationRejection?: boolean;
  /** Detailed reason from the content filter (for debugging) */
  moderationDetails?: string;
  /** Token to save the generated icon server-side (preview generations only). */
  generationId?: string;
  /** AI-suggested metadata (category and tags) */
  metadata?: IconMetadata | null;
}

export interface IconSetUsageResponse {
  totalBudgets: number;
  accessibleBudgets: Array<{ id: string; name: string }>;
  inaccessibleCount: number;
}

export class IconSetApiService {
  private static instance: IconSetApiService;
  private apiClient = ApiClient.getInstance();

  // Cached icon sets list (null = not loaded, array = loaded)
  private iconSetsSubject = new BehaviorSubject<IconSetListItem[] | null>(null);
  public readonly iconSets$ = this.iconSetsSubject.asObservable();

  private constructor() {
    // Clear cache on SSE reconnection to ensure fresh data
    EntityStateStore.getInstance().sseReconnected$.subscribe(() => {
      this.clearCache();
    });

    // Subscribe to SSE icon set events for real-time updates
    this.setupSSESubscriptions();
  }

  /**
   * Set up SSE subscriptions for real-time icon set updates
   */
  private setupSSESubscriptions(): void {
    // Handle icon set created events (includes new community icon sets from other users)
    dataSyncSSE.subscribe('icon-set.created', (event: IconSetChangeEvent) => {
      if (!event.data) return;
      const current = this.iconSetsSubject.value;
      if (current === null) return; // Cache not loaded yet

      // Check if icon set already exists (avoid duplicates)
      if (current.some((i) => i.id === event.data!.id)) return;

      // Add to cache
      const listItem: IconSetListItem = {
        id: event.data.id,
        nm: event.data.nm,
        desc: event.data.desc,
        icnStyle: event.data.icnStyle,
        pub: event.data.pub,
        lineThk: event.data.lineThk as 'thin' | 'medium' | 'thick',
        cornerSmoothing: event.data.cornerSmoothing,
        useDef: event.data.useDef,
        icnCnt: 0,
        likeCnt: 0,
        ver: event.data.ver ?? 1,
        crt: event.data.crt,
        upd: event.data.upd,
      };
      this.iconSetsSubject.next([...current, listItem]);
    });

    // Handle icon set updated events (owner's own icon sets only - community icon sets are immutable)
    dataSyncSSE.subscribe('icon-set.updated', (event: IconSetChangeEvent) => {
      if (!event.data) return;
      const current = this.iconSetsSubject.value;
      if (current === null) return;

      // Update in cache
      this.iconSetsSubject.next(
        current.map((i) =>
          i.id === event.data!.id
            ? {
                ...i,
                nm: event.data!.nm,
                desc: event.data!.desc,
                icnStyle: event.data!.icnStyle,
                pub: event.data!.pub,
              }
            : i,
        ),
      );
    });

    // Handle icon set deleted events
    dataSyncSSE.subscribe('icon-set.deleted', (event: IconSetChangeEvent) => {
      const current = this.iconSetsSubject.value;
      if (current === null) return;

      // Remove from cache
      this.iconSetsSubject.next(current.filter((i) => i.id !== event.entityId));
    });
  }

  static getInstance(): IconSetApiService {
    if (!IconSetApiService.instance) {
      IconSetApiService.instance = new IconSetApiService();
    }
    return IconSetApiService.instance;
  }

  /**
   * Get cached icon sets (returns null if not loaded)
   */
  get cachedIconSets(): IconSetListItem[] | null {
    return this.iconSetsSubject.value;
  }

  /** Seed the shared list cache from the consolidated Home dashboard read. */
  hydrateIconSets(iconSets: IconSetListItem[]): void {
    this.iconSetsSubject.next(iconSets);
  }

  /**
   * List user's icon sets (uses cache if available)
   */
  async list(forceRefresh = false): Promise<IconSetListResponse> {
    // Return cached data if available and not forcing refresh
    if (!forceRefresh && this.iconSetsSubject.value !== null) {
      return { iconSets: this.iconSetsSubject.value };
    }

    const response = await this.apiClient.request<IconSetListResponse>(
      'GET',
      '/api/icon-sets',
    );
    this.iconSetsSubject.next(response.iconSets);
    return response;
  }

  /**
   * Clear the icon sets cache (call on logout)
   */
  clearCache(): void {
    this.iconSetsSubject.next(null);
  }

  /**
   * Browse community icon sets
   */
  async community(params: {
    search?: string;
    sortBy?: 'popular' | 'likes' | 'recent' | 'downloads';
    limit?: number;
    offset?: number;
    bookmarkedOnly?: boolean;
    likedOnly?: boolean;
  }): Promise<CommunityIconSetResponse> {
    const queryParams = new URLSearchParams();
    if (params.search) queryParams.set('q', params.search);
    if (params.sortBy) queryParams.set('sortBy', params.sortBy);
    if (params.limit) queryParams.set('limit', params.limit.toString());
    if (params.offset) queryParams.set('offset', params.offset.toString());
    if (params.bookmarkedOnly) queryParams.set('bookmarkedOnly', 'true');
    if (params.likedOnly) queryParams.set('likedOnly', 'true');

    const queryString = queryParams.toString();
    const path = queryString
      ? `/api/icon-sets/public?${queryString}`
      : '/api/icon-sets/public';

    return this.apiClient.request<CommunityIconSetResponse>('GET', path);
  }

  /**
   * Get a single icon set by ID (with effective icons)
   */
  async get(iconSetId: string): Promise<IconSetResponse> {
    return this.apiClient.request<IconSetResponse>(
      'GET',
      `/api/icon-sets/${iconSetId}`,
    );
  }

  /**
   * Get icon set metadata only (no icons)
   * Lightweight endpoint for displaying icon set name in dialogs
   */
  async getMetadata(iconSetId: string): Promise<{ iconSet: IconSet }> {
    return this.apiClient.request<{ iconSet: IconSet }>(
      'GET',
      `/api/icon-sets/${iconSetId}/metadata`,
    );
  }

  /**
   * Get icon set version for cache validation
   */
  async getVersion(iconSetId: string): Promise<IconSetVersionResponse> {
    return this.apiClient.request<IconSetVersionResponse>(
      'GET',
      `/api/icon-sets/${iconSetId}/version`,
    );
  }

  /**
   * Create a new icon set
   */
  async create(
    data: CreateIconSet,
    opts?: ApiCallOptions,
  ): Promise<{ iconSet: IconSet }> {
    const validationResult = CreateIconSetSchema.safeParse(data);
    if (!validationResult.success) {
      console.error(
        '[IconSetApiService.create] Validation failed:',
        validationResult.error,
      );
      throw new Error(
        'Invalid icon set data. Please check all fields and try again.',
      );
    }

    const response = await this.apiClient.request<{ iconSet: IconSet }>(
      'POST',
      '/api/icon-sets',
      data,
      {
        correlationId: opts?.correlationId,
      },
    );

    // Update cache with new icon set
    const current = this.iconSetsSubject.value;
    if (current !== null) {
      const iconSet = response.iconSet;
      const listItem: IconSetListItem = {
        id: iconSet.id,
        nm: iconSet.nm,
        pub: iconSet.pub,
        lineThk: iconSet.lineThk,
        cornerSmoothing: iconSet.cornerSmoothing,
        useDef: iconSet.useDef,
        icnCnt: 0,
        likeCnt: 0,
        ver: 1,
        crt: iconSet.crt,
        upd: iconSet.upd,
      };
      this.iconSetsSubject.next([...current, listItem]);
    }

    return response;
  }

  /**
   * Update an icon set
   */
  async update(
    iconSetId: string,
    updates: UpdateIconSet,
    opts?: ApiCallOptions,
  ): Promise<{ iconSet: IconSet }> {
    const validationResult = UpdateIconSetSchema.safeParse(updates);
    if (!validationResult.success) {
      console.error(
        '[IconSetApiService.update] Validation failed:',
        validationResult.error,
      );
      throw new Error(
        'Invalid icon set data. Please check all fields and try again.',
      );
    }

    const response = await this.apiClient.request<{ iconSet: IconSet }>(
      'PUT',
      `/api/icon-sets/${iconSetId}`,
      updates,
      { correlationId: opts?.correlationId },
    );

    // Update cache with new values
    const current = this.iconSetsSubject.value;
    if (current !== null) {
      this.iconSetsSubject.next(
        current.map((i) =>
          i.id === iconSetId
            ? { ...i, nm: response.iconSet.nm, pub: response.iconSet.pub }
            : i,
        ),
      );
    }

    return response;
  }

  /**
   * Delete an icon set (will fail if icon set is in use)
   */
  async delete(iconSetId: string, opts?: ApiCallOptions): Promise<void> {
    await this.apiClient.request(
      'DELETE',
      `/api/icon-sets/${iconSetId}`,
      undefined,
      {
        correlationId: opts?.correlationId,
      },
    );
    this.removeFromCache(iconSetId);
  }

  /**
   * Force delete an icon set even if it's in use
   */
  async deleteForce(iconSetId: string, opts?: ApiCallOptions): Promise<void> {
    await this.apiClient.request(
      'DELETE',
      `/api/icon-sets/${iconSetId}?force=true`,
      undefined,
      {
        correlationId: opts?.correlationId,
      },
    );
    this.removeFromCache(iconSetId);
  }

  /**
   * Remove an icon set from the cache
   */
  private removeFromCache(iconSetId: string): void {
    const current = this.iconSetsSubject.value;
    if (current !== null) {
      this.iconSetsSubject.next(current.filter((i) => i.id !== iconSetId));
    }
  }

  /**
   * Get usage information for an icon set
   *
   * The route wraps its payload as `{ usage }`. See the matching note on
   * ThemeApiService.getUsage: reading the wrapper as the payload silently
   * disabled the "Icon Set In Use" warning.
   */
  async getUsage(iconSetId: string): Promise<IconSetUsageResponse> {
    const response = await this.apiClient.request<{
      usage: IconSetUsageResponse;
    }>('GET', `/api/icon-sets/${iconSetId}/usage`);
    return response.usage;
  }

  /**
   * Revoke permissions on an icon set (becomes read-only)
   */
  async revoke(iconSetId: string, opts?: ApiCallOptions): Promise<void> {
    await this.apiClient.request(
      'POST',
      `/api/icon-sets/${iconSetId}/revoke`,
      undefined,
      {
        correlationId: opts?.correlationId,
      },
    );
  }

  /**
   * Like an icon set
   */
  async like(iconSetId: string, opts?: ApiCallOptions): Promise<void> {
    await this.apiClient.request(
      'POST',
      `/api/icon-sets/${iconSetId}/like`,
      undefined,
      {
        correlationId: opts?.correlationId,
      },
    );
  }

  /**
   * Unlike an icon set
   */
  async unlike(iconSetId: string, opts?: ApiCallOptions): Promise<void> {
    await this.apiClient.request(
      'DELETE',
      `/api/icon-sets/${iconSetId}/like`,
      undefined,
      {
        correlationId: opts?.correlationId,
      },
    );
  }

  /**
   * Toggle bookmark on an icon set
   */
  async toggleBookmark(
    iconSetId: string,
    opts?: ApiCallOptions,
  ): Promise<{ isBookmarked: boolean }> {
    return this.apiClient.request<{ isBookmarked: boolean }>(
      'POST',
      `/api/icon-sets/${iconSetId}/bookmark`,
      undefined,
      { correlationId: opts?.correlationId },
    );
  }

  /**
   * Bookmark an icon set
   */
  async bookmark(iconSetId: string, opts?: ApiCallOptions): Promise<void> {
    await this.apiClient.request(
      'POST',
      `/api/icon-sets/${iconSetId}/bookmark`,
      undefined,
      {
        correlationId: opts?.correlationId,
      },
    );
  }

  /**
   * Remove bookmark from an icon set
   */
  async unbookmark(iconSetId: string, opts?: ApiCallOptions): Promise<void> {
    await this.apiClient.request(
      'DELETE',
      `/api/icon-sets/${iconSetId}/bookmark`,
      undefined,
      {
        correlationId: opts?.correlationId,
      },
    );
  }

  /**
   * Publish/unpublish an icon set
   */
  async setPublished(
    iconSetId: string,
    published: boolean,
    opts?: ApiCallOptions,
  ): Promise<{ iconSet: IconSet }> {
    return this.update(iconSetId, { pub: published }, opts);
  }

  // =====================================================
  // Icon Management
  // =====================================================

  /**
   * Add an icon to an icon set
   */
  async addIcon(
    iconSetId: string,
    data: CreateIcon,
    opts?: ApiCallOptions,
  ): Promise<{ icon: IconItem }> {
    const validationResult = CreateIconSchema.safeParse(data);
    if (!validationResult.success) {
      console.error(
        '[IconSetApiService.addIcon] Validation failed:',
        validationResult.error,
      );
      throw new Error(
        'Invalid icon data. Please check all fields and try again.',
      );
    }

    return this.apiClient.request<{ icon: IconItem }>(
      'POST',
      `/api/icon-sets/${iconSetId}/icons`,
      data,
      { correlationId: opts?.correlationId },
    );
  }

  /**
   * Update an icon in an icon set
   */
  async updateIcon(
    iconSetId: string,
    iconKey: string,
    // To change the icon image, pass `generationId` from generateIcon (the
    // server reads the SVG it produced). The client never sends raw SVG.
    updates: {
      nm?: string;
      desc?: string;
      sort?: number;
      generationId?: string;
      cat?: string | null;
      tags?: Array<string> | null;
    },
    opts?: ApiCallOptions,
  ): Promise<{ icon: IconItem }> {
    return this.apiClient.request<{ icon: IconItem }>(
      'PUT',
      `/api/icon-sets/${iconSetId}/icons/${iconKey}`,
      updates,
      { correlationId: opts?.correlationId },
    );
  }

  /**
   * Delete an icon from an icon set
   */
  async deleteIcon(
    iconSetId: string,
    iconKey: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiClient.request(
      'DELETE',
      `/api/icon-sets/${iconSetId}/icons/${iconKey}`,
      undefined,
      {
        correlationId: opts?.correlationId,
      },
    );
  }

  /**
   * Save an AI-generated icon by its generation token
   * Used when saving preview icons with a real key
   */
  async saveAIGeneratedIcon(
    iconSetId: string,
    iconKey: string,
    data: {
      generationId: string;
      nm: string;
      desc: string;
      category?: string;
      tags?: string[];
    },
    opts?: ApiCallOptions,
  ): Promise<{ icon: IconItem }> {
    return this.apiClient.request<{ icon: IconItem }>(
      'POST',
      `/api/icon-sets/${iconSetId}/icons/${iconKey}/ai-generated`,
      {
        generationId: data.generationId,
        nm: data.nm,
        desc: data.desc,
        category: data.category,
        tags: data.tags,
      },
      { correlationId: opts?.correlationId },
    );
  }

  // =====================================================
  // AI Icon Generation
  // =====================================================

  /**
   * Generate an icon using AI
   */
  async generateIcon(
    iconSetId: string,
    iconKey: string,
    description: string,
    options?: {
      style?: string;
      quality?: ImagenQuality;
      /** Skip 10% Lucide-style padding - icon fills entire frame */
      noPadding?: boolean;
      /** Corner smoothing percentage (0-100) for potrace conversion */
      cornerSmoothing?: number;
    },
  ): Promise<IconGenerationResponse> {
    return this.apiClient.request<IconGenerationResponse>(
      'POST',
      '/api/generate/icon-set-icon',
      {
        iconSetId,
        key: iconKey,
        description,
        style: options?.style,
        quality: options?.quality,
        noPadding: options?.noPadding,
        cornerSmoothing: options?.cornerSmoothing,
      },
    );
  }

  /**
   * Generate multiple icons using AI (queued)
   */
  async generateIconBatch(
    iconSetId: string,
    icons: Array<{ key: string; description: string }>,
    style?: string,
  ): Promise<{
    results: Map<string, IconGenerationResponse>;
  }> {
    return this.apiClient.request('POST', '/api/generate/icons', {
      iconSetId,
      icons,
      style,
    });
  }

  // =====================================================
  // Icon Overrides (for users customizing community sets)
  // =====================================================

  /**
   * Override an icon in a community set
   */
  async overrideIcon(
    iconSetId: string,
    iconKey: string,
    data: { nm?: string; desc?: string; svg?: string; sort?: number },
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiClient.request(
      'POST',
      `/api/icon-sets/${iconSetId}/overrides/${iconKey}`,
      data,
      { correlationId: opts?.correlationId },
    );
  }

  /**
   * Hide an icon in a community set
   */
  async hideIcon(
    iconSetId: string,
    iconKey: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiClient.request(
      'POST',
      `/api/icon-sets/${iconSetId}/overrides/${iconKey}`,
      { isHid: true },
      { correlationId: opts?.correlationId },
    );
  }

  /**
   * Unhide an icon in a community set
   */
  async unhideIcon(
    iconSetId: string,
    iconKey: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiClient.request(
      'DELETE',
      `/api/icon-sets/${iconSetId}/overrides/${iconKey}`,
      undefined,
      { correlationId: opts?.correlationId },
    );
  }

  // =====================================================
  // Icon Likes (for community icons)
  // =====================================================

  /**
   * Like an individual icon in a community icon set
   */
  async likeIcon(
    iconSetId: string,
    iconId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiClient.request(
      'POST',
      `/api/icon-sets/${iconSetId}/icons/${iconId}/like`,
      undefined,
      {
        correlationId: opts?.correlationId,
      },
    );
  }

  /**
   * Unlike an individual icon
   */
  async unlikeIcon(
    iconSetId: string,
    iconId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiClient.request(
      'DELETE',
      `/api/icon-sets/${iconSetId}/icons/${iconId}/like`,
      undefined,
      {
        correlationId: opts?.correlationId,
      },
    );
  }

  // =====================================================
  // Discover (Featured Content)
  // =====================================================

  /**
   * Get top-liked icons for a time period
   * @param period - 'day', 'week', 'month', or 'year'
   */
  async getTopIcons(
    period: TimePeriod = DEFAULT_TIME_PERIOD,
    limit = 10,
  ): Promise<{
    icons: Array<{
      id: string;
      iconSetId: string;
      iconSetName: string;
      key: string;
      name: string;
      svg: string | null;
      likeCnt: number;
      periodLikes: number;
      isLiked: boolean;
      creatorUn: string | null;
    }>;
  }> {
    return this.apiClient.request(
      'GET',
      `/api/icon-sets/discover/icons?period=${period}&limit=${limit}`,
    );
  }

  /**
   * Get top-liked icon sets for a time period
   * @param period - 'day', 'week', 'month', or 'year'
   */
  async getTopIconSets(
    period: TimePeriod = DEFAULT_TIME_PERIOD,
    limit = 10,
  ): Promise<{
    iconSets: Array<{
      id: string;
      name: string;
      description: string | null;
      iconStyle: string | null;
      iconCount: number;
      likeCnt: number;
      periodLikes: number;
      isLiked: boolean;
      creatorUn: string | null;
      previewIcons: Array<{ id: string; key: string; svg: string }>;
    }>;
  }> {
    return this.apiClient.request(
      'GET',
      `/api/icon-sets/discover/sets?period=${period}&limit=${limit}`,
    );
  }
}
