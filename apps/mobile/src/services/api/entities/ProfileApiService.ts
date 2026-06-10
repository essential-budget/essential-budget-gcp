/**
 * ProfileApiService - Handles public creator profile API operations
 *
 * Responsibilities:
 * - Fetch creator profiles (icon sets, themes, and budgets they've published)
 * - Like/unlike icon sets and themes from profile pages
 */

import { ApiClient } from '../ApiClient';
import type {
  IconSetListItem,
  ThemeListItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';

export interface ProfileBudgetItem {
  id: string;
  nm: string;
  cur: string;
  ai?: boolean;
  int?: boolean;
  acc: typeof ACCESS_TYPE.PUBLIC; // profile budgets are always public
  thmId?: string;
  icnSetId?: string;
  upd: string;
  ownerUsername: string;
  madePublicAt: string | null;
  isBookmarked?: boolean;
  isLiked?: boolean;
  likeCnt?: number;
  subCnt?: number;
}

interface ProfileResponse {
  username: string;
  profileVisible: boolean;
  isOwnProfile: boolean;
  visThemes: boolean;
  visIconSets: boolean;
  visBudgets: boolean;
  iconSets: Array<IconSetListItem & { isLiked?: boolean; dlCnt?: number }>;
  themes: Array<ThemeListItem & { creatorUn?: string; isLiked?: boolean }>;
  budgets: ProfileBudgetItem[];
}

export class ProfileApiService {
  private static instance: ProfileApiService;
  private apiClient = ApiClient.getInstance();

  private constructor() {}

  static getInstance(): ProfileApiService {
    if (!ProfileApiService.instance) {
      ProfileApiService.instance = new ProfileApiService();
    }
    return ProfileApiService.instance;
  }

  /**
   * Get a creator's public profile
   */
  async getProfile(username: string): Promise<ProfileResponse> {
    return this.apiClient.request<ProfileResponse>(
      'GET',
      `/api/profiles/${encodeURIComponent(username)}`,
    );
  }

  /**
   * Like an icon set from a profile page
   */
  async likeIconSet(
    username: string,
    iconSetId: string,
  ): Promise<{ success: boolean }> {
    return this.apiClient.request<{ success: boolean }>(
      'POST',
      `/api/profiles/${encodeURIComponent(username)}/icon-sets/${iconSetId}/like`,
    );
  }

  /**
   * Unlike an icon set from a profile page
   */
  async unlikeIconSet(
    username: string,
    iconSetId: string,
  ): Promise<{ success: boolean }> {
    return this.apiClient.request<{ success: boolean }>(
      'DELETE',
      `/api/profiles/${encodeURIComponent(username)}/icon-sets/${iconSetId}/like`,
    );
  }

  /**
   * Like a theme from a profile page
   */
  async likeTheme(
    username: string,
    themeId: string,
  ): Promise<{ success: boolean }> {
    return this.apiClient.request<{ success: boolean }>(
      'POST',
      `/api/profiles/${encodeURIComponent(username)}/themes/${themeId}/like`,
    );
  }

  /**
   * Unlike a theme from a profile page
   */
  async unlikeTheme(
    username: string,
    themeId: string,
  ): Promise<{ success: boolean }> {
    return this.apiClient.request<{ success: boolean }>(
      'DELETE',
      `/api/profiles/${encodeURIComponent(username)}/themes/${themeId}/like`,
    );
  }

  /**
   * Add a public budget to user's bookmarks
   */
  async bookmarkBudget(budgetId: string): Promise<{ success: boolean }> {
    return this.apiClient.request<{ success: boolean }>(
      'POST',
      `/api/budgets/${budgetId}/add-public`,
    );
  }

  /**
   * Remove a public budget from user's bookmarks
   */
  async unbookmarkBudget(budgetId: string): Promise<{ success: boolean }> {
    return this.apiClient.request<{ success: boolean }>(
      'DELETE',
      `/api/budgets/${budgetId}/remove-public`,
    );
  }

  /**
   * Like a budget from a profile page
   */
  async likeBudget(
    username: string,
    budgetId: string,
  ): Promise<{ success: boolean }> {
    return this.apiClient.request<{ success: boolean }>(
      'POST',
      `/api/profiles/${encodeURIComponent(username)}/budgets/${budgetId}/like`,
    );
  }

  /**
   * Unlike a budget from a profile page
   */
  async unlikeBudget(
    username: string,
    budgetId: string,
  ): Promise<{ success: boolean }> {
    return this.apiClient.request<{ success: boolean }>(
      'DELETE',
      `/api/profiles/${encodeURIComponent(username)}/budgets/${budgetId}/like`,
    );
  }
}
