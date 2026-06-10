declare module 'google-play-scraper' {
  export interface AppReview {
    id: string;
    userName: string;
    userImage?: string;
    date: string;
    score: number;
    scoreText?: string;
    url?: string;
    title?: string;
    text: string;
    replyDate?: string;
    replyText?: string;
    version?: string;
    thumbsUp: number;
    criterias?: Array<{
      criteria: string;
      rating: number;
    }>;
  }

  export interface ReviewOptions {
    appId: string;
    sort?: number;
    num?: number;
    country?: string;
    lang?: string;
    paginate?: boolean;
    nextPaginationToken?: string;
  }

  export const sort: {
    NEWEST: number;
    RATING: number;
    HELPFULNESS: number;
  };

  export function reviews(options: ReviewOptions): Promise<{
    data: AppReview[];
    nextPaginationToken?: string;
  }>;

  const gplay: {
    reviews: typeof reviews;
    sort: typeof sort;
  };

  export default gplay;
}
