/**
 * Market Intelligence Repository
 *
 * Manages market research data, competitor analysis, and trend tracking
 */

import { BaseRepository } from './base.repository';
import type { RepositoryOptions } from './base.repository';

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
}