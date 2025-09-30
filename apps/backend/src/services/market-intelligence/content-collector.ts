/**
 * Content Collector Service
 *
 * Collects content from various sources (Reddit, YouTube, App Stores, Blogs)
 * for market intelligence analysis
 */

import Snoowrap from 'snoowrap';
import { youtube_v3 } from '@googleapis/youtube';
import Parser from 'rss-parser';
import appStore from 'app-store-scraper';
import gplay from 'google-play-scraper';
import { MarketIntelligenceRepository } from '../../repositories/admin-market-intelligence.repository';
import { env } from '../../lib/config/env';
import { withRetry, RETRY_CONFIGS } from '../../utils/retry';
import { logger } from '../../utils/logger';
import type { IntelligenceSource } from '../../repositories/admin-market-intelligence.repository';

export interface CollectionResult {
  youtube: {
    collected: number;
    errors: Array<{ sourceId: string; error: string }>;
  };
  reddit: {
    collected: number;
    errors: Array<{ sourceId: string; error: string }>;
  };
  blog: {
    collected: number;
    errors: Array<{ sourceId: string; error: string }>;
  };
  appStore: {
    collected: number;
    errors: Array<{ sourceId: string; error: string }>;
  };
  total: number;
}

export class ContentCollectorService {
  private reddit?: Snoowrap;
  private youtube?: youtube_v3.Youtube;
  private rssParser: Parser;
  private repository: MarketIntelligenceRepository;

  constructor() {
    this.rssParser = new Parser();
    this.repository = new MarketIntelligenceRepository();
    this.initializeClients();
  }

  private initializeClients(): void {
    // Initialize Reddit API if credentials are available
    if (
      env.ADMIN_REDDIT_CLIENT_ID &&
      env.ADMIN_REDDIT_CLIENT_SECRET &&
      env.ADMIN_REDDIT_REFRESH_TOKEN
    ) {
      this.reddit = new Snoowrap({
        userAgent: 'eb-app-market-intelligence/1.0.0',
        clientId: env.ADMIN_REDDIT_CLIENT_ID,
        clientSecret: env.ADMIN_REDDIT_CLIENT_SECRET,
        refreshToken: env.ADMIN_REDDIT_REFRESH_TOKEN,
      });
    }

    // Initialize YouTube API if key is available
    if (env.ADMIN_YOUTUBE_API_KEY) {
      // Dynamic import for Google APIs
      import('@googleapis/youtube').then((module) => {
        // Use the youtube constructor directly from the module
        this.youtube = module.youtube({
          version: 'v3',
          auth: env.ADMIN_YOUTUBE_API_KEY,
        });
      });
    }
  }

  /**
   * Collect content from all active sources
   * Public method for route handlers
   */
  async collectAll(): Promise<CollectionResult> {
    return this.collectFromAllSources();
  }

  /**
   * Collect content from a specific source
   * Public method for route handlers
   */
  async collectFromSource(
    source: IntelligenceSource,
  ): Promise<{ count: number; errors?: string[] }> {
    try {
      switch (source.sourceType) {
        case 'reddit':
          return await this.collectRedditSubreddit(source);
        case 'youtube':
          return await this.collectYouTubeChannel(source);
        case 'blog':
          return await this.collectBlogFeed(source);
        default:
          return {
            count: 0,
            errors: [`Unsupported source type: ${source.sourceType}`],
          };
      }
    } catch (error) {
      return {
        count: 0,
        errors: [error instanceof Error ? error.message : String(error)],
      };
    }
  }

  /**
   * Collect content from all active sources
   * Internal implementation
   */
  private async collectFromAllSources(): Promise<CollectionResult> {
    const sources = await this.repository.getSources();
    const collectionRun = await this.repository.startCollectionRun('manual');

    const results: CollectionResult = {
      youtube: { collected: 0, errors: [] },
      reddit: { collected: 0, errors: [] },
      blog: { collected: 0, errors: [] },
      appStore: { collected: 0, errors: [] },
      total: 0,
    };

    for (const source of sources) {
      if (!source.isActive) continue;

      try {
        switch (source.sourceType) {
          case 'youtube':
            if (this.youtube) {
              const ytResults = await this.collectYouTubeChannel(source);
              results.youtube.collected += ytResults.count;
            }
            break;

          case 'reddit': {
            if (this.reddit) {
              const redditResults = await this.collectRedditSubreddit(source);
              results.reddit.collected += redditResults.count;
            }
            break;
          }

          case 'blog': {
            const blogResults = await this.collectBlogFeed(source);
            results.blog.collected += blogResults.count;
            break;
          }
        }

        // Update last scraped timestamp
        await this.repository.updateSourceLastScraped(source.id);
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        results[
          source.sourceType as keyof Omit<CollectionResult, 'total'>
        ].errors.push({
          sourceId: source.id,
          error: errorMessage,
        });
      }
    }

    results.total =
      results.youtube.collected +
      results.reddit.collected +
      results.blog.collected +
      results.appStore.collected;

    // Complete the collection run
    await this.repository.completeCollectionRun(
      collectionRun.id,
      {
        collected: results.total,
        processed: 0,
        failed:
          results.youtube.errors.length +
          results.reddit.errors.length +
          results.blog.errors.length +
          results.appStore.errors.length,
      },
      [
        ...results.youtube.errors,
        ...results.reddit.errors,
        ...results.blog.errors,
        ...results.appStore.errors,
      ].map((e) => ({
        error: e.error,
        timestamp: new Date(),
        details: { sourceId: e.sourceId },
      })),
    );

    return results;
  }

