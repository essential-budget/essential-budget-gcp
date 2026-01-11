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

import { ApiClient } from '../ApiClient';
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

/** Moderation data for AI-generated icons */
interface IconModerationData {
  textModeratedAt?: string;
  moderatedAt?: string;
  moderatedAiPrompt?: string;
}

/** AI-suggested metadata for icons */
interface IconMetadata {
  category: string;
  tags: string[];
  /** Expanded visual description for generating variations */
  expandedDescription?: string;
}

/** Which step in the generation pipeline failed */
type IconGenerationStep = 'text-moderation' | 'image-generation' | 'image-moderation' | 'svg-conversion';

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
  /** Moderation data for saving preview icons with real keys */
  moderation?: IconModerationData;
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

  private constructor() {}

  static getInstance(): IconSetApiService {
    if (!IconSetApiService.instance) {
      IconSetApiService.instance = new IconSetApiService();
    }
    return IconSetApiService.instance;
  }

  /**
   * List user's icon sets
   */
  async list(): Promise<IconSetListResponse> {
    return this.apiClient.request<IconSetListResponse>('GET', '/api/icon-sets');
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
  }): Promise<CommunityIconSetResponse> {
    const queryParams = new URLSearchParams();
    if (params.search) queryParams.set('q', params.search);
    if (params.sortBy) queryParams.set('sortBy', params.sortBy);
    if (params.limit) queryParams.set('limit', params.limit.toString());
    if (params.offset) queryParams.set('offset', params.offset.toString());
    if (params.bookmarkedOnly) queryParams.set('bookmarkedOnly', 'true');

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
    return this.apiClient.request<IconSetResponse>('GET', `/api/icon-sets/${iconSetId}`);
  }

  /**
   * Get icon set metadata only (no icons)
   * Lightweight endpoint for displaying icon set name in dialogs
   */
  async getMetadata(iconSetId: string): Promise<{ iconSet: IconSet }> {
    return this.apiClient.request<{ iconSet: IconSet }>('GET', `/api/icon-sets/${iconSetId}/metadata`);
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
  async create(data: CreateIconSet): Promise<{ iconSet: IconSet }> {
    const validationResult = CreateIconSetSchema.safeParse(data);
    if (!validationResult.success) {
      console.error('[IconSetApiService.create] Validation failed:', validationResult.error);
      throw new Error('Invalid icon set data. Please check all fields and try again.');
    }

    return this.apiClient.request<{ iconSet: IconSet }>('POST', '/api/icon-sets', data);
  }

  /**
   * Update an icon set
   */
  async update(iconSetId: string, updates: UpdateIconSet): Promise<{ iconSet: IconSet }> {
    const validationResult = UpdateIconSetSchema.safeParse(updates);
    if (!validationResult.success) {
      console.error('[IconSetApiService.update] Validation failed:', validationResult.error);
      throw new Error('Invalid icon set data. Please check all fields and try again.');
    }

    return this.apiClient.request<{ iconSet: IconSet }>(
      'PUT',
      `/api/icon-sets/${iconSetId}`,
      updates,
    );
  }

  /**
   * Delete an icon set (will fail if icon set is in use)
   */
  async delete(iconSetId: string): Promise<void> {
    await this.apiClient.request('DELETE', `/api/icon-sets/${iconSetId}`);
  }

  /**
   * Force delete an icon set even if it's in use
   */
  async deleteForce(iconSetId: string): Promise<void> {
    await this.apiClient.request('DELETE', `/api/icon-sets/${iconSetId}?force=true`);
  }

  /**
   * Get usage information for an icon set
   */
  async getUsage(iconSetId: string): Promise<IconSetUsageResponse> {
    return this.apiClient.request<IconSetUsageResponse>('GET', `/api/icon-sets/${iconSetId}/usage`);
  }

  /**
   * Revoke permissions on an icon set (becomes read-only)
   */
  async revoke(iconSetId: string): Promise<void> {
    await this.apiClient.request('POST', `/api/icon-sets/${iconSetId}/revoke`);
  }

  /**
   * Like an icon set
   */
  async like(iconSetId: string): Promise<void> {
    await this.apiClient.request('POST', `/api/icon-sets/${iconSetId}/like`);
  }

  /**
   * Unlike an icon set
   */
  async unlike(iconSetId: string): Promise<void> {
    await this.apiClient.request('DELETE', `/api/icon-sets/${iconSetId}/like`);
  }

  /**
   * Toggle bookmark on an icon set
   */
  async toggleBookmark(iconSetId: string): Promise<{ isBookmarked: boolean }> {
    return this.apiClient.request<{ isBookmarked: boolean }>(
      'POST',
      `/api/icon-sets/${iconSetId}/bookmark`,
    );
  }

  /**
   * Bookmark an icon set
   */
  async bookmark(iconSetId: string): Promise<void> {
    await this.apiClient.request('POST', `/api/icon-sets/${iconSetId}/bookmark`);
  }

  /**
   * Remove bookmark from an icon set
   */
  async unbookmark(iconSetId: string): Promise<void> {
    await this.apiClient.request('DELETE', `/api/icon-sets/${iconSetId}/bookmark`);
  }

  /**
   * Publish/unpublish an icon set
   */
  async setPublished(iconSetId: string, published: boolean): Promise<{ iconSet: IconSet }> {
    return this.update(iconSetId, { pub: published });
  }

  // =====================================================
  // Icon Management
  // =====================================================

  /**
   * Add an icon to an icon set
   */
  async addIcon(iconSetId: string, data: CreateIcon): Promise<{ icon: IconItem }> {
    const validationResult = CreateIconSchema.safeParse(data);
    if (!validationResult.success) {
      console.error('[IconSetApiService.addIcon] Validation failed:', validationResult.error);
      throw new Error('Invalid icon data. Please check all fields and try again.');
    }

    return this.apiClient.request<{ icon: IconItem }>(
      'POST',
      `/api/icon-sets/${iconSetId}/icons`,
      data,
    );
  }

  /**
   * Update an icon in an icon set
   */
  async updateIcon(
    iconSetId: string,
    iconKey: string,
    updates: { nm?: string; desc?: string; sort?: number; svg?: string },
  ): Promise<{ icon: IconItem }> {
    return this.apiClient.request<{ icon: IconItem }>(
      'PUT',
      `/api/icon-sets/${iconSetId}/icons/${iconKey}`,
      updates,
    );
  }

  /**
   * Delete an icon from an icon set
   */
  async deleteIcon(iconSetId: string, iconKey: string): Promise<void> {
    await this.apiClient.request('DELETE', `/api/icon-sets/${iconSetId}/icons/${iconKey}`);
  }

  /**
   * Upload SVG for an icon
   */
  async uploadIconSvg(iconSetId: string, iconKey: string, svg: string): Promise<{ icon: IconItem }> {
    return this.apiClient.request<{ icon: IconItem }>(
      'POST',
      `/api/icon-sets/${iconSetId}/icons/${iconKey}/upload`,
      { svg },
    );
  }

  /**
   * Save an AI-generated icon with moderation data
   * Used when saving preview icons with a real key
   */
  async saveAIGeneratedIcon(
    iconSetId: string,
    iconKey: string,
    data: {
      svg: string;
      nm: string;
      desc: string;
      moderation: IconModerationData;
      category?: string;
      tags?: string[];
      expandedDescription?: string;
    },
  ): Promise<{ icon: IconItem }> {
    return this.apiClient.request<{ icon: IconItem }>(
      'POST',
      `/api/icon-sets/${iconSetId}/icons/${iconKey}/ai-generated`,
      {
        svg: data.svg,
        nm: data.nm,
        desc: data.desc,
        ...data.moderation,
        category: data.category,
        tags: data.tags,
        expandedDescription: data.expandedDescription,
      },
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
  ): Promise<void> {
    await this.apiClient.request(
      'POST',
      `/api/icon-sets/${iconSetId}/overrides/${iconKey}`,
      data,
    );
  }

  /**
   * Hide an icon in a community set
   */
  async hideIcon(iconSetId: string, iconKey: string): Promise<void> {
    await this.apiClient.request(
      'POST',
      `/api/icon-sets/${iconSetId}/overrides/${iconKey}`,
      { isHid: true },
    );
  }

  /**
   * Unhide an icon in a community set
   */
  async unhideIcon(iconSetId: string, iconKey: string): Promise<void> {
    await this.apiClient.request(
      'DELETE',
      `/api/icon-sets/${iconSetId}/overrides/${iconKey}`,
    );
  }

  // =====================================================
  // Icon Likes (for community icons)
  // =====================================================

  /**
   * Like an individual icon in a community icon set
   */
  async likeIcon(iconSetId: string, iconId: string): Promise<void> {
    await this.apiClient.request('POST', `/api/icon-sets/${iconSetId}/icons/${iconId}/like`);
  }

  /**
   * Unlike an individual icon
   */
  async unlikeIcon(iconSetId: string, iconId: string): Promise<void> {
    await this.apiClient.request('DELETE', `/api/icon-sets/${iconSetId}/icons/${iconId}/like`);
  }

  // =====================================================
  // Discover (Featured Content)
  // =====================================================

  /**
   * Get top-liked icons for a time period
   * @param period - 'day', 'week', 'month', or 'year'
   */
  async getTopIcons(period: TimePeriod = DEFAULT_TIME_PERIOD, limit = 10): Promise<{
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
    return this.apiClient.request('GET', `/api/icon-sets/discover/icons?period=${period}&limit=${limit}`);
  }

  /**
   * Get top-liked icon sets for a time period
   * @param period - 'day', 'week', 'month', or 'year'
   */
  async getTopIconSets(period: TimePeriod = DEFAULT_TIME_PERIOD, limit = 10): Promise<{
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
    }>;
  }> {
    return this.apiClient.request('GET', `/api/icon-sets/discover/sets?period=${period}&limit=${limit}`);
  }
}
