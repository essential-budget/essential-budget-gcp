/**
 * Market Intelligence Keyword Management Routes
 *
 * Provides CRUD operations for managing keywords used in market intelligence collection.
 *
 * This file implements Phase 4 of the Market Intelligence feature, providing:
 * - Complete CRUD operations for keyword management
 * - Keyword testing against sample text with context highlighting
 * - Bulk import from CSV with duplicate detection
 * - Performance statistics tracking (match counts, success rates)
 * - Keyword grouping for complex matching rules
 * - Soft deletion for keywords with existing matches
 *
 * Keywords are essential for:
 * - Brand monitoring (exact matching for "EB App", "ebapp")
 * - Market intelligence (broad collection for "budget", "expense")
 * - Competitor tracking (monitoring mentions of competing products)
 *
 * @module market-intelligence-keywords
 * @since Phase 4 - Backend APIs
 */

import { Hono } from 'hono';
import { requireAuth } from '../../middleware/auth';
import { requireAdmin } from '../../middleware/admin';
import { MarketIntelligenceRepository } from '../../repositories/admin-market-intelligence.repository';
import type { IntelligenceKeyword } from '../../repositories/admin-market-intelligence.repository';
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
 * GET /api/admin/market-intelligence/keywords
 * List all keywords with optional filtering
 */