  /**
   * Collect from Reddit subreddit with retry logic
   */
  private async collectRedditSubreddit(
    source: IntelligenceSource,
  ): Promise<{ count: number }> {
    if (!this.reddit) {
      throw new Error('Reddit client not initialized');
    }

    const subredditName = source.sourceIdentifier.replace('r/', '');
    const subreddit = this.reddit.getSubreddit(subredditName);

    // Get hot posts from the last week with retry logic
    const posts = await withRetry(async () => subreddit.getHot({ limit: 25 }), {
      ...RETRY_CONFIGS.reddit,
      onRetry: (attempt, error) => {
        const err = error as { message?: string };
        logger.warn(`Reddit API retry for subreddit ${subredditName}`, {
          attempt,
          error: err.message || String(error),
          sourceId: source.id,
        });
      },
    });

    let collected = 0;
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

    for (const post of posts) {
      // Skip if too old
      if (post.created_utc * 1000 < weekAgo) continue;

      // Check if content already exists
      const exists = await this.repository.contentExists('reddit', post.id);
      if (exists) continue;

      // Check if it's relevant using keywords
      const relevantKeywords = await this.getRelevantKeywords();
      const content = `${post.title} ${post.selftext}`.toLowerCase();
      const isRelevant = this.isContentRelevant(content, relevantKeywords);

      if (!isRelevant) continue;

      try {
        // Get top comments - type assertion for Snoowrap compatibility
        await (
          post.expandReplies as unknown as (options: {
            limit: number;
            depth: number;
          }) => Promise<void>
        )({ limit: 10, depth: 1 });
        const topComments = post.comments
          .slice(0, 10)
          .map((comment: { body: string }) => comment.body)
          .join('\n\n---\n\n');

        // Store raw content
        await this.repository.createRawContent({
          sourceId: source.id,
          contentType: 'reddit_post',
          title: post.title,
          rawContent: `${post.selftext}\n\n===COMMENTS===\n\n${topComments}`,
          url: `https://reddit.com${post.permalink}`,
          author: post.author.name,
          publishedDate: new Date(post.created_utc * 1000),
          metadata: {
            reddit_id: post.id,
            subreddit: subredditName,
            score: post.score,
            numComments: post.num_comments,
          },
        });

        collected++;
      } catch (error) {
        console.error(`Error processing Reddit post ${post.id}:`, error);
      }
    }

    return { count: collected };
  }

  /**
   * Collect from YouTube channel with retry logic
   */
  private async collectYouTubeChannel(
    source: IntelligenceSource,
  ): Promise<{ count: number }> {
    if (!this.youtube) {
      throw new Error('YouTube client not initialized');
    }

    // Get videos from the last 7 days
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 7);

    const response = await withRetry(
      async () =>
        this.youtube!.search.list({
          part: ['snippet'],
          channelId: source.sourceIdentifier,
          publishedAfter: weekAgo.toISOString(),
          maxResults: 10,
          order: 'date',
          type: ['video'],
        }),
      {
        ...RETRY_CONFIGS.youtube,
        onRetry: (attempt, error) => {
          const err = error as { message?: string };
          logger.warn(
            `YouTube API retry for channel ${source.sourceIdentifier}`,
            {
              attempt,
              error: err.message || String(error),
              sourceId: source.id,
            },
          );
        },
      },
    );

    let collected = 0;

