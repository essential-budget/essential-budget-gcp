/**
 * ThemeApiService - Handles all theme-related API operations
 *
 * Responsibilities:
 * - Theme CRUD operations
 * - Theme listing and search
 * - Community/template browsing
 * - Like/copy operations
 * - AI color generation
 */

import { Subject } from 'rxjs';
import { ApiClient } from '../ApiClient';
import {
  CreateThemeSchema,
  UpdateThemeSchema,
  type Theme,
  type ThemeListItem,
  type CreateTheme,
  type UpdateTheme,
} from '@my-eb-app/shared/schemas/budget-tracker';

interface ThemeListResponse {
  themes: ThemeListItem[];
  total: number;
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

interface CopyThemeResponse {
  theme: Theme;
}

export class ThemeApiService {
  private static instance: ThemeApiService;
  private apiClient = ApiClient.getInstance();

  // Subject for theme update notifications (emits themeId when a theme is updated)
  private themeUpdatedSubject = new Subject<string>();
  public readonly themeUpdated$ = this.themeUpdatedSubject.asObservable();

  private constructor() {}

  static getInstance(): ThemeApiService {
    if (!ThemeApiService.instance) {
      ThemeApiService.instance = new ThemeApiService();
    }
    return ThemeApiService.instance;
  }

  /**
   * List user's themes
   */
  async list(): Promise<ThemeListResponse> {
    return this.apiClient.request<ThemeListResponse>('GET', '/api/themes');
  }

  /**
   * Get template themes (official Anthropic templates)
   */
  async templates(): Promise<{ templates: ThemeListItem[] }> {
    return this.apiClient.request<{ templates: ThemeListItem[] }>(
      'GET',
      '/api/themes/templates',
    );
  }

  /**
   * Browse community themes (public published themes)
   */
  async community(params: {
    search?: string;
    sortBy?: 'popular' | 'copies' | 'likes' | 'recent';
    limit?: number;
    offset?: number;
  }): Promise<ThemeListResponse> {
    const queryParams = new URLSearchParams();
    if (params.search) queryParams.set('q', params.search);
    if (params.sortBy) queryParams.set('sortBy', params.sortBy);
    if (params.limit) queryParams.set('limit', params.limit.toString());
    if (params.offset) queryParams.set('offset', params.offset.toString());

    const queryString = queryParams.toString();
    const path = queryString
      ? `/api/themes/public?${queryString}`
      : '/api/themes/public';

    return this.apiClient.request<ThemeListResponse>('GET', path);
  }

  /**
   * Get a single theme by ID
   */
  async get(themeId: string): Promise<ThemeResponse> {
    return this.apiClient.request<ThemeResponse>('GET', `/api/themes/${themeId}`);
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
   * Create a new theme
   */
  async create(data: CreateTheme): Promise<ThemeResponse> {
    const validationResult = CreateThemeSchema.safeParse(data);
    if (!validationResult.success) {
      console.error('[ThemeApiService.create] Validation failed:', validationResult.error);
      throw new Error('Invalid theme data. Please check all fields and try again.');
    }

    return this.apiClient.request<ThemeResponse>('POST', '/api/themes', data);
  }

  /**
   * Update a theme
   */
  async update(themeId: string, updates: UpdateTheme): Promise<ThemeResponse> {
    const validationResult = UpdateThemeSchema.safeParse(updates);
    if (!validationResult.success) {
      console.error('[ThemeApiService.update] Validation failed:', validationResult.error);
      throw new Error('Invalid theme data. Please check all fields and try again.');
    }

    const response = await this.apiClient.request<ThemeResponse>(
      'PUT',
      `/api/themes/${themeId}`,
      updates,
    );

    // Notify subscribers that this theme was updated
    this.themeUpdatedSubject.next(themeId);

    return response;
  }

  /**
   * Delete a theme
   */
  async delete(themeId: string): Promise<void> {
    await this.apiClient.request('DELETE', `/api/themes/${themeId}`);
  }

  /**
   * Toggle like on a theme
   */
  async toggleLike(themeId: string): Promise<ToggleLikeResponse> {
    return this.apiClient.request<ToggleLikeResponse>(
      'POST',
      `/api/themes/${themeId}/like`,
    );
  }

  /**
   * Copy a community/template theme
   */
  async copy(themeId: string): Promise<CopyThemeResponse> {
    return this.apiClient.request<CopyThemeResponse>(
      'POST',
      `/api/themes/${themeId}/copy`,
    );
  }

  /**
   * Publish/unpublish a theme
   */
  async setPublished(themeId: string, published: boolean): Promise<ThemeResponse> {
    return this.update(themeId, { pub: published });
  }

  /**
   * Generate theme colors using AI
   */
  async generateColors(description: string, preset?: string): Promise<{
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
    return this.apiClient.request('POST', '/api/generate/theme-colors', payload);
  }
}
