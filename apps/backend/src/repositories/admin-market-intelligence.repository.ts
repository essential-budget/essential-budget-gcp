/**
 * Market Intelligence Repository
 *
 * Manages market research data, competitor analysis, and trend tracking
 */

import { BaseRepository } from './base.repository';
import type { RepositoryOptions } from './base.repository';
import crypto from 'crypto';

export interface IntelligenceSource {
  id: string;
  sourceType: 'youtube' | 'blog' | 'reddit' | 'twitter' | 'other';
  sourceIdentifier: string;
  sourceName: string;
  category?: string;
  isActive: boolean;
  lastScraped?: Date;
  createdAt: Date;
  updatedAt: Date;
  metadata?: Record<string, unknown>;
}

export interface MarketIntelligence {
  id: string;
  sourceId: string;
  contentType?: string;
  title?: string;
  rawContent?: string;
  url?: string;
  author?: string;
  publishedDate?: Date;
  collectedAt: Date;
  aiProcessed: boolean;
  aiSummary?: string;
  aiPainPoints?: string[];
  aiFeatureRequests?: string[];
  aiCompetitorMentions?: Record<string, string>;
  aiSentiment?: number;
  metadata?: Record<string, unknown>;
  isBrandMention?: boolean;
  isCompetitorMention?: boolean;
  requiresReview?: boolean;
  reviewedAt?: Date;
  reviewedBy?: string;
  collectionRunId?: string;
  processingError?: string;
}

export interface BrandMention {
  id: string;
  intelligenceId: string;
  mentionType: 'direct' | 'comparison' | 'question' | 'recommendation';
  sentiment?: number;
  urgency: 'low' | 'medium' | 'high' | 'urgent';
  requiresResponse: boolean;
  responseDrafted?: string;
  responsePosted: boolean;
  responsePostedAt?: Date;
  responsePostedBy?: string;
  responseUrl?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CollectionRun {
  id: string;
  runType: 'scheduled' | 'manual' | 'test';
  status: 'running' | 'completed' | 'failed' | 'partial';
  startedAt: Date;
  completedAt?: Date;
  itemsCollected: number;
  itemsProcessed: number;
  itemsFailed: number;
  errorLog?: Array<{ error: string; timestamp: Date; details?: unknown }>;
  metadata?: Record<string, unknown>;
  triggeredBy?: string;
}

export interface IntelligenceKeyword {
  id: string;
  keyword: string;
  keywordType: string;
  category?: string;
  isActive: boolean;
  isExactMatch: boolean;
  caseSensitive: boolean;
  platforms?: string[];
  priority?: number;
  createdAt: Date;
  updatedAt: Date;
  createdBy?: string;
  notes?: string;
}

export interface CreateContentParams {
  sourceId: string;
  contentType?: string;
  title?: string;
  rawContent?: string;
  url?: string;
  author?: string;
  publishedDate?: Date;
  metadata?: Record<string, unknown>;
}

export interface ContentAnalysis {
  summary?: string;
  painPoints?: string[];
  featureRequests?: string[];
  competitorMentions?: Record<string, string>;
  sentiment?: number;
}

export interface IntelligenceSummary {
  id: string;
  weekStart: Date;
  weekEnd: Date;
  totalContentAnalyzed: number;
  topPainPoints?: Array<{
    point: string;
    frequency: number;
    sources: string[];
  }>;
  topFeatureRequests?: Array<{
    request: string;
    frequency: number;
    mentionedBy: string[];
  }>;
  competitorAnalysis?: Record<string, {
    mentions: number;
    sentiment: number;
    contexts: string[];
  }>;
  emergingTrends?: string[];
  aiRecommendations?: string;
  generatedAt: Date;
}

export interface IntelligenceAnalysis {
  painPoints: {
    point: string;
    frequency: number;
    sources: string[];
  }[];
  featureRequests: {
    request: string;
    frequency: number;
    mentionedBy: string[];
  }[];
  competitors: {
    name: string;
    mentions: number;
    avgSentiment: number;
  }[];
  emergingTrends: {
    topic: string;
    recentCount: number;
    growthRate: number;
  }[];
}

export class MarketIntelligenceRepository extends BaseRepository<MarketIntelligence> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Get all intelligence sources
   */
  async getSources(): Promise<IntelligenceSource[]> {
    const sources = await this.sqlClient<IntelligenceSource[]>`
      SELECT * FROM intelligence_sources
      ORDER BY source_type, source_name
    `;
    return sources;
  }

