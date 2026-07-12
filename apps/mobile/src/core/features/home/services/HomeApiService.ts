import { ApiClient } from '@/services/api/ApiClient';
import type { HomeDashboardResponse } from '@my-eb-app/shared/schemas/budget-tracker';

/**
 * Home dashboard reads. The backend aggregates the five dashboard-specific
 * data sets into one response, including cross-budget RLS for recent entities.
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

  async getDashboard(limit = 10): Promise<HomeDashboardResponse> {
    return this.apiClient.request<HomeDashboardResponse>(
      'GET',
      `/api/home/dashboard?limit=${limit}`,
    );
  }
}

export const homeApiService = HomeApiService.getInstance();
