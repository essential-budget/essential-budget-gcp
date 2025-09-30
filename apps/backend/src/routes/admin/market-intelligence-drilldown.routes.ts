/**
 * Market Intelligence Drilldown Routes
 *
 * Provides detailed drilldown capabilities for market intelligence data,
 * allowing users to navigate from aggregate insights to source content.
 *
 * This file implements Phase 4 of the Market Intelligence feature, enabling:
 * - Navigation from aggregated insights to specific source content
 * - Detailed source retrieval with enhanced metadata (direct links, author profiles)
 * - Pain point, feature request, and competitor mention drilldowns
 * - Brand mention management with response tracking
 * - Pagination and filtering for large result sets
 *
 * All routes require authentication and admin privileges.
 * Source links are generated dynamically based on platform type.
 *
 * @module market-intelligence-drilldown
 * @since Phase 4 - Backend APIs
 */

import { Hono } from 'hono';
import { requireAuth } from '../../middleware/auth';
import { requireAdmin } from '../../middleware/admin';
import { MarketIntelligenceRepository } from '../../repositories/admin-market-intelligence.repository';
import type { MarketIntelligence } from '../../repositories/admin-market-intelligence.repository';
import type { DecodedIdToken } from 'firebase-admin/auth';

const app = new Hono<{
  Variables: {
    user: DecodedIdToken;
  };
}>();

// Apply auth middleware to all routes
app.use('*', requireAuth);
app.use('*', requireAdmin);

/**
 * POST /api/admin/market-intelligence/sources/details
 * Get detailed source content by IDs for drilldown
 */
