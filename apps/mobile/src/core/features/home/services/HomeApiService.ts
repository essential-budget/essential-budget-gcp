import { ApiClient } from '@/services/api/ApiClient';
import type { RecentHomeItem } from '@my-eb-app/shared/schemas/budget-tracker';

/** Which home "Recent" card to fetch. Maps 1:1 to the /api/home/recent-* paths. */
export type RecentKind = 'receipts' | 'shopping-lists' | 'recipes';

/**
 * Home dashboard reads. Each "Recent" card fetches ONE request that the backend
 * has already aggregated across every budget the user can access, instead of the
 * client fanning out one request per budget. Read-only; goes through ApiClient so
 * it gets the standard auth + timeout + retry (unlike a raw fetch).
 */
export class HomeApiService {
  private static instance: HomeApiService;
  private apiClient = ApiClient.getInstance();

  static getInstance(): HomeApiService {
    if (!HomeApiService.instance) {
      HomeApiService.instance = new HomeApiService();
    }
    return HomeApiService.instance;
  }

  async getRecent(kind: RecentKind, limit = 10): Promise<RecentHomeItem[]> {
    const { items } = await this.apiClient.request<{
      items: RecentHomeItem[];
    }>('GET', `/api/home/recent-${kind}?limit=${limit}`);
    return items;
  }
}

export const homeApiService = HomeApiService.getInstance();