  /**
   * Add a new intelligence source
   */
  async addSource(source: Omit<IntelligenceSource, 'id' | 'createdAt' | 'updatedAt'>): Promise<IntelligenceSource> {
    const result = await this.sqlClient<IntelligenceSource[]>`
      INSERT INTO intelligence_sources (
        id,
        source_type,
        source_identifier,
        source_name,
        category,
        is_active,
        metadata
      ) VALUES (
        gen_random_uuid(),
        ${source.sourceType},
        ${source.sourceIdentifier},
        ${source.sourceName},
        ${source.category || 'budgeting'},
        ${source.isActive},
        ${JSON.stringify(source.metadata || {})}::jsonb
      )
      RETURNING *
    `;

    return result[0];
  }

  /**
   * Get intelligence analysis for a time range
   */
  async getAnalysis(timeRange: '24h' | '7d' | '30d' | '90d' = '7d'): Promise<IntelligenceAnalysis> {
    const interval = this.getTimeInterval(timeRange);

    // Get top pain points
    const painPoints = await this.sqlClient<{
      pain_point: string;
      frequency: string;
      sources: string[];
    }[]>`
      SELECT
        unnest(ai_pain_points) AS pain_point,
        COUNT(*)::TEXT AS frequency,
        array_agg(DISTINCT source_id) AS sources
      FROM market_intelligence
      WHERE collected_at >= CURRENT_DATE - INTERVAL ${interval}
        AND ai_processed = true
      GROUP BY pain_point
      ORDER BY frequency DESC
      LIMIT 10
    `;

    // Get top feature requests
    const featureRequests = await this.sqlClient<{
      feature_request: string;
      frequency: string;
      mentioned_by: string[];
    }[]>`
      SELECT
        unnest(ai_feature_requests) AS feature_request,
        COUNT(*)::TEXT AS frequency,
        array_agg(DISTINCT author) AS mentioned_by
      FROM market_intelligence
      WHERE collected_at >= CURRENT_DATE - INTERVAL ${interval}
        AND ai_processed = true
      GROUP BY feature_request
      ORDER BY frequency DESC
      LIMIT 10
    `;

    // Get competitor mentions
    const competitors = await this.sqlClient<{
      competitor_name: string;
      mention_count: string;
      avg_sentiment: string;
    }[]>`
      SELECT
        key AS competitor_name,
        COUNT(*)::TEXT AS mention_count,
        AVG(ai_sentiment)::TEXT AS avg_sentiment
      FROM market_intelligence mi,
           jsonb_each_text(mi.ai_competitor_mentions) AS comp(key, value)
      WHERE mi.collected_at >= CURRENT_DATE - INTERVAL ${interval}
        AND mi.ai_processed = true
      GROUP BY key
      ORDER BY mention_count DESC
      LIMIT 10
    `;

    // Get emerging trends
    const trends = await this.sqlClient<{
      topic: string;
      recent_count: string;
      growth_rate: string;
    }[]>`
      WITH recent_topics AS (
        SELECT unnest(ai_pain_points || ai_feature_requests) AS topic
        FROM market_intelligence
        WHERE collected_at >= CURRENT_DATE - INTERVAL ${interval}
          AND ai_processed = true
      ),
      older_topics AS (
        SELECT unnest(ai_pain_points || ai_feature_requests) AS topic
        FROM market_intelligence
        WHERE collected_at >= CURRENT_DATE - INTERVAL ${interval} * 2
          AND collected_at < CURRENT_DATE - INTERVAL ${interval}
          AND ai_processed = true
      )
      SELECT
        r.topic,
        COUNT(DISTINCT r.topic)::TEXT AS recent_count,
        (COUNT(DISTINCT r.topic)::FLOAT / NULLIF(COUNT(DISTINCT o.topic), 0) - 1) * 100 AS growth_rate
      FROM recent_topics r
      LEFT JOIN older_topics o ON r.topic = o.topic
      GROUP BY r.topic
      HAVING COUNT(DISTINCT r.topic) > 2
      ORDER BY growth_rate DESC NULLS LAST
      LIMIT 5
    `;

    return {
      painPoints: painPoints.map(p => ({
        point: p.pain_point,
        frequency: parseInt(p.frequency),
        sources: p.sources,
      })),
      featureRequests: featureRequests.map(f => ({
        request: f.feature_request,
        frequency: parseInt(f.frequency),
        mentionedBy: f.mentioned_by || [],
      })),
      competitors: competitors.map(c => ({
        name: c.competitor_name,
        mentions: parseInt(c.mention_count),
        avgSentiment: parseFloat(c.avg_sentiment || '0'),
      })),
      emergingTrends: trends.map(t => ({
        topic: t.topic,
        recentCount: parseInt(t.recent_count),
        growthRate: parseFloat(t.growth_rate || '0'),
      })),
    };
  }