app.get('/keywords', async (c) => {
  try {
    const {
      type,
      active,
      platform,
      category,
      page = '1',
      limit = '50'
    } = c.req.query();

    const pageNum = parseInt(page, 10);
    const limitNum = parseInt(limit, 10);

    const intelligenceRepo = new MarketIntelligenceRepository();
    const keywords = await intelligenceRepo.getKeywords({
      keywordType: type,
      isActive: active === 'true' ? true : active === 'false' ? false : undefined,
      platform,
      category,
      page: pageNum,
      limit: limitNum
    });

    const totalCount = await intelligenceRepo.countKeywords({
      keywordType: type,
      isActive: active === 'true' ? true : active === 'false' ? false : undefined,
      platform,
      category
    });

    // Get keyword performance stats
    const keywordsWithStats = await Promise.all(
      keywords.map(async (keyword) => {
        const stats = await intelligenceRepo.getKeywordPerformanceStats(keyword.id);
        return {
          ...keyword,
          stats
        };
      })
    );

    return c.json({
      keywords: keywordsWithStats,
      pagination: {
        page: pageNum,
        limit: limitNum,
        totalCount,
        totalPages: Math.ceil(totalCount / limitNum)
      }
    });
  } catch (error) {
    console.error('Get keywords error:', error);
    return c.json({ error: 'Failed to fetch keywords' }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/keywords/:id
 * Get single keyword with detailed stats
 */
app.get('/keywords/:id', async (c) => {
  try {
    const { id } = c.req.param();

    const intelligenceRepo = new MarketIntelligenceRepository();
    const keyword = await intelligenceRepo.getKeywordById(id);

    if (!keyword) {
      return c.json({ error: 'Keyword not found' }, 404);
    }

    // Get detailed performance stats
    const stats = await intelligenceRepo.getKeywordPerformanceStats(id);
    const recentMatches = await intelligenceRepo.getRecentKeywordMatches(id, 10);

    return c.json({
      keyword,
      stats,
      recentMatches
    });
  } catch (error) {
    console.error('Get keyword error:', error);
    return c.json({ error: 'Failed to fetch keyword' }, 500);
  }
});

/**
 * POST /api/admin/market-intelligence/keywords
 * Add new keyword
 */
app.post('/keywords', async (c) => {
  try {
    const {
      keyword,
      keywordType,
      category,
      isExactMatch = false,
      caseSensitive = false,
      platforms = [],
      priority = 5,
      notes
    } = await c.req.json();

    // Validate required fields
    if (!keyword || !keywordType) {
      return c.json({
        error: 'Missing required fields: keyword and keywordType are required'
      }, 400);
    }

    // Validate keyword type
    const validTypes = ['brand', 'market', 'competitor', 'engagement'];
    if (!validTypes.includes(keywordType)) {
      return c.json({
        error: `Invalid keyword type. Must be one of: ${validTypes.join(', ')}`
      }, 400);
    }

    const intelligenceRepo = new MarketIntelligenceRepository();

    // Check for duplicates
    const existing = await intelligenceRepo.findKeywordByText(keyword);
    if (existing) {
      return c.json({
        error: 'Keyword already exists',
        existing
      }, 409);
    }

    const newKeyword = await intelligenceRepo.createKeyword({
      keyword: keyword.trim().toLowerCase(),
      keywordType,
      category,
      isActive: true,
      isExactMatch,
      caseSensitive,
      platforms,
      priority,
      notes,
      createdBy: c.get('user').uid
    });

    return c.json({
      success: true,
      keyword: newKeyword
    }, 201);
  } catch (error) {
    console.error('Create keyword error:', error);
    return c.json({ error: 'Failed to create keyword' }, 500);
  }
});

/**
 * PUT /api/admin/market-intelligence/keywords/:id
 * Update keyword
 */
app.put('/keywords/:id', async (c) => {
  try {
    const { id } = c.req.param();
    const {
      keyword,
      keywordType,
      category,
      isActive,
      isExactMatch,
      caseSensitive,
      platforms,
      priority,
      notes
    } = await c.req.json();

    const intelligenceRepo = new MarketIntelligenceRepository();

    // Check if keyword exists
    const existing = await intelligenceRepo.getKeywordById(id);
    if (!existing) {
      return c.json({ error: 'Keyword not found' }, 404);
    }

    // If updating keyword text, check for duplicates
    if (keyword && keyword !== existing.keyword) {
      const duplicate = await intelligenceRepo.findKeywordByText(keyword);
      if (duplicate && duplicate.id !== id) {
        return c.json({
          error: 'A keyword with this text already exists',
          existing: duplicate
        }, 409);
      }
    }

    const updated = await intelligenceRepo.updateKeyword(id, {
      keyword: keyword?.trim().toLowerCase(),
      keywordType,
      category,
      isActive,
      isExactMatch,
      caseSensitive,
      platforms,
      priority,
      notes
    });

    return c.json({
      success: true,
      keyword: updated
    });
  } catch (error) {
    console.error('Update keyword error:', error);
    return c.json({ error: 'Failed to update keyword' }, 500);
  }
});

/**
 * DELETE /api/admin/market-intelligence/keywords/:id
 * Delete keyword
 */
app.delete('/keywords/:id', async (c) => {
  try {
    const { id } = c.req.param();

    const intelligenceRepo = new MarketIntelligenceRepository();

    // Check if keyword exists
    const existing = await intelligenceRepo.getKeywordById(id);
    if (!existing) {
      return c.json({ error: 'Keyword not found' }, 404);
    }

    // Check if keyword has been used in matches
    const stats = await intelligenceRepo.getKeywordPerformanceStats(id);
    if (stats.totalMatches > 0) {
      // Soft delete by deactivating instead of hard delete
      await intelligenceRepo.updateKeyword(id, { isActive: false });
      return c.json({
        success: true,
        message: 'Keyword deactivated (has existing matches)',
        deactivated: true
      });
    }

    // Hard delete if never used
    await intelligenceRepo.deleteKeyword(id);

    return c.json({
      success: true,
      message: 'Keyword deleted',
      deleted: true
    });
  } catch (error) {
    console.error('Delete keyword error:', error);
    return c.json({ error: 'Failed to delete keyword' }, 500);
  }
});

/**
 * POST /api/admin/market-intelligence/keywords/test
 * Test keywords against sample text
 */
app.post('/keywords/test', async (c) => {
  try {
    const { text, keywordIds = [], includeAllActive = false } = await c.req.json();

    if (!text) {
      return c.json({ error: 'Text is required for testing' }, 400);
    }

    const intelligenceRepo = new MarketIntelligenceRepository();

    // Get keywords to test
    let keywords: IntelligenceKeyword[] = [];
    if (keywordIds.length > 0) {
      keywords = await intelligenceRepo.getKeywordsByIds(keywordIds);
    } else if (includeAllActive) {
      keywords = await intelligenceRepo.getActiveKeywords();
    } else {
      return c.json({
        error: 'Specify either keywordIds or set includeAllActive to true'
      }, 400);
    }

    // Test each keyword against the text
    const matches = keywords.map(keyword => {
      const pattern = keyword.isExactMatch
        ? `\\b${escapeRegex(keyword.keyword)}\\b`
        : escapeRegex(keyword.keyword);

      const regex = new RegExp(pattern, keyword.caseSensitive ? 'g' : 'gi');
      const textMatches = text.match(regex) || [];

      // Find positions of matches
      const positions: number[] = [];
      let match;
      regex.lastIndex = 0; // Reset regex
      while ((match = regex.exec(text)) !== null) {
        positions.push(match.index);
      }

      // Get context around matches (50 chars before and after)
      const contexts = positions.map(pos => {
        const start = Math.max(0, pos - 50);
        const end = Math.min(text.length, pos + keyword.keyword.length + 50);
        const before = text.substring(start, pos);
        const matched = text.substring(pos, pos + keyword.keyword.length);
        const after = text.substring(pos + keyword.keyword.length, end);
        return {
          before: start > 0 ? '...' + before : before,
          matched,
          after: after.length < 50 ? after : after + '...'
        };
      });

      return {
        keyword: keyword.keyword,
        keywordId: keyword.id,
        keywordType: keyword.keywordType,
        matchCount: textMatches.length,
        positions,
        contexts,
        isExactMatch: keyword.isExactMatch,
        caseSensitive: keyword.caseSensitive
      };
    }).filter(m => m.matchCount > 0);

    return c.json({
      text: text.substring(0, 200) + (text.length > 200 ? '...' : ''),
      textLength: text.length,
      testedKeywords: keywords.length,
      matchingKeywords: matches.length,
      matches
    });
  } catch (error) {
    console.error('Test keywords error:', error);
    return c.json({ error: 'Failed to test keywords' }, 500);
  }
});

/**
 * POST /api/admin/market-intelligence/keywords/bulk
 * Bulk import keywords from CSV
 */
app.post('/keywords/bulk', async (c) => {
  try {
    const {
      csvData,
      keywordType,
      overrideExisting = false,
      defaultPlatforms = [],
      defaultPriority = 5
    } = await c.req.json();

    if (!csvData || !keywordType) {
      return c.json({
        error: 'csvData and keywordType are required'
      }, 400);
    }

    // Parse CSV (simple parser for comma-separated values)
    const lines = csvData.split('\n').filter((line: string) => line.trim());
    const keywords: string[] = [];

    for (const line of lines) {
      // Handle both simple lists and CSV with quotes
      const parts = line.match(/(".*?"|[^",\s]+)(?=\s*,|\s*$)/g);
      if (parts) {
        keywords.push(...parts.map((p: string) => p.replace(/^"|"$/g, '').trim()));
      }
    }

    const intelligenceRepo = new MarketIntelligenceRepository();
    const results = {
      imported: 0,
      skipped: 0,
      updated: 0,
      errors: [] as string[]
    };

    for (const keywordText of keywords) {
      if (!keywordText) continue;

      try {
        const existing = await intelligenceRepo.findKeywordByText(keywordText);

        if (existing) {
          if (overrideExisting) {
            await intelligenceRepo.updateKeyword(existing.id, {
              keywordType,
              platforms: defaultPlatforms,
              priority: defaultPriority,
              isActive: true
            });
            results.updated++;
          } else {
            results.skipped++;
          }
        } else {
          await intelligenceRepo.createKeyword({
            keyword: keywordText.toLowerCase(),
            keywordType,
            platforms: defaultPlatforms,
            priority: defaultPriority,
            isActive: true,
            isExactMatch: keywordType === 'brand',
            caseSensitive: false,
            createdBy: c.get('user').uid
          });
          results.imported++;
        }
      } catch (error) {
        results.errors.push(`Failed to import "${keywordText}": ${error}`);
      }
    }

    return c.json({
      success: true,
      totalProcessed: keywords.length,
      results
    });
  } catch (error) {
    console.error('Bulk import keywords error:', error);
    return c.json({ error: 'Failed to bulk import keywords' }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/keywords/groups
 * Get keyword groups
 */
app.get('/keywords/groups', async (c) => {
  try {
    const intelligenceRepo = new MarketIntelligenceRepository();
    const groups = await intelligenceRepo.getKeywordGroups();

    const groupsWithMembers = await Promise.all(
      groups.map(async (group) => {
        const members = await intelligenceRepo.getKeywordGroupMembers(group.id);
        return {
          ...group,
          memberCount: members.length,
          members: members.slice(0, 5) // Preview first 5 members
        };
      })
    );

    return c.json({
      groups: groupsWithMembers
    });
  } catch (error) {
    console.error('Get keyword groups error:', error);
    return c.json({ error: 'Failed to fetch keyword groups' }, 500);
  }
});

/**
 * POST /api/admin/market-intelligence/keywords/groups
 * Create keyword group
 */
app.post('/keywords/groups', async (c) => {
  try {
    const {
      name,
      description,
      groupType,
      matchAllRequired = false,
      minimumMatches = 1,
      keywordIds = []
    } = await c.req.json();

    if (!name || !groupType) {
      return c.json({
        error: 'name and groupType are required'
      }, 400);
    }

    const intelligenceRepo = new MarketIntelligenceRepository();
    const group = await intelligenceRepo.createKeywordGroup({
      name,
      description,
      groupType,
      matchAllRequired,
      minimumMatches
    });

    // Add keywords to group
    if (keywordIds.length > 0) {
      await intelligenceRepo.addKeywordsToGroup(group.id, keywordIds);
    }

    return c.json({
      success: true,
      group
    }, 201);
  } catch (error) {
    console.error('Create keyword group error:', error);
    return c.json({ error: 'Failed to create keyword group' }, 500);
  }
});

// Helper function to escape regex special characters
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export default app;