    for (const item of response.data.items || []) {
      const videoId = item.id?.videoId;
      if (!videoId) continue;

      // Check if content already exists
      const exists = await this.repository.contentExists('youtube', videoId);
      if (exists) continue;

      try {
        // Get video details including description
        const videoDetails = await this.youtube.videos.list({
          part: ['snippet', 'contentDetails', 'statistics'],
          id: [videoId],
        });

        const video = videoDetails.data.items?.[0];
        if (!video) continue;

        // Get comments for the video
        const comments = await this.getYouTubeComments(videoId);

        // Store raw content
        await this.repository.createRawContent({
          sourceId: source.id,
          contentType: 'video',
          title: video.snippet?.title || '',
          rawContent: `${video.snippet?.description || ''}\n\n===COMMENTS===\n\n${comments}`,
          url: `https://youtube.com/watch?v=${videoId}`,
          author: video.snippet?.channelTitle || '',
          publishedDate: new Date(video.snippet?.publishedAt || Date.now()),
          metadata: {
            youtube_id: videoId,
            duration: video.contentDetails?.duration,
            viewCount: video.statistics?.viewCount,
            likeCount: video.statistics?.likeCount,
            commentCount: video.statistics?.commentCount,
          },
        });

        collected++;
      } catch (error) {
        console.error(`Error processing YouTube video ${videoId}:`, error);
      }
    }

    return { count: collected };
  }

  /**
   * Get YouTube comments for a video
   */
  private async getYouTubeComments(videoId: string): Promise<string> {
    if (!this.youtube) return '';

    try {
      const response = await this.youtube.commentThreads.list({
        part: ['snippet'],
        videoId: videoId,
        maxResults: 20,
        order: 'relevance',
      });

      const comments =
        response.data.items?.map((item) => {
          const comment = item.snippet?.topLevelComment?.snippet;
          return `${comment?.authorDisplayName}: ${comment?.textDisplay}`;
        }) || [];

      return comments.join('\n\n');
    } catch (error) {
      console.error(`Error fetching comments for video ${videoId}:`, error);
      return '';
    }
  }

  /**
   * Collect from blog RSS feed
   */
  private async collectBlogFeed(
    source: IntelligenceSource,
  ): Promise<{ count: number }> {
    const feed = await this.rssParser.parseURL(source.sourceIdentifier);

    let collected = 0;
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

    for (const item of feed.items || []) {
      const publishedDate = item.pubDate ? new Date(item.pubDate) : new Date();

      // Skip if too old
      if (publishedDate.getTime() < weekAgo) continue;

      // Check if content already exists
      const contentId = item.guid || item.link;
      if (!contentId) continue;

      const exists = await this.repository.contentExists('blog', contentId);
      if (exists) continue;

      try {
        // Store raw content
        await this.repository.createRawContent({
          sourceId: source.id,
          contentType: 'blog_article',
          title: item.title || '',
          rawContent: item.contentSnippet || item.content || '',
          url: item.link || '',
          author: item.creator || feed.title || '',
          publishedDate,
          metadata: {
            blog_id: item.guid,
            categories: item.categories,
          },
        });

        collected++;
      } catch (error) {
        console.error(`Error processing blog item ${contentId}:`, error);
      }
    }

    return { count: collected };
  }

  /**
   * Collect app store reviews for EB App and competitors
   */
  async collectAppStoreReviews(
    appId: string,
    appName: string,
  ): Promise<{ count: number }> {
    let collected = 0;

    try {
      const reviews = await appStore.reviews({
        id: appId,
        country: 'us',
        page: 1,
        sort: appStore.sort.RECENT,
      });

      for (const review of reviews) {
        // Check if already exists
        const exists = await this.repository.contentExists('blog', review.id);
        if (exists) continue;

        // Find or create source for this app
        let source = (await this.repository.getSources()).find(
          (s) => s.sourceIdentifier === appId,
        );

        if (!source) {
          source = await this.repository.addSource({
            sourceType: 'other',
            sourceIdentifier: appId,
            sourceName: `App Store - ${appName}`,
            category: 'app_reviews',
            isActive: true,
            metadata: { platform: 'ios', appName },
          });
        }

        await this.repository.createRawContent({
          sourceId: source.id,
          contentType: 'app_review',
          title: review.title,
          rawContent: review.text,
          author: review.userName,
          publishedDate: new Date(review.updated),
          metadata: {
            appstore_id: review.id,
            rating: review.score,
            version: review.version,
            platform: 'ios',
            appName: appName,
          },
        });

        collected++;
      }
    } catch (error) {
      console.error(
        `Error collecting App Store reviews for ${appName}:`,
        error,
      );
    }

    return { count: collected };
  }

  /**
   * Collect Google Play reviews for EB App and competitors
   */
  async collectGooglePlayReviews(
    appId: string,
    appName: string,
  ): Promise<{ count: number }> {
    let collected = 0;

    try {
      const reviews = await gplay.reviews({
        appId: appId,
        sort: gplay.sort.NEWEST,
        num: 50,
      });

      for (const review of reviews.data) {
        // Check if already exists
        const exists = await this.repository.contentExists('blog', review.id);
        if (exists) continue;

        // Find or create source for this app
        let source = (await this.repository.getSources()).find(
          (s) => s.sourceIdentifier === appId,
        );

        if (!source) {
          source = await this.repository.addSource({
            sourceType: 'other',
            sourceIdentifier: appId,
            sourceName: `Google Play - ${appName}`,
            category: 'app_reviews',
            isActive: true,
            metadata: { platform: 'android', appName },
          });
        }

        await this.repository.createRawContent({
          sourceId: source.id,
          contentType: 'app_review',
          title: `${review.score} star review`,
          rawContent: review.text,
          author: review.userName,
          publishedDate: new Date(review.date),
          metadata: {
            gplay_id: review.id,
            rating: review.score,
            version: review.version || 'unknown',
            platform: 'android',
            appName: appName,
          },
        });

        collected++;
      }
    } catch (error) {
      console.error(
        `Error collecting Google Play reviews for ${appName}:`,
        error,
      );
    }

    return { count: collected };
  }

  /**
   * Get relevant keywords for filtering
   */
  private async getRelevantKeywords(): Promise<string[]> {
    const keywords = await this.repository.getActiveKeywords();
    return keywords.map((k) => k.keyword.toLowerCase());
  }

  /**
   * Check if content is relevant based on keywords
   */
  private isContentRelevant(content: string, keywords: string[]): boolean {
    const contentLower = content.toLowerCase();
    return keywords.some((keyword) => contentLower.includes(keyword));
  }

  /**
   * Search for brand mentions across all platforms
   */
  async searchForBrandMentions(): Promise<CollectionResult> {
    const results: CollectionResult = {
      youtube: { collected: 0, errors: [] },
      reddit: { collected: 0, errors: [] },
      blog: { collected: 0, errors: [] },
      appStore: { collected: 0, errors: [] },
      total: 0,
    };

    const brandKeywords = ['eb app', 'ebapp', 'e.b. app', 'eb budget'];

    // Search Reddit for brand mentions
    if (this.reddit) {
      try {
        const brandResults = await this.searchRedditForBrand(brandKeywords);
        results.reddit.collected = brandResults.count;
      } catch (error) {
        results.reddit.errors.push({
          sourceId: 'reddit_brand_search',
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    // Search YouTube for brand mentions
    if (this.youtube) {
      try {
        const brandResults = await this.searchYouTubeForBrand(brandKeywords);
        results.youtube.collected = brandResults.count;
      } catch (error) {
        results.youtube.errors.push({
          sourceId: 'youtube_brand_search',
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    results.total = results.reddit.collected + results.youtube.collected;
    return results;
  }

  /**
   * Search Reddit for brand mentions
   */
  private async searchRedditForBrand(
    brandKeywords: string[],
  ): Promise<{ count: number }> {
    if (!this.reddit) return { count: 0 };

    let collected = 0;
    const targetSubreddits = [
      'personalfinance',
      'budgeting',
      'povertyfinance',
      'ynab',
      'financialindependence',
      'frugal',
      'apps',
    ];

    for (const subName of targetSubreddits) {
      try {
        const subreddit = this.reddit.getSubreddit(subName);

        // Search for brand mentions
        for (const keyword of brandKeywords) {
          // Type assertion for Snoowrap search
          const searchResults = await (subreddit.search({
            query: keyword,
            time: 'week' as const,
            sort: 'relevance' as const,
          }) as unknown as Promise<Snoowrap.Listing<Snoowrap.Submission>>);

          for (const post of searchResults) {
            const exists = await this.repository.contentExists(
              'reddit',
              post.id,
            );
            if (!exists) {
              // Process as brand mention
              // Implementation continues...
              collected++;
            }
          }
        }
      } catch (error) {
        console.error(`Error searching ${subName} for brand:`, error);
      }
    }

    return { count: collected };
  }

  /**
   * Search YouTube for brand mentions
   */
  private async searchYouTubeForBrand(
    brandKeywords: string[],
  ): Promise<{ count: number }> {
    if (!this.youtube) return { count: 0 };

    let collected = 0;

    for (const keyword of brandKeywords) {
      try {
        const response = await this.youtube.search.list({
          part: ['snippet'],
          q: keyword,
          type: ['video'],
          maxResults: 10,
          order: 'relevance',
        });

        for (const item of response.data.items || []) {
          const videoId = item.id?.videoId;
          if (!videoId) continue;

          const exists = await this.repository.contentExists(
            'youtube',
            videoId,
          );
          if (!exists) {
            // Process as brand mention
            // Implementation continues...
            collected++;
          }
        }
      } catch (error) {
        console.error(`Error searching YouTube for brand "${keyword}":`, error);
      }
    }

    return { count: collected };
  }
}
