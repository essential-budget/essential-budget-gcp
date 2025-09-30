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

    // NO_SQL_PARAMETERS: PostgreSQL INTERVAL requires a string literal, not a parameterized value.
    // INTERVAL '30 days' is valid SQL, but INTERVAL $1 with params ['30 days'] is a syntax error.
    // Safe because: interval comes from getTimeInterval() which only returns hardcoded values:
    // '1 day', '7 days', '30 days', or '90 days'. No user input reaches this variable.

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
      WHERE collected_at >= CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}'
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
      WHERE collected_at >= CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}'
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
      WHERE mi.collected_at >= CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}'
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
        WHERE collected_at >= CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}'
          AND ai_processed = true
      ),
      older_topics AS (
        SELECT unnest(ai_pain_points || ai_feature_requests) AS topic
        FROM market_intelligence
        WHERE collected_at >= CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}' * 2
          AND collected_at < CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}'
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

    // Use proper parameterization for sourceId filter
    if (options.sourceId) {
      const content = await this.sqlClient<MarketIntelligence[]>`
        SELECT
          mi.*,
          is.source_name
        FROM market_intelligence mi
        LEFT JOIN intelligence_sources is ON mi.source_id = is.id
        WHERE mi.source_id = ${options.sourceId}
        ORDER BY mi.collected_at DESC
        LIMIT ${limit}
        OFFSET ${offset}
      `;

      const totalResult = await this.sqlClient<{ count: string }[]>`
        SELECT COUNT(*) AS count
        FROM market_intelligence
        WHERE source_id = ${options.sourceId}
      `;

      return {
        content,
        total: parseInt(totalResult[0].count),
      };
    }

    // No filter - get all content
    const content = await this.sqlClient<MarketIntelligence[]>`
      SELECT
        mi.*,
        is.source_name
      FROM market_intelligence mi
      LEFT JOIN intelligence_sources is ON mi.source_id = is.id
      ORDER BY mi.collected_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    const totalResult = await this.sqlClient<{ count: string }[]>`
      SELECT COUNT(*) AS count
      FROM market_intelligence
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
   * Update collection run with results
   */
  async updateCollectionRun(runId: string, updates: {
    status?: 'running' | 'completed' | 'failed' | 'partial';
    itemsCollected?: number;
    itemsProcessed?: number;
    itemsFailed?: number;
    errorLog?: Array<{ error: string; timestamp: Date; details?: unknown }>;
  }): Promise<void> {
    const updateFields: Record<string, unknown> = {};

    if (updates.status) updateFields.status = updates.status;
    if (updates.itemsCollected !== undefined) updateFields.items_collected = updates.itemsCollected;
    if (updates.itemsProcessed !== undefined) updateFields.items_processed = updates.itemsProcessed;
    if (updates.itemsFailed !== undefined) updateFields.items_failed = updates.itemsFailed;
    if (updates.status === 'completed' || updates.status === 'failed') {
      updateFields.completed_at = new Date();
    }
    if (updates.errorLog) {
      updateFields.error_log = JSON.stringify(updates.errorLog);
    }

    await this.sqlClient`
      UPDATE collection_runs
      SET ${this.sqlClient(updateFields)}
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

  // ============================================================================
  // DRILLDOWN QUERY METHODS
  // ============================================================================

  /**
   * Get sources by IDs with full details for drilldown
   */
  async getSourcesByIds(sourceIds: string[]): Promise<MarketIntelligence[]> {
    if (sourceIds.length === 0) return [];

    const sources = await this.sqlClient<MarketIntelligence[]>`
      SELECT
        mi.*,
        is.source_name,
        is.source_type as platform,
        is.source_identifier
      FROM market_intelligence mi
      LEFT JOIN intelligence_sources is ON mi.source_id = is.id
      WHERE mi.id = ANY(${sourceIds})
      ORDER BY mi.published_date DESC
    `;

    return sources;
  }

  /**
   * Get single content item by ID
   */
  async getContentById(id: string): Promise<MarketIntelligence | null> {
    const result = await this.sqlClient<MarketIntelligence[]>`
      SELECT
        mi.*,
        is.source_name,
        is.source_type as platform
      FROM market_intelligence mi
      LEFT JOIN intelligence_sources is ON mi.source_id = is.id
      WHERE mi.id = ${id}
    `;

    return result[0] || null;
  }

  /**
   * Get related content (same author, same source, similar time)
   */
  async getRelatedContent(contentId: string, limit: number = 5): Promise<MarketIntelligence[]> {
    const content = await this.getContentById(contentId);
    if (!content) return [];

    const related = await this.sqlClient<MarketIntelligence[]>`
      SELECT DISTINCT mi.*
      FROM market_intelligence mi
      WHERE mi.id != ${contentId}
        AND (
          (mi.author = ${content.author || null} AND mi.author IS NOT NULL)
          OR mi.source_id = ${content.sourceId}
          OR ABS(EXTRACT(EPOCH FROM (mi.published_date - ${content.publishedDate || new Date()}))) < 86400
        )
      ORDER BY
        CASE WHEN mi.author = ${content.author || null} THEN 0 ELSE 1 END,
        ABS(EXTRACT(EPOCH FROM (mi.published_date - ${content.publishedDate || new Date()})))
      LIMIT ${limit}
    `;

    return related;
  }

  /**
   * Get sources by pain point
   */
  async getSourcesByPainPoint(
    painPoint: string,
    timeRange: string,
    page: number,
    limit: number
  ): Promise<MarketIntelligence[]> {
    const interval = this.getTimeInterval(timeRange);
    const offset = (page - 1) * limit;

    const sources = await this.sqlClient<MarketIntelligence[]>`
      SELECT mi.*
      FROM market_intelligence mi
      WHERE ${painPoint} = ANY(mi.ai_pain_points)
        AND mi.collected_at >= CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}'
        AND mi.ai_processed = true
      ORDER BY mi.published_date DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    return sources;
  }

  /**
   * Count sources by pain point
   */
  async countSourcesByPainPoint(painPoint: string, timeRange: string): Promise<number> {
    const interval = this.getTimeInterval(timeRange);

    const result = await this.sqlClient<{ count: string }[]>`
      SELECT COUNT(*) as count
      FROM market_intelligence mi
      WHERE ${painPoint} = ANY(mi.ai_pain_points)
        AND mi.collected_at >= CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}'
        AND mi.ai_processed = true
    `;

    return parseInt(result[0].count);
  }

  /**
   * Get sources by feature request
   */
  async getSourcesByFeatureRequest(
    feature: string,
    timeRange: string,
    page: number,
    limit: number
  ): Promise<MarketIntelligence[]> {
    const interval = this.getTimeInterval(timeRange);
    const offset = (page - 1) * limit;

    const sources = await this.sqlClient<MarketIntelligence[]>`
      SELECT mi.*
      FROM market_intelligence mi
      WHERE ${feature} = ANY(mi.ai_feature_requests)
        AND mi.collected_at >= CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}'
        AND mi.ai_processed = true
      ORDER BY mi.published_date DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    return sources;
  }

  /**
   * Count sources by feature request
   */
  async countSourcesByFeatureRequest(feature: string, timeRange: string): Promise<number> {
    const interval = this.getTimeInterval(timeRange);

    const result = await this.sqlClient<{ count: string }[]>`
      SELECT COUNT(*) as count
      FROM market_intelligence mi
      WHERE ${feature} = ANY(mi.ai_feature_requests)
        AND mi.collected_at >= CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}'
        AND mi.ai_processed = true
    `;

    return parseInt(result[0].count);
  }

  /**
   * Get sources by competitor
   */
  async getSourcesByCompetitor(
    competitor: string,
    timeRange: string,
    sentimentFilter: number | undefined,
    page: number,
    limit: number
  ): Promise<MarketIntelligence[]> {
    const interval = this.getTimeInterval(timeRange);
    const offset = (page - 1) * limit;

    let query;
    if (sentimentFilter !== undefined) {
      query = this.sqlClient<MarketIntelligence[]>`
        SELECT mi.*
        FROM market_intelligence mi
        WHERE mi.ai_competitor_mentions ? ${competitor}
          AND mi.collected_at >= CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}'
          AND mi.ai_processed = true
          AND mi.ai_sentiment = ${sentimentFilter}
        ORDER BY mi.published_date DESC
        LIMIT ${limit}
        OFFSET ${offset}
      `;
    } else {
      query = this.sqlClient<MarketIntelligence[]>`
        SELECT mi.*
        FROM market_intelligence mi
        WHERE mi.ai_competitor_mentions ? ${competitor}
          AND mi.collected_at >= CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}'
          AND mi.ai_processed = true
        ORDER BY mi.published_date DESC
        LIMIT ${limit}
        OFFSET ${offset}
      `;
    }

    return await query;
  }

  /**
   * Count sources by competitor
   */
  async countSourcesByCompetitor(
    competitor: string,
    timeRange: string,
    sentimentFilter?: number
  ): Promise<number> {
    const interval = this.getTimeInterval(timeRange);

    let query;
    if (sentimentFilter !== undefined) {
      query = this.sqlClient<{ count: string }[]>`
        SELECT COUNT(*) as count
        FROM market_intelligence mi
        WHERE mi.ai_competitor_mentions ? ${competitor}
          AND mi.collected_at >= CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}'
          AND mi.ai_processed = true
          AND mi.ai_sentiment = ${sentimentFilter}
      `;
    } else {
      query = this.sqlClient<{ count: string }[]>`
        SELECT COUNT(*) as count
        FROM market_intelligence mi
        WHERE mi.ai_competitor_mentions ? ${competitor}
          AND mi.collected_at >= CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}'
          AND mi.ai_processed = true
      `;
    }

    const result = await query;
    return parseInt(result[0].count);
  }

  /**
   * Get competitor sentiment statistics
   */
  async getCompetitorSentimentStats(competitor: string, timeRange: string): Promise<{
    avgSentiment: number;
    sentimentDistribution: Record<number, number>;
    totalMentions: number;
  }> {
    const interval = this.getTimeInterval(timeRange);

    const result = await this.sqlClient<{
      avg_sentiment: string;
      sentiment_1: string;
      sentiment_2: string;
      sentiment_3: string;
      sentiment_4: string;
      sentiment_5: string;
      total: string;
    }[]>`
      SELECT
        AVG(ai_sentiment)::TEXT as avg_sentiment,
        COUNT(CASE WHEN ai_sentiment = 1 THEN 1 END)::TEXT as sentiment_1,
        COUNT(CASE WHEN ai_sentiment = 2 THEN 1 END)::TEXT as sentiment_2,
        COUNT(CASE WHEN ai_sentiment = 3 THEN 1 END)::TEXT as sentiment_3,
        COUNT(CASE WHEN ai_sentiment = 4 THEN 1 END)::TEXT as sentiment_4,
        COUNT(CASE WHEN ai_sentiment = 5 THEN 1 END)::TEXT as sentiment_5,
        COUNT(*)::TEXT as total
      FROM market_intelligence mi
      WHERE mi.ai_competitor_mentions ? ${competitor}
        AND mi.collected_at >= CURRENT_DATE - INTERVAL '${this.sqlClient.unsafe(interval)}'
        AND mi.ai_processed = true
    `;

    const stats = result[0];
    return {
      avgSentiment: parseFloat(stats.avg_sentiment || '0'),
      sentimentDistribution: {
        1: parseInt(stats.sentiment_1),
        2: parseInt(stats.sentiment_2),
        3: parseInt(stats.sentiment_3),
        4: parseInt(stats.sentiment_4),
        5: parseInt(stats.sentiment_5),
      },
      totalMentions: parseInt(stats.total)
    };
  }

  /**
   * Get brand mentions with pagination and filtering
   */
  async getBrandMentions(
    urgency?: 'low' | 'medium' | 'high' | 'urgent',
    page: number = 1,
    limit: number = 20
  ): Promise<MarketIntelligence[]> {
    const offset = (page - 1) * limit;

    let query;
    if (urgency) {
      query = this.sqlClient<MarketIntelligence[]>`
        SELECT mi.*, bm.*
        FROM market_intelligence mi
        JOIN brand_mentions bm ON bm.intelligence_id = mi.id
        WHERE bm.urgency = ${urgency}
          AND bm.requires_response = true
          AND bm.response_posted = false
        ORDER BY bm.created_at DESC
        LIMIT ${limit}
        OFFSET ${offset}
      `;
    } else {
      query = this.sqlClient<MarketIntelligence[]>`
        SELECT mi.*, bm.*
        FROM market_intelligence mi
        JOIN brand_mentions bm ON bm.intelligence_id = mi.id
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
        LIMIT ${limit}
        OFFSET ${offset}
      `;
    }

    return await query;
  }

  /**
   * Count brand mentions
   */
  async countBrandMentions(urgency?: 'low' | 'medium' | 'high' | 'urgent'): Promise<number> {
    let query;
    if (urgency) {
      query = this.sqlClient<{ count: string }[]>`
        SELECT COUNT(*) as count
        FROM brand_mentions bm
        WHERE bm.urgency = ${urgency}
          AND bm.requires_response = true
          AND bm.response_posted = false
      `;
    } else {
      query = this.sqlClient<{ count: string }[]>`
        SELECT COUNT(*) as count
        FROM brand_mentions bm
        WHERE bm.requires_response = true
          AND bm.response_posted = false
      `;
    }

    const result = await query;
    return parseInt(result[0].count);
  }

  /**
   * Update brand mention response
   */
  async updateBrandMentionResponse(
    mentionId: string,
    responseDraft: string | undefined,
    markAsPosted: boolean,
    responseUrl: string | undefined,
    userId: string
  ): Promise<BrandMention | null> {
    const updateFields: Record<string, unknown> = {
      updated_at: new Date()
    };

    if (responseDraft !== undefined) {
      updateFields.response_drafted = responseDraft;
    }

    if (markAsPosted) {
      updateFields.response_posted = true;
      updateFields.response_posted_at = new Date();
      updateFields.response_posted_by = userId;
    }

    if (responseUrl) {
      updateFields.response_url = responseUrl;
    }

    const result = await this.sqlClient<BrandMention[]>`
      UPDATE brand_mentions
      SET ${this.sqlClient(updateFields)}
      WHERE id = ${mentionId}
      RETURNING *
    `;

    return result[0] || null;
  }

  // ============================================================================
  // KEYWORD MANAGEMENT METHODS
  // ============================================================================

  /**
   * Get keywords with filtering
   */
  async getKeywords(options: {
    keywordType?: string;
    isActive?: boolean;
    platform?: string;
    category?: string;
    page: number;
    limit: number;
  }): Promise<IntelligenceKeyword[]> {
    const offset = (options.page - 1) * options.limit;

    // Build query dynamically based on filters
    let query = `SELECT * FROM intelligence_keywords WHERE 1=1`;

    if (options.keywordType) {
      query += ` AND keyword_type = '${options.keywordType}'`;
    }
    if (options.isActive !== undefined) {
      query += ` AND is_active = ${options.isActive}`;
    }
    if (options.category) {
      query += ` AND category = '${options.category}'`;
    }
    if (options.platform) {
      query += ` AND '${options.platform}' = ANY(platforms)`;
    }

    query += ` ORDER BY priority DESC, keyword LIMIT ${options.limit} OFFSET ${offset}`;

    const keywords = await this.sqlClient.unsafe<IntelligenceKeyword[]>(query);

    return keywords;
  }

  /**
   * Count keywords with filtering
   */
  async countKeywords(options: {
    keywordType?: string;
    isActive?: boolean;
    platform?: string;
    category?: string;
  }): Promise<number> {
    // Build query dynamically based on filters
    let query = `SELECT COUNT(*) as count FROM intelligence_keywords WHERE 1=1`;

    if (options.keywordType) {
      query += ` AND keyword_type = '${options.keywordType}'`;
    }
    if (options.isActive !== undefined) {
      query += ` AND is_active = ${options.isActive}`;
    }
    if (options.category) {
      query += ` AND category = '${options.category}'`;
    }
    if (options.platform) {
      query += ` AND '${options.platform}' = ANY(platforms)`;
    }

    const result = await this.sqlClient.unsafe<{ count: string }[]>(query);

    return parseInt(result[0].count);
  }

  /**
   * Get keyword by ID
   */
  async getKeywordById(id: string): Promise<IntelligenceKeyword | null> {
    const result = await this.sqlClient<IntelligenceKeyword[]>`
      SELECT * FROM intelligence_keywords WHERE id = ${id}
    `;
    return result[0] || null;
  }

  /**
   * Get keywords by IDs
   */
  async getKeywordsByIds(ids: string[]): Promise<IntelligenceKeyword[]> {
    if (ids.length === 0) return [];

    return await this.sqlClient<IntelligenceKeyword[]>`
      SELECT * FROM intelligence_keywords
      WHERE id = ANY(${ids})
      ORDER BY priority DESC, keyword
    `;
  }

  /**
   * Find keyword by text
   */
  async findKeywordByText(keyword: string): Promise<IntelligenceKeyword | null> {
    const result = await this.sqlClient<IntelligenceKeyword[]>`
      SELECT * FROM intelligence_keywords
      WHERE LOWER(keyword) = ${keyword.toLowerCase()}
    `;
    return result[0] || null;
  }

  /**
   * Create new keyword
   */
  async createKeyword(keyword: Partial<IntelligenceKeyword>): Promise<IntelligenceKeyword> {
    const result = await this.sqlClient<IntelligenceKeyword[]>`
      INSERT INTO intelligence_keywords (
        id, keyword, keyword_type, category, is_active, is_exact_match,
        case_sensitive, platforms, priority, created_by, notes
      ) VALUES (
        gen_random_uuid(),
        ${keyword.keyword || ''},
        ${keyword.keywordType || ''},
        ${keyword.category || null},
        ${keyword.isActive !== false},
        ${keyword.isExactMatch || false},
        ${keyword.caseSensitive || false},
        ${keyword.platforms || []},
        ${keyword.priority || 5},
        ${keyword.createdBy || null},
        ${keyword.notes || null}
      )
      RETURNING *
    `;
    return result[0];
  }

  /**
   * Update keyword
   */
  async updateKeyword(id: string, updates: Partial<IntelligenceKeyword>): Promise<IntelligenceKeyword | null> {
    const updateFields: Record<string, unknown> = {
      updated_at: new Date()
    };

    if (updates.keyword !== undefined) updateFields.keyword = updates.keyword;
    if (updates.keywordType !== undefined) updateFields.keyword_type = updates.keywordType;
    if (updates.category !== undefined) updateFields.category = updates.category;
    if (updates.isActive !== undefined) updateFields.is_active = updates.isActive;
    if (updates.isExactMatch !== undefined) updateFields.is_exact_match = updates.isExactMatch;
    if (updates.caseSensitive !== undefined) updateFields.case_sensitive = updates.caseSensitive;
    if (updates.platforms !== undefined) updateFields.platforms = updates.platforms;
    if (updates.priority !== undefined) updateFields.priority = updates.priority;
    if (updates.notes !== undefined) updateFields.notes = updates.notes;

    const result = await this.sqlClient<IntelligenceKeyword[]>`
      UPDATE intelligence_keywords
      SET ${this.sqlClient(updateFields)}
      WHERE id = ${id}
      RETURNING *
    `;

    return result[0] || null;
  }

  /**
   * Delete keyword
   */
  async deleteKeyword(id: string): Promise<boolean> {
    const result = await this.sqlClient`
      DELETE FROM intelligence_keywords WHERE id = ${id}
    `;
    return result.count > 0;
  }

  /**
   * Get keyword performance statistics
   */
  async getKeywordPerformanceStats(keywordId: string): Promise<{
    totalMatches: number;
    uniqueContent: number;
    lastMatched: Date | null;
    avgSentiment: number;
  }> {
    const result = await this.sqlClient<{
      total_matches: string;
      unique_content: string;
      last_matched: Date | null;
      avg_sentiment: string;
    }[]>`
      SELECT
        COUNT(*) as total_matches,
        COUNT(DISTINCT km.content_id) as unique_content,
        MAX(km.collected_at) as last_matched,
        AVG(mi.ai_sentiment)::TEXT as avg_sentiment
      FROM keyword_matches km
      LEFT JOIN market_intelligence mi ON km.content_id = mi.id
      WHERE km.keyword_id = ${keywordId}
    `;

    const stats = result[0];
    return {
      totalMatches: parseInt(stats?.total_matches || '0'),
      uniqueContent: parseInt(stats?.unique_content || '0'),
      lastMatched: stats?.last_matched || null,
      avgSentiment: parseFloat(stats?.avg_sentiment || '0')
    };
  }

  /**
   * Get recent keyword matches
   */
  async getRecentKeywordMatches(keywordId: string, limit: number = 10): Promise<Array<{
    contentId: string;
    title: string;
    url: string;
    matchCount: number;
    matchContext: string;
    collectedAt: Date;
  }>> {
    const matches = await this.sqlClient<{
      content_id: string;
      title: string;
      url: string;
      match_count: number;
      match_context: string;
      collected_at: Date;
    }[]>`
      SELECT
        km.content_id,
        mi.title,
        mi.url,
        km.match_count,
        km.match_context,
        km.collected_at
      FROM keyword_matches km
      JOIN market_intelligence mi ON km.content_id = mi.id
      WHERE km.keyword_id = ${keywordId}
      ORDER BY km.collected_at DESC
      LIMIT ${limit}
    `;

    return matches.map(m => ({
      contentId: m.content_id,
      title: m.title,
      url: m.url,
      matchCount: m.match_count,
      matchContext: m.match_context,
      collectedAt: m.collected_at
    }));
  }

  // ============================================================================
  // KEYWORD GROUP METHODS
  // ============================================================================

  /**
   * Get all keyword groups
   */
  async getKeywordGroups(): Promise<Array<{
    id: string;
    name: string;
    description: string | null;
    groupType: string;
    matchAllRequired: boolean;
    minimumMatches: number;
  }>> {
    const groups = await this.sqlClient<{
      id: string;
      name: string;
      description: string | null;
      group_type: string;
      match_all_required: boolean;
      minimum_matches: number;
    }[]>`
      SELECT * FROM keyword_groups
      ORDER BY name
    `;

    return groups.map(g => ({
      id: g.id,
      name: g.name,
      description: g.description,
      groupType: g.group_type,
      matchAllRequired: g.match_all_required,
      minimumMatches: g.minimum_matches
    }));
  }

  /**
   * Create keyword group
   */
  async createKeywordGroup(group: {
    name: string;
    description?: string;
    groupType: string;
    matchAllRequired?: boolean;
    minimumMatches?: number;
  }): Promise<{ id: string }> {
    const result = await this.sqlClient<{ id: string }[]>`
      INSERT INTO keyword_groups (
        id, name, description, group_type, match_all_required, minimum_matches
      ) VALUES (
        gen_random_uuid(),
        ${group.name},
        ${group.description || null},
        ${group.groupType},
        ${group.matchAllRequired || false},
        ${group.minimumMatches || 1}
      )
      RETURNING id
    `;
    return result[0];
  }

  /**
   * Get keywords in a group
   */
  async getKeywordGroupMembers(groupId: string): Promise<IntelligenceKeyword[]> {
    return await this.sqlClient<IntelligenceKeyword[]>`
      SELECT k.*
      FROM intelligence_keywords k
      JOIN keyword_group_members kgm ON k.id = kgm.keyword_id
      WHERE kgm.group_id = ${groupId}
      ORDER BY k.priority DESC, k.keyword
    `;
  }

  /**
   * Add keywords to group
   */
  async addKeywordsToGroup(groupId: string, keywordIds: string[]): Promise<void> {
    if (keywordIds.length === 0) return;

    // Use proper parameterized batch insert to prevent SQL injection
    // postgres library supports array inserts with proper parameter binding
    const insertData = keywordIds.map(kid => ({
      group_id: groupId,
      keyword_id: kid
    }));

    await this.sqlClient`
      INSERT INTO keyword_group_members ${this.sqlClient(insertData, 'group_id', 'keyword_id')}
      ON CONFLICT DO NOTHING
    `;
  }

  // ============================================================================
  // EXPORT & FILTERING METHODS
  // ============================================================================

  /**
   * Get filtered content for export
   */
  async getFilteredContent(filters: {
    dateFrom?: string;
    dateTo?: string;
    sources?: string[];
    sentimentRange?: { min: number; max: number };
    painPoints?: string[];
    featureRequests?: string[];
    competitors?: string[];
    limit?: number;
  }): Promise<MarketIntelligence[]> {
    let conditions: string[] = ['ai_processed = true'];

    if (filters.dateFrom) {
      conditions.push(`published_date >= '${filters.dateFrom}'`);
    }
    if (filters.dateTo) {
      conditions.push(`published_date <= '${filters.dateTo}'`);
    }
    if (filters.sources && filters.sources.length > 0) {
      const sourceList = filters.sources.map(s => `'${s}'`).join(',');
      conditions.push(`source_id = ANY(ARRAY[${sourceList}])`);
    }
    if (filters.sentimentRange) {
      conditions.push(`ai_sentiment >= ${filters.sentimentRange.min}`);
      conditions.push(`ai_sentiment <= ${filters.sentimentRange.max}`);
    }
    if (filters.painPoints && filters.painPoints.length > 0) {
      const painPointConditions = filters.painPoints
        .map(pp => `'${pp}' = ANY(ai_pain_points)`)
        .join(' OR ');
      conditions.push(`(${painPointConditions})`);
    }
    if (filters.featureRequests && filters.featureRequests.length > 0) {
      const featureConditions = filters.featureRequests
        .map(fr => `'${fr}' = ANY(ai_feature_requests)`)
        .join(' OR ');
      conditions.push(`(${featureConditions})`);
    }
    if (filters.competitors && filters.competitors.length > 0) {
      const competitorConditions = filters.competitors
        .map(c => `ai_competitor_mentions ? '${c}'`)
        .join(' OR ');
      conditions.push(`(${competitorConditions})`);
    }

    const whereClause = conditions.join(' AND ');
    const limitClause = filters.limit ? `LIMIT ${filters.limit}` : 'LIMIT 10000';

    const query = `
      SELECT * FROM market_intelligence
      WHERE ${whereClause}
      ORDER BY published_date DESC
      ${limitClause}
    `;

    const content = await this.sqlClient.unsafe<MarketIntelligence[]>(query);

    return content;
  }

  /**
   * Delete old content past retention period
   */
  async deleteOldContent(cutoffDate: Date): Promise<number> {
    const result = await this.sqlClient`
      DELETE FROM market_intelligence
      WHERE collected_at < ${cutoffDate}
        AND is_brand_mention = false
        AND requires_review = false
    `;

    return result.count;
  }
}