app.post('/sources/details', async (c) => {
  try {
    const { sourceIds, includeAnalysis = true } = await c.req.json();

    if (!sourceIds || !Array.isArray(sourceIds) || sourceIds.length === 0) {
      return c.json({ error: 'Invalid or empty sourceIds array' }, 400);
    }

    const intelligenceRepo = new MarketIntelligenceRepository();
    const sources = await intelligenceRepo.getSourcesByIds(sourceIds);

    // Enhance with additional context
    const enhancedSources = sources.map(source => ({
      ...source,
      // Add direct links based on platform
      directLink: getDirectLink(source),
      // Add author profile link if available
      authorLink: getAuthorLink(source),
      // Add related content count
      relatedCount: source.metadata?.relatedPosts || 0,
      // Optionally include or exclude AI analysis
      aiSummary: includeAnalysis ? source.aiSummary : undefined,
      aiPainPoints: includeAnalysis ? source.aiPainPoints : undefined,
      aiFeatureRequests: includeAnalysis ? source.aiFeatureRequests : undefined,
      aiCompetitorMentions: includeAnalysis ? source.aiCompetitorMentions : undefined,
      aiSentiment: includeAnalysis ? source.aiSentiment : undefined
    }));

    return c.json({
      sources: enhancedSources,
      count: enhancedSources.length,
      hasAnalysis: includeAnalysis
    });
  } catch (error) {
    console.error('Get source details error:', error);
    return c.json({ error: 'Failed to fetch source details' }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/content/:id
 * Get single content item with full analysis
 */
app.get('/content/:id', async (c) => {
  try {
    const { id } = c.req.param();

    const intelligenceRepo = new MarketIntelligenceRepository();
    const content = await intelligenceRepo.getContentById(id);

    if (!content) {
      return c.json({ error: 'Content not found' }, 404);
    }

    // Get related content (same author, same thread, etc.)
    const related = await intelligenceRepo.getRelatedContent(id, 5);

    return c.json({
      content: {
        ...content,
        directLink: getDirectLink(content),
        authorLink: getAuthorLink(content)
      },
      related: related.map(item => ({
        id: item.id,
        title: item.title,
        author: item.author,
        publishedDate: item.publishedDate,
        sentiment: item.aiSentiment
      }))
    });
  } catch (error) {
    console.error('Get content error:', error);
    return c.json({ error: 'Failed to fetch content' }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/pain-points/:point/sources
 * Get all sources mentioning a specific pain point
 */
app.get('/pain-points/:point/sources', async (c) => {
  try {
    const { point } = c.req.param();
    const { page = '1', limit = '20', timeRange = '30d' } = c.req.query();

    const pageNum = parseInt(page, 10);
    const limitNum = parseInt(limit, 10);

    const intelligenceRepo = new MarketIntelligenceRepository();
    const sources = await intelligenceRepo.getSourcesByPainPoint(
      decodeURIComponent(point),
      timeRange,
      pageNum,
      limitNum
    );

    const totalCount = await intelligenceRepo.countSourcesByPainPoint(
      decodeURIComponent(point),
      timeRange
    );

    return c.json({
      painPoint: decodeURIComponent(point),
      sources: sources.map(source => ({
        ...source,
        directLink: getDirectLink(source),
        highlightedText: highlightPainPointInText(source.rawContent, decodeURIComponent(point))
      })),
      pagination: {
        page: pageNum,
        limit: limitNum,
        totalCount,
        totalPages: Math.ceil(totalCount / limitNum)
      }
    });
  } catch (error) {
    console.error('Get pain point sources error:', error);
    return c.json({ error: 'Failed to fetch pain point sources' }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/features/:feature/sources
 * Get all sources requesting a specific feature
 */
app.get('/features/:feature/sources', async (c) => {
  try {
    const { feature } = c.req.param();
    const { page = '1', limit = '20', timeRange = '30d' } = c.req.query();

    const pageNum = parseInt(page, 10);
    const limitNum = parseInt(limit, 10);

    const intelligenceRepo = new MarketIntelligenceRepository();
    const sources = await intelligenceRepo.getSourcesByFeatureRequest(
      decodeURIComponent(feature),
      timeRange,
      pageNum,
      limitNum
    );

    const totalCount = await intelligenceRepo.countSourcesByFeatureRequest(
      decodeURIComponent(feature),
      timeRange
    );

    return c.json({
      featureRequest: decodeURIComponent(feature),
      sources: sources.map(source => ({
        ...source,
        directLink: getDirectLink(source),
        highlightedText: highlightFeatureInText(source.rawContent, decodeURIComponent(feature))
      })),
      pagination: {
        page: pageNum,
        limit: limitNum,
        totalCount,
        totalPages: Math.ceil(totalCount / limitNum)
      }
    });
  } catch (error) {
    console.error('Get feature request sources error:', error);
    return c.json({ error: 'Failed to fetch feature request sources' }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/competitors/:competitor/sources
 * Get all sources mentioning a specific competitor
 */
app.get('/competitors/:competitor/sources', async (c) => {
  try {
    const { competitor } = c.req.param();
    const { page = '1', limit = '20', timeRange = '30d', sentimentFilter } = c.req.query();

    const pageNum = parseInt(page, 10);
    const limitNum = parseInt(limit, 10);

    const intelligenceRepo = new MarketIntelligenceRepository();
    const sources = await intelligenceRepo.getSourcesByCompetitor(
      decodeURIComponent(competitor),
      timeRange,
      sentimentFilter ? parseInt(sentimentFilter, 10) : undefined,
      pageNum,
      limitNum
    );

    const totalCount = await intelligenceRepo.countSourcesByCompetitor(
      decodeURIComponent(competitor),
      timeRange,
      sentimentFilter ? parseInt(sentimentFilter, 10) : undefined
    );

    // Get sentiment distribution for this competitor
    const sentimentStats = await intelligenceRepo.getCompetitorSentimentStats(
      decodeURIComponent(competitor),
      timeRange
    );

    return c.json({
      competitor: decodeURIComponent(competitor),
      sources: sources.map(source => ({
        ...source,
        directLink: getDirectLink(source),
        competitorContext: source.aiCompetitorMentions?.[decodeURIComponent(competitor)] || '',
        highlightedText: highlightCompetitorInText(source.rawContent, decodeURIComponent(competitor))
      })),
      sentimentStats,
      pagination: {
        page: pageNum,
        limit: limitNum,
        totalCount,
        totalPages: Math.ceil(totalCount / limitNum)
      }
    });
  } catch (error) {
    console.error('Get competitor sources error:', error);
    return c.json({ error: 'Failed to fetch competitor sources' }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/brand-mentions
 * Get brand mentions requiring review
 */
app.get('/brand-mentions', async (c) => {
  try {
    const { urgency, page = '1', limit = '20' } = c.req.query();

    const pageNum = parseInt(page, 10);
    const limitNum = parseInt(limit, 10);

    const intelligenceRepo = new MarketIntelligenceRepository();
    const mentions = await intelligenceRepo.getBrandMentions(
      urgency as 'low' | 'medium' | 'high' | 'urgent' | undefined,
      pageNum,
      limitNum
    );

    const totalCount = await intelligenceRepo.countBrandMentions(
      urgency as 'low' | 'medium' | 'high' | 'urgent' | undefined
    );

    return c.json({
      mentions: mentions.map(mention => ({
        ...mention,
        directLink: getDirectLink(mention),
        authorLink: getAuthorLink(mention)
      })),
      pagination: {
        page: pageNum,
        limit: limitNum,
        totalCount,
        totalPages: Math.ceil(totalCount / limitNum)
      }
    });
  } catch (error) {
    console.error('Get brand mentions error:', error);
    return c.json({ error: 'Failed to fetch brand mentions' }, 500);
  }
});

/**
 * POST /api/admin/market-intelligence/brand-mentions/:id/response
 * Draft or post a response to a brand mention
 */
app.post('/brand-mentions/:id/response', async (c) => {
  try {
    const { id } = c.req.param();
    const { responseDraft, markAsPosted = false, responseUrl } = await c.req.json();

    const intelligenceRepo = new MarketIntelligenceRepository();
    const updated = await intelligenceRepo.updateBrandMentionResponse(
      id,
      responseDraft,
      markAsPosted,
      responseUrl,
      c.get('user').uid // Get user ID from auth context
    );

    if (!updated) {
      return c.json({ error: 'Brand mention not found' }, 404);
    }

    return c.json({
      success: true,
      mention: updated
    });
  } catch (error) {
    console.error('Update brand mention response error:', error);
    return c.json({ error: 'Failed to update brand mention response' }, 500);
  }
});

// Helper functions to generate direct links
function getDirectLink(source: MarketIntelligence): string {
  const sourceType = source.metadata?.sourceType || source.contentType;

  switch (sourceType) {
    case 'reddit':
      return source.url || `https://reddit.com/comments/${source.metadata?.postId}`;
    case 'youtube':
      return ((source.metadata as Record<string, unknown>)?.videoUrl as string) ||
             `https://youtube.com/watch?v=${(source.metadata as Record<string, unknown>)?.videoId}`;
    case 'app_store':
      return ((source.metadata as Record<string, unknown>)?.appUrl as string) ||
             `https://apps.apple.com/app/id${(source.metadata as Record<string, unknown>)?.appId}`;
    case 'play_store':
      return ((source.metadata as Record<string, unknown>)?.appUrl as string) ||
             `https://play.google.com/store/apps/details?id=${(source.metadata as Record<string, unknown>)?.appId}`;
    case 'blog':
      return source.url || '#';
    default:
      return source.url || '#';
  }
}

function getAuthorLink(source: MarketIntelligence): string | null {
  const sourceType = source.metadata?.sourceType || source.contentType;

  switch (sourceType) {
    case 'reddit':
      return source.author ? `https://reddit.com/user/${source.author}` : null;
    case 'youtube':
      return ((source.metadata as Record<string, unknown>)?.channelUrl as string) ||
             ((source.metadata as Record<string, unknown>)?.channelId ? `https://youtube.com/channel/${(source.metadata as Record<string, unknown>).channelId}` : null);
    case 'github':
      return source.author ? `https://github.com/${source.author}` : null;
    default:
      return null;
  }
}

// Helper function to highlight pain point in text
function highlightPainPointInText(text: string | undefined, painPoint: string): string {
  if (!text) return '';

  // Create a simple highlight by finding the pain point context
  const lowerText = text.toLowerCase();
  const lowerPainPoint = painPoint.toLowerCase();
  const index = lowerText.indexOf(lowerPainPoint);

  if (index === -1) return text.substring(0, 200) + '...';

  // Get context around the pain point (100 chars before and after)
  const start = Math.max(0, index - 100);
  const end = Math.min(text.length, index + lowerPainPoint.length + 100);

  return '...' + text.substring(start, end) + '...';
}

// Helper function to highlight feature request in text
function highlightFeatureInText(text: string | undefined, feature: string): string {
  if (!text) return '';

  const lowerText = text.toLowerCase();
  const lowerFeature = feature.toLowerCase();
  const index = lowerText.indexOf(lowerFeature);

  if (index === -1) return text.substring(0, 200) + '...';

  const start = Math.max(0, index - 100);
  const end = Math.min(text.length, index + lowerFeature.length + 100);

  return '...' + text.substring(start, end) + '...';
}

// Helper function to highlight competitor in text
function highlightCompetitorInText(text: string | undefined, competitor: string): string {
  if (!text) return '';

  const lowerText = text.toLowerCase();
  const lowerCompetitor = competitor.toLowerCase();
  const index = lowerText.indexOf(lowerCompetitor);

  if (index === -1) return text.substring(0, 200) + '...';

  const start = Math.max(0, index - 100);
  const end = Math.min(text.length, index + lowerCompetitor.length + 100);

  return '...' + text.substring(start, end) + '...';
}

export default app;