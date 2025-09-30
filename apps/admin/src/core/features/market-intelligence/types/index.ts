/**
 * Market Intelligence TypeScript Types
 *
 * Core types for the Market Intelligence feature.
 */

export interface MarketIntelligence {
  id: string;
  sourceId: string;
  contentType: 'reddit_post' | 'youtube_video' | 'blog_article' | 'app_review' | 'github_issue';
  title?: string;
  rawContent?: string;
  url?: string;
  author?: string;
  publishedDate: Date;
  collectedAt: Date;
  aiProcessed: boolean;
  aiSummary?: string;
  aiPainPoints?: string[];
  aiFeatureRequests?: string[];
  aiCompetitorMentions?: Record<string, string>;
  aiSentiment?: number;
  isBrandMention?: boolean;
  requiresResponse?: boolean;
  responseStatus?: 'pending' | 'reviewed' | 'responded';
  internalNotes?: string;
  reviewedBy?: string;
  reviewedAt?: Date;
  metadata?: Record<string, unknown>;
  directLink?: string;
  authorLink?: string | null;
  relatedCount?: number;
  highlightedText?: string;
  competitorContext?: string;
}

export interface IntelligenceSource {
  id: string;
  sourceName: string;
  sourceType: 'youtube' | 'reddit' | 'blog' | 'app_store' | 'play_store' | 'github';
  sourceIdentifier: string;
  isActive: boolean;
  lastScraped?: Date;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface IntelligenceAnalysis {
  painPoints: Array<{
    point: string;
    frequency: number;
    sources: string[];
    sourceIds: string[];
  }>;
  featureRequests: Array<{
    request: string;
    frequency: number;
    mentionedBy: string[];
    sourceIds: string[];
  }>;
  competitors: Array<{
    name: string;
    mentions: number;
    avgSentiment: number;
    sourceIds: string[];
    exampleContexts: string[];
  }>;
  emergingTrends: Array<{
    trend: string;
    growth: number;
    sourceIds: string[];
  }>;
  statistics?: {
    totalContentAnalyzed: number;
    sourcesActive: number;
    processingRate: number;
    urgentMentions: number;
  };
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
  }>;
  emergingTrends?: string[];
  aiRecommendations?: string;
  createdAt: Date;
}

export interface BrandMention extends MarketIntelligence {
  urgencyLevel?: 'low' | 'medium' | 'high' | 'urgent';
  suggestedResponse?: string;
  engagementOpportunity?: boolean;
  category?: 'direct_feedback' | 'comparison' | 'question' | 'recommendation_request';
}

export interface IntelligenceKeyword {
  id: string;
  keyword: string;
  type: 'brand' | 'market' | 'competitor' | 'engagement';
  category?: string;
  platforms?: string[];
  priority: 'high' | 'medium' | 'low';
  exactMatch: boolean;
  isActive: boolean;
  metadata?: Record<string, unknown>;
  matchCount?: number;
  lastMatched?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface KeywordGroup {
  id: string;
  name: string;
  description?: string;
  matchLogic: 'AND' | 'OR';
  keywords: IntelligenceKeyword[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface KeywordMatch {
  id: string;
  keywordId: string;
  contentId: string;
  matchedAt: Date;
  context: string;
  position: number;
}

export interface DrilldownViewState {
  title: string;
  sourceIds: string[];
  type: 'pain_point' | 'feature_request' | 'competitor' | 'brand_mention';
}

export interface ChartDataPoint {
  label: string;
  value: number;
  metadata?: unknown;
  sourceIds?: string[];
}

export interface ExportOptions {
  format: 'csv' | 'json' | 'report';
  timeRange?: string;
  filters?: {
    includeAnalysis?: boolean;
    includeBrandMentions?: boolean;
    includeCompetitors?: boolean;
  };
  columns?: string[];
}