  /**
   * Get weekly intelligence summary
   */
  async getWeeklySummary(weekStart?: string): Promise<IntelligenceSummary | null> {
    let summary;

    if (weekStart) {
      summary = await this.sqlClient<IntelligenceSummary[]>`
        SELECT *
        FROM intelligence_summaries
        WHERE week_start = ${weekStart}
        LIMIT 1
      `;
    } else {
      summary = await this.sqlClient<IntelligenceSummary[]>`
        SELECT *
        FROM intelligence_summaries
        ORDER BY week_start DESC
        LIMIT 1
      `;
    }

    return summary.length > 0 ? summary[0] : null;
  }

  /**
   * Get raw content with pagination
   */
  async getRawContent(options: {
    page?: number;
    limit?: number;
    sourceId?: string;
  } = {}): Promise<{ content: MarketIntelligence[]; total: number }> {
    const page = options.page || 1;
    const limit = options.limit || 20;
    const offset = (page - 1) * limit;

    let whereConditions = ['1=1'];
    if (options.sourceId) {
      whereConditions.push(`source_id = '${options.sourceId}'`);
    }

    const content = await this.sqlClient<MarketIntelligence[]>`
      SELECT
        mi.*,
        is.source_name
      FROM market_intelligence mi
      LEFT JOIN intelligence_sources is ON mi.source_id = is.id
      WHERE ${this.sqlClient.unsafe(whereConditions.join(' AND '))}
      ORDER BY mi.collected_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    const totalResult = await this.sqlClient<{ count: string }[]>`
      SELECT COUNT(*) AS count
      FROM market_intelligence
      WHERE ${this.sqlClient.unsafe(whereConditions.join(' AND '))}
    `;

    return {
      content,
      total: parseInt(totalResult[0].count),
    };
  }

  /**
   * Get competitor analysis
   */
  async getCompetitorAnalysis(days: number = 30): Promise<Array<{
    name: string;
    totalMentions: number;
    avgSentiment: number;
    positiveMentions: number;
    negativeMentions: number;
    contexts: string[];
    lastMentioned: Date;
  }>> {
    const competitors = await this.sqlClient<{
      competitor_name: string;
      total_mentions: string;
      avg_sentiment: string;
      positive_mentions: string;
      negative_mentions: string;
      contexts: string[];
      last_mentioned: Date;
    }[]>`
      WITH competitor_data AS (
        SELECT
          comp.key AS competitor_name,
          mi.ai_sentiment,
          comp.value AS mention_context,
          mi.collected_at
        FROM market_intelligence mi,
             jsonb_each_text(mi.ai_competitor_mentions) AS comp(key, value)
        WHERE mi.collected_at >= CURRENT_DATE - INTERVAL '${days} days'
          AND mi.ai_processed = true
      )
      SELECT
        competitor_name,
        COUNT(*)::TEXT AS total_mentions,
        AVG(ai_sentiment)::TEXT AS avg_sentiment,
        COUNT(CASE WHEN ai_sentiment >= 4 THEN 1 END)::TEXT AS positive_mentions,
        COUNT(CASE WHEN ai_sentiment <= 2 THEN 1 END)::TEXT AS negative_mentions,
        array_agg(DISTINCT mention_context) FILTER (WHERE mention_context IS NOT NULL) AS contexts,
        MAX(collected_at) AS last_mentioned
      FROM competitor_data
      GROUP BY competitor_name
      ORDER BY total_mentions DESC
    `;

    return competitors.map(c => ({
      name: c.competitor_name,
      totalMentions: parseInt(c.total_mentions),
      avgSentiment: parseFloat(c.avg_sentiment || '0'),
      positiveMentions: parseInt(c.positive_mentions),
      negativeMentions: parseInt(c.negative_mentions),
      contexts: c.contexts || [],
      lastMentioned: c.last_mentioned,
    }));
  }

  private getTimeInterval(range: string): string {
    switch (range) {
      case '24h': return '1 day';
      case '7d': return '7 days';
      case '30d': return '30 days';
      case '90d': return '90 days';
      default: return '7 days';
    }
  }

  // ============================================================================
  // COLLECTION & PROCESSING METHODS
  // ============================================================================

  /**
   * Update source last scraped timestamp
   */
  async updateSourceLastScraped(sourceId: string): Promise<void> {
    await this.sqlClient`
      UPDATE intelligence_sources
      SET last_scraped = NOW(), updated_at = NOW()
      WHERE id = ${sourceId}
    `;
  }

  /**
   * Create raw content with deduplication
   */
  async createRawContent(params: CreateContentParams): Promise<MarketIntelligence> {
    const contentHash = this.generateContentHash(params.rawContent || '');

    // Check for duplicate
    const isDuplicate = await this.contentExists('hash', contentHash);
    if (isDuplicate) {
      throw new Error('Duplicate content detected');
    }

    const result = await this.sqlClient<MarketIntelligence[]>`
      INSERT INTO market_intelligence (
        id, source_id, content_type, title, raw_content, url, author,
        published_date, collected_at, metadata
      ) VALUES (
        gen_random_uuid(), ${params.sourceId}, ${params.contentType || null},
        ${params.title || null}, ${params.rawContent || null}, ${params.url || null},
        ${params.author || null}, ${params.publishedDate || new Date()},
        NOW(), ${JSON.stringify(params.metadata || {})}::jsonb
      )
      RETURNING *
    `;

    const intelligence = result[0];

    // Store content hash
    await this.sqlClient`
      INSERT INTO content_hashes (id, content_hash, intelligence_id, source_type, source_identifier)
      VALUES (gen_random_uuid(), ${contentHash}, ${intelligence.id}, ${params.contentType || null}, ${params.url || null})
    `;

    return intelligence;
  }

  /**
   * Check if content exists (deduplication)
   */
  async contentExists(type: 'youtube' | 'reddit' | 'blog' | 'hash', identifier: string): Promise<boolean> {
    if (type === 'hash') {
      const result = await this.sqlClient<{ exists: boolean }[]>`
        SELECT EXISTS(SELECT 1 FROM content_hashes WHERE content_hash = ${identifier})
      `;
      return result[0].exists;
    }

    const result = await this.sqlClient<{ exists: boolean }[]>`
      SELECT EXISTS(
        SELECT 1 FROM market_intelligence
        WHERE metadata->>${type + '_id'} = ${identifier}
      )
    `;
    return result[0].exists;
  }

  /**
   * Get unprocessed content for AI analysis
   */
  async getUnprocessedContent(limit: number = 50): Promise<MarketIntelligence[]> {
    const results = await this.sqlClient<MarketIntelligence[]>`
      SELECT * FROM market_intelligence
      WHERE ai_processed = false
        AND processing_error IS NULL
      ORDER BY collected_at ASC
      LIMIT ${limit}
    `;
    return results;
  }

  /**
   * Update content with AI analysis
   */
  async updateContentWithAnalysis(
    contentId: string,
    analysis: ContentAnalysis & { aiProcessed: boolean }
  ): Promise<void> {
    await this.sqlClient`
      UPDATE market_intelligence
      SET
        ai_processed = ${analysis.aiProcessed},
        ai_summary = ${analysis.summary || null},
        ai_pain_points = ${analysis.painPoints || []},
        ai_feature_requests = ${analysis.featureRequests || []},
        ai_competitor_mentions = ${JSON.stringify(analysis.competitorMentions || {})}::jsonb,
        ai_sentiment = ${analysis.sentiment || null}
      WHERE id = ${contentId}
    `;
  }

  /**
   * Mark content as processed with error
   */
  async markContentAsProcessedWithError(contentId: string, error: string): Promise<void> {
    await this.sqlClient`
      UPDATE market_intelligence
      SET
        ai_processed = true,
        processing_error = ${error}
      WHERE id = ${contentId}
    `;
  }

  /**
   * Get active keywords for collection
   */
  async getActiveKeywords(platform?: string): Promise<IntelligenceKeyword[]> {
    const query = platform
      ? this.sqlClient<IntelligenceKeyword[]>`
          SELECT * FROM intelligence_keywords
          WHERE is_active = true
            AND (platforms IS NULL OR ${platform} = ANY(platforms))
          ORDER BY priority DESC, keyword
        `
      : this.sqlClient<IntelligenceKeyword[]>`
          SELECT * FROM intelligence_keywords
          WHERE is_active = true
          ORDER BY priority DESC, keyword
        `;

    return await query;
  }

  /**
   * Start a collection run
   */
  async startCollectionRun(
    runType: 'scheduled' | 'manual' | 'test',
    triggeredBy?: string
  ): Promise<CollectionRun> {
    const result = await this.sqlClient<CollectionRun[]>`
      INSERT INTO collection_runs (id, run_type, status, triggered_by)
      VALUES (gen_random_uuid(), ${runType}, 'running', ${triggeredBy || null})
      RETURNING *
    `;
    return result[0];
  }

  /**
   * Complete a collection run
   */
  async completeCollectionRun(
    runId: string,
    stats: { collected: number; processed: number; failed: number },
    errors?: Array<{ error: string; timestamp: Date; details?: unknown }>
  ): Promise<void> {
    await this.sqlClient`
      UPDATE collection_runs
      SET
        status = ${stats.failed > 0 ? 'partial' : 'completed'},
        completed_at = NOW(),
        items_collected = ${stats.collected},
        items_processed = ${stats.processed},
        items_failed = ${stats.failed},
        error_log = ${JSON.stringify(errors || [])}::jsonb
      WHERE id = ${runId}
    `;
  }

  /**
   * Generate weekly summary
   */
  async generateWeeklySummary(weekStart: Date): Promise<void> {
    await this.sqlClient`SELECT generate_weekly_intelligence_summary(${weekStart})`;
  }

  /**
   * Update summary recommendations
   */
  async updateSummaryRecommendations(summaryId: string, recommendations: string): Promise<void> {
    await this.sqlClient`
      UPDATE intelligence_summaries
      SET ai_recommendations = ${recommendations}
      WHERE id = ${summaryId}
    `;
  }

  /**
   * Update collection run with error
   */
  async updateCollectionRunError(runId: string, error: string): Promise<void> {
    await this.sqlClient`
      UPDATE collection_runs
      SET
        status = 'failed',
        completed_at = NOW(),
        error_log = ${JSON.stringify([{ error, timestamp: new Date() }])}::jsonb
      WHERE id = ${runId}
    `;
  }

  /**
   * Get collection runs
   */
  async getCollectionRuns(limit: number, offset: number): Promise<CollectionRun[]> {
    return await this.sqlClient<CollectionRun[]>`
      SELECT *
      FROM collection_runs
      ORDER BY started_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;
  }

  /**
   * Get collection run count
   */
  async getCollectionRunCount(): Promise<number> {
    const result = await this.sqlClient<[{ count: string }]>`
      SELECT COUNT(*) as count
      FROM collection_runs
    `;
    return parseInt(result[0].count, 10);
  }

  /**
   * Get collection run by ID
   */
  async getCollectionRunById(runId: string): Promise<CollectionRun | null> {
    const result = await this.sqlClient<CollectionRun[]>`
      SELECT *
      FROM collection_runs
      WHERE id = ${runId}
    `;
    return result[0] || null;
  }

  /**
   * Get collection statistics
   */
  async getCollectionStatistics(): Promise<{
    totalRuns: number;
    successfulRuns: number;
    failedRuns: number;
    totalItemsCollected: number;
    averageDuration: number;
    lastRunDate: Date | null;
  }> {
    const result = await this.sqlClient<[{
      total_runs: string;
      successful_runs: string;
      failed_runs: string;
      total_items: string;
      avg_duration: string;
      last_run_date: Date | null;
    }]>`
      SELECT
        COUNT(*) as total_runs,
        COUNT(CASE WHEN status = 'completed' THEN 1 END) as successful_runs,
        COUNT(CASE WHEN status = 'failed' THEN 1 END) as failed_runs,
        COALESCE(SUM(items_collected), 0) as total_items,
        COALESCE(AVG(EXTRACT(EPOCH FROM (completed_at - started_at))), 0) as avg_duration,
        MAX(started_at) as last_run_date
      FROM collection_runs
    `;

    const stats = result[0];
    return {
      totalRuns: parseInt(stats.total_runs, 10),
      successfulRuns: parseInt(stats.successful_runs, 10),
      failedRuns: parseInt(stats.failed_runs, 10),
      totalItemsCollected: parseInt(stats.total_items, 10),
      averageDuration: parseFloat(stats.avg_duration),
      lastRunDate: stats.last_run_date,
    };
  }

  /**
   * Get urgent brand mentions
   */
  async getUrgentBrandMentions(): Promise<BrandMention[]> {
    const results = await this.sqlClient<BrandMention[]>`
      SELECT bm.*, mi.title, mi.url, mi.author, mi.raw_content
      FROM brand_mentions bm
      JOIN market_intelligence mi ON bm.intelligence_id = mi.id
      WHERE bm.requires_response = true
        AND bm.response_posted = false
      ORDER BY
        CASE bm.urgency
          WHEN 'urgent' THEN 1
          WHEN 'high' THEN 2
          WHEN 'medium' THEN 3
          WHEN 'low' THEN 4
        END,
        bm.created_at DESC
    `;
    return results;
  }

  /**
   * Create brand mention
   */
  async createBrandMention(mention: Partial<BrandMention>): Promise<BrandMention> {
    const result = await this.sqlClient<BrandMention[]>`
      INSERT INTO brand_mentions (
        id, intelligence_id, mention_type, sentiment, urgency,
        requires_response, response_drafted
      ) VALUES (
        gen_random_uuid(), ${mention.intelligenceId || null}, ${mention.mentionType || null},
        ${mention.sentiment || null}, ${mention.urgency || 'medium'},
        ${mention.requiresResponse || false}, ${mention.responseDrafted || null}
      )
      RETURNING *
    `;
    return result[0];
  }

  /**
   * Generate content hash for deduplication
   */
  private generateContentHash(content: string): string {
    return crypto.createHash('sha256').update(content).digest('hex');
  }
}