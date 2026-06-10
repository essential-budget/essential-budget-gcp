declare module 'app-store-scraper' {
  export interface AppStoreReview {
    id: string;
    userName: string;
    userUrl?: string;
    version: string;
    score: number;
    title: string;
    text: string;
    url?: string;
    updated: string;
  }

  export interface ReviewOptions {
    id: string;
    country?: string;
    page?: number;
    sort?: number;
  }

  export const sort: {
    RECENT: number;
    HELPFUL: number;
  };

  export function reviews(options: ReviewOptions): Promise<AppStoreReview[]>;

  const appStore: {
    reviews: typeof reviews;
    sort: typeof sort;
  };

  export default appStore;
}
