/**
 * Feedback Repository
 *
 * Manages user feedback collection, analysis, and aggregation
 */

import { BaseRepository } from './base.repository';
import type { RepositoryOptions } from './base.repository';

export interface Feedback {
  id: string;
  userId?: string;
  rawText: string;
  aiTitle?: string;
  aiType?: 'bug' | 'feature' | 'general' | 'complaint' | 'praise';
  aiSentiment?: number;
  aiFeatures?: string[];
  createdAt: Date;
  processedAt?: Date;
  resolvedAt?: Date;
  resolvedBy?: string;
  resolutionNotes?: string;
}

export interface FeedbackAnalysis {
  types: {
    type: string;
    count: number;
    avgSentiment: number;
  }[];
  topConcerns: {
    feature: string;
    frequency: number;
  }[];
  topPraise: {
    feature: string;
    frequency: number;
  }[];
  featureRequests: {
    title: string;
    votes: number;
    latestRequest: Date;
  }[];
}

export interface FeedbackTrend {
  date: string;
  type: string;
  avgSentiment: number;
  count: number;
}

export class FeedbackRepository extends BaseRepository<Feedback> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Create new feedback entry
   */
  async create(feedback: Omit<Feedback, 'id' | 'createdAt'>): Promise<Feedback> {
    const result = await this.sqlClient<Feedback[]>`
      INSERT INTO feedback (
        user_id,
        raw_text,
        ai_title,
        ai_type,
        ai_sentiment,
        ai_features,
        processed_at
      ) VALUES (
        ${feedback.userId || null},
        ${feedback.rawText},
        ${feedback.aiTitle || null},
        ${feedback.aiType || null},
        ${feedback.aiSentiment || null},
        ${feedback.aiFeatures || []},
        ${feedback.processedAt || null}
      )
      RETURNING *
    `;

    const createdFeedback = result[0];

    // Note: Event publishing is commented out as it requires updating the event types
    // to support feedback events. This can be added later when SSE support is needed.
    // await this.publishEvent({
    //   eventType: 'feedback:created',
    //   entityType: 'feedback',
    //   entityId: createdFeedback.id,
    //   userId: feedback.userId || 'anonymous',
    //   data: createdFeedback,
    //   timestamp: new Date().toISOString(),
    // });

    return createdFeedback;
  }

  /**
   * Get feedback analysis for a time range
   */
  async getAnalysis(timeRange: '24h' | '7d' | '30d' | '90d' = '7d'): Promise<FeedbackAnalysis> {
    const interval = this.getTimeInterval(timeRange);

    // Get feedback aggregates by type
    const types = await this.sqlClient<{
      type: string;
      count: string;
      avg_sentiment: string;
    }[]>`
      SELECT
        ai_type AS type,
        COUNT(*)::TEXT AS count,
        AVG(ai_sentiment)::TEXT AS avg_sentiment
      FROM feedback
      WHERE created_at >= CURRENT_DATE - INTERVAL ${interval}
      GROUP BY ai_type
      ORDER BY count DESC
    `;

    // Get top pain points
    const painPoints = await this.sqlClient<{
      feature: string;
      frequency: string;
    }[]>`
      SELECT
        unnest(ai_features) AS feature,
        COUNT(*)::TEXT AS frequency
      FROM feedback
      WHERE created_at >= CURRENT_DATE - INTERVAL ${interval}
        AND ai_type IN ('bug', 'complaint')
      GROUP BY feature
      ORDER BY frequency DESC
      LIMIT 10
    `;

    // Get top praise points
    const praisePoints = await this.sqlClient<{
      feature: string;
      frequency: string;
    }[]>`
      SELECT
        unnest(ai_features) AS feature,
        COUNT(*)::TEXT AS frequency
      FROM feedback
      WHERE created_at >= CURRENT_DATE - INTERVAL ${interval}
        AND ai_sentiment >= 4
      GROUP BY feature
      ORDER BY frequency DESC
      LIMIT 10
    `;

    // Get feature requests
    const featureRequests = await this.sqlClient<{
      title: string;
      votes: string;
      latest_request: Date;
    }[]>`
      SELECT
        ai_title AS title,
        COUNT(*)::TEXT AS votes,
        MAX(created_at) AS latest_request
      FROM feedback
      WHERE created_at >= CURRENT_DATE - INTERVAL ${interval}
        AND ai_type = 'feature'
      GROUP BY ai_title
      ORDER BY votes DESC
      LIMIT 10
    `;

    return {
      types: types.map(t => ({
        type: t.type,
        count: parseInt(t.count),
        avgSentiment: parseFloat(t.avg_sentiment || '0'),
      })),
      topConcerns: painPoints.map(p => ({
        feature: p.feature,
        frequency: parseInt(p.frequency),
      })),
      topPraise: praisePoints.map(p => ({
        feature: p.feature,
        frequency: parseInt(p.frequency),
      })),
      featureRequests: featureRequests.map(f => ({
        title: f.title,
        votes: parseInt(f.votes),
        latestRequest: f.latest_request,
      })),
    };
  }

  /**
   * Get feedback trends over time
   */
  async getTrends(days: number = 30): Promise<FeedbackTrend[]> {
    const trends = await this.sqlClient<{
      date: string;
      type: string;
      avg_sentiment: string;
      count: string;
    }[]>`
      SELECT
        DATE(created_at)::TEXT AS date,
        ai_type AS type,
        AVG(ai_sentiment)::TEXT AS avg_sentiment,
        COUNT(*)::TEXT AS count
      FROM feedback
      WHERE created_at >= CURRENT_DATE - INTERVAL '${days} days'
      GROUP BY DATE(created_at), ai_type
      ORDER BY date DESC, type
    `;

    return trends.map(t => ({
      date: t.date,
      type: t.type,
      avgSentiment: parseFloat(t.avg_sentiment || '0'),
      count: parseInt(t.count),
    }));
  }

  /**
   * Get paginated feedback list
   */
  async findAll(options: {
    page?: number;
    limit?: number;
    type?: string;
    minSentiment?: number;
  } = {}): Promise<{ feedback: Feedback[]; total: number }> {
    const page = options.page || 1;
    const limit = options.limit || 20;
    const offset = (page - 1) * limit;

    let whereConditions = ['1=1'];

    if (options.type) {
      whereConditions.push(`ai_type = ${this.sqlClient.unsafe(`'${options.type}'`)}`);
    }

    if (options.minSentiment) {
      whereConditions.push(`ai_sentiment >= ${options.minSentiment}`);
    }

    const feedback = await this.sqlClient<Feedback[]>`
      SELECT
        f.*,
        u.email AS user_email
      FROM feedback f
      LEFT JOIN users u ON f.user_id = u.id
      WHERE ${this.sqlClient.unsafe(whereConditions.join(' AND '))}
      ORDER BY f.created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    const totalResult = await this.sqlClient<{ count: string }[]>`
      SELECT COUNT(*) AS count
      FROM feedback
      WHERE ${this.sqlClient.unsafe(whereConditions.join(' AND '))}
    `;

    return {
      feedback,
      total: parseInt(totalResult[0].count),
    };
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