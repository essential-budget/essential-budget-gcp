/**
 * Market Intelligence Export Routes
 *
 * Provides export functionality for market intelligence data in various formats.
 *
 * This file implements Phase 4 of the Market Intelligence feature, enabling:
 * - CSV export for spreadsheet analysis
 * - JSON export for API integration and backups
 * - Markdown reports for documentation and sharing
 * - Custom filtered exports with column selection
 * - Specialized exports for pain points and competitors
 * - Automatic report generation with recommendations
 *
 * Export formats support:
 * - Raw data export (preserving original content)
 * - Aggregated insights (pain points, features, competitors)
 * - Executive summaries with actionable recommendations
 * - Time-range filtering (24h, 7d, 30d, 90d)
 * - Optional inclusion of AI analysis
 *
 * @module market-intelligence-export
 * @since Phase 4 - Backend APIs
 */

import { Hono } from 'hono';
import { requireAuth } from '../../middleware/auth';
import { requireAdmin } from '../../middleware/admin';
import { MarketIntelligenceRepository } from '../../repositories/admin-market-intelligence.repository';
import type { MarketIntelligence } from '../../repositories/admin-market-intelligence.repository';

// Type definitions for export options
interface ExportOptions {
  includeAnalysis: boolean;
  includeBrandMentions: boolean;
  includeCompetitors: boolean;
}

interface ReportData {
  timeRange: string;
  analysis: unknown;
  competitors: unknown[];
  brandMentions: unknown[];
  collectionStats: unknown;
  includeRecommendations: boolean;
}

interface PainPointData {
  point: string;
  frequency: number;
  sources?: string[];
}


interface CompetitorData {
  name: string;
  totalMentions: number;
  avgSentiment: number;
  positiveMentions: number;
  negativeMentions: number;
  lastMentioned?: Date;
  contexts?: string[];
}

const app = new Hono();

// Apply auth middleware to all routes
app.use('*', requireAuth);
app.use('*', requireAdmin);

/**
 * GET /api/admin/market-intelligence/export/csv
 * Export analysis as CSV
 */
app.get('/export/csv', async (c) => {
  try {
    const {
      timeRange = '30d',
      includeAnalysis = 'true',
      includeBrandMentions = 'false',
      includeCompetitors = 'false'
    } = c.req.query();

    const intelligenceRepo = new MarketIntelligenceRepository();

    // Get data based on options
    // TODO: Add timeRange support to getRawContent
    const contentResult = await intelligenceRepo.getRawContent({
      limit: 1000
    });
    const content = contentResult.content;

    // Build CSV
    const csv = await generateCSV(content, {
      includeAnalysis: includeAnalysis === 'true',
      includeBrandMentions: includeBrandMentions === 'true',
      includeCompetitors: includeCompetitors === 'true'
    });

    // Set headers for CSV download
    c.header('Content-Type', 'text/csv');
    c.header('Content-Disposition', `attachment; filename="market-intelligence-${timeRange}-${Date.now()}.csv"`);

    return c.text(csv);
  } catch (error) {
    console.error('Export CSV error:', error);
    return c.json({ error: 'Failed to export CSV' }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/export/json
 * Export as JSON
 */
app.get('/export/json', async (c) => {
  try {
    const {
      timeRange = '30d',
      format = 'raw'  // 'raw' | 'aggregated' | 'summary'
    } = c.req.query();

    const intelligenceRepo = new MarketIntelligenceRepository();

    let data: unknown;

    switch (format) {
      case 'aggregated':
        data = await intelligenceRepo.getAnalysis(timeRange as '24h' | '7d' | '30d' | '90d');
        break;

      case 'summary': {
        const weekStart = new Date();
        weekStart.setDate(weekStart.getDate() - 7);
        data = await intelligenceRepo.getWeeklySummary(weekStart.toISOString());
        break;
      }

      default: {
        // Raw data
        // TODO: Add timeRange support to getRawContent
        const contentResult = await intelligenceRepo.getRawContent({
          limit: 1000
        });
        data = {
          exportDate: new Date().toISOString(),
          timeRange,
          totalItems: contentResult.content.length,
          content: contentResult.content
        };
      }
    }

    // Set headers for JSON download
    c.header('Content-Type', 'application/json');
    c.header('Content-Disposition', `attachment; filename="market-intelligence-${timeRange}-${Date.now()}.json"`);

    return c.json(data);
  } catch (error) {
    console.error('Export JSON error:', error);
    return c.json({ error: 'Failed to export JSON' }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/export/report
 * Generate analysis report (Markdown format)
 */
app.get('/export/report', async (c) => {
  try {
    const {
      timeRange = '30d',
      includeRecommendations = 'true'
    } = c.req.query();

    const intelligenceRepo = new MarketIntelligenceRepository();

    // Get all necessary data for the report
    const analysis = await intelligenceRepo.getAnalysis(timeRange as '24h' | '7d' | '30d' | '90d');
    const competitors = await intelligenceRepo.getCompetitorAnalysis(parseInt(timeRange));
    const brandMentions = await intelligenceRepo.getUrgentBrandMentions();
    const collectionStats = await intelligenceRepo.getCollectionStatistics();

    // Generate markdown report
    const report = generateMarkdownReport({
      timeRange,
      analysis,
      competitors,
      brandMentions,
      collectionStats,
      includeRecommendations: includeRecommendations === 'true'
    });

    // Set headers for markdown download
    c.header('Content-Type', 'text/markdown');
    c.header('Content-Disposition', `attachment; filename="market-intelligence-report-${timeRange}-${Date.now()}.md"`);

    return c.text(report);
  } catch (error) {
    console.error('Export report error:', error);
    return c.json({ error: 'Failed to generate report' }, 500);
  }
});

/**
 * POST /api/admin/market-intelligence/export/custom
 * Export with custom filters
 */
app.post('/export/custom', async (c) => {
  try {
    const {
      format = 'csv',  // 'csv' | 'json' | 'xlsx'
      filters = {},
      columns = [],
      dateFrom,
      dateTo,
      sources = [],
      sentimentRange,
      painPoints = [],
      featureRequests = [],
      competitors = []
    } = await c.req.json();

    const intelligenceRepo = new MarketIntelligenceRepository();

    // Build custom query based on filters
    const content = await intelligenceRepo.getFilteredContent({
      dateFrom,
      dateTo,
      sources,
      sentimentRange,
      painPoints,
      featureRequests,
      competitors,
      limit: 10000
    });

    let exportData: string | unknown;

    switch (format) {
      case 'csv':
        exportData = await generateCustomCSV(content, columns);
        c.header('Content-Type', 'text/csv');
        c.header('Content-Disposition', `attachment; filename="custom-export-${Date.now()}.csv"`);
        return c.text(exportData as string);

      case 'json':
        exportData = {
          exportDate: new Date().toISOString(),
          filters,
          totalItems: content.length,
          content: columns.length > 0 ? filterColumns(content, columns) : content
        };
        c.header('Content-Type', 'application/json');
        c.header('Content-Disposition', `attachment; filename="custom-export-${Date.now()}.json"`);
        return c.json(exportData);

      default:
        return c.json({ error: 'Unsupported format' }, 400);
    }
  } catch (error) {
    console.error('Custom export error:', error);
    return c.json({ error: 'Failed to export custom data' }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/export/pain-points
 * Export pain points analysis
 */
app.get('/export/pain-points', async (c) => {
  try {
    const { timeRange = '30d', format = 'csv' } = c.req.query();

    const intelligenceRepo = new MarketIntelligenceRepository();
    const analysis = await intelligenceRepo.getAnalysis(timeRange as '24h' | '7d' | '30d' | '90d');

    if (format === 'csv') {
      const csv = generatePainPointsCSV(analysis.painPoints);
      c.header('Content-Type', 'text/csv');
      c.header('Content-Disposition', `attachment; filename="pain-points-${timeRange}-${Date.now()}.csv"`);
      return c.text(csv);
    } else {
      c.header('Content-Type', 'application/json');
      return c.json({
        exportDate: new Date().toISOString(),
        timeRange,
        painPoints: analysis.painPoints
      });
    }
  } catch (error) {
    console.error('Export pain points error:', error);
    return c.json({ error: 'Failed to export pain points' }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/export/competitors
 * Export competitor analysis
 */
app.get('/export/competitors', async (c) => {
  try {
    const { days = '30', format = 'csv' } = c.req.query();

    const intelligenceRepo = new MarketIntelligenceRepository();
    const competitors = await intelligenceRepo.getCompetitorAnalysis(parseInt(days));

    if (format === 'csv') {
      const csv = generateCompetitorsCSV(competitors);
      c.header('Content-Type', 'text/csv');
      c.header('Content-Disposition', `attachment; filename="competitors-${days}days-${Date.now()}.csv"`);
      return c.text(csv);
    } else {
      c.header('Content-Type', 'application/json');
      return c.json({
        exportDate: new Date().toISOString(),
        period: `${days} days`,
        competitors
      });
    }
  } catch (error) {
    console.error('Export competitors error:', error);
    return c.json({ error: 'Failed to export competitors' }, 500);
  }
});

// Helper functions for generating exports

function generateCSV(content: MarketIntelligence[], options: ExportOptions): string {
  const headers = [
    'ID',
    'Date',
    'Source',
    'Title',
    'Author',
    'URL',
    'Content Preview'
  ];

  if (options.includeAnalysis) {
    headers.push(
      'AI Summary',
      'Pain Points',
      'Feature Requests',
      'Sentiment'
    );
  }

  if (options.includeCompetitors) {
    headers.push('Competitor Mentions');
  }

  if (options.includeBrandMentions) {
    headers.push('Is Brand Mention', 'Requires Response');
  }

  const rows = content.map(item => {
    const row = [
      item.id,
      item.publishedDate?.toISOString() || '',
      item.metadata?.sourceType || item.contentType || '',
      escapeCSV(item.title || ''),
      item.author || '',
      item.url || '',
      escapeCSV((item.rawContent || '').substring(0, 200))
    ];

    if (options.includeAnalysis) {
      row.push(
        escapeCSV(item.aiSummary || ''),
        (item.aiPainPoints || []).join('; '),
        (item.aiFeatureRequests || []).join('; '),
        item.aiSentiment?.toString() || ''
      );
    }

    if (options.includeCompetitors) {
      const competitors = item.aiCompetitorMentions
        ? Object.entries(item.aiCompetitorMentions)
            .map(([name, context]) => `${name}: ${context}`)
            .join('; ')
        : '';
      row.push(escapeCSV(competitors));
    }

    if (options.includeBrandMentions) {
      row.push(
        item.isBrandMention ? 'Yes' : 'No',
        item.requiresReview ? 'Yes' : 'No'
      );
    }

    return row;
  });

  // Build CSV string
  const csvContent = [
    headers.join(','),
    ...rows.map(row => row.join(','))
  ].join('\n');

  return csvContent;
}

function generateCustomCSV(content: unknown[], columns: string[]): string {
  if (columns.length === 0) {
    // Use all columns if none specified
    columns = content.length > 0 ? Object.keys(content[0] as Record<string, unknown>) : [];
  }

  const headers = columns;
  const rows = content.map(item =>
    columns.map(col => {
      const value = getNestedValue(item, col);
      return typeof value === 'string' ? escapeCSV(value) : value?.toString() || '';
    })
  );

  return [
    headers.join(','),
    ...rows.map(row => row.join(','))
  ].join('\n');
}

function generatePainPointsCSV(painPoints: PainPointData[]): string {
  const headers = ['Pain Point', 'Frequency', 'Sources'];
  const rows = painPoints.map(pp => [
    escapeCSV(pp.point),
    pp.frequency.toString(),
    (pp.sources || []).join('; ')
  ]);

  return [
    headers.join(','),
    ...rows.map(row => row.join(','))
  ].join('\n');
}

function generateCompetitorsCSV(competitors: CompetitorData[]): string {
  const headers = [
    'Competitor',
    'Total Mentions',
    'Avg Sentiment',
    'Positive Mentions',
    'Negative Mentions',
    'Last Mentioned',
    'Example Contexts'
  ];

  const rows = competitors.map(comp => [
    comp.name,
    comp.totalMentions.toString(),
    comp.avgSentiment.toFixed(2),
    comp.positiveMentions.toString(),
    comp.negativeMentions.toString(),
    comp.lastMentioned?.toISOString() || '',
    escapeCSV((comp.contexts || []).slice(0, 3).join('; '))
  ]);

  return [
    headers.join(','),
    ...rows.map(row => row.join(','))
  ].join('\n');
}

function generateMarkdownReport(data: ReportData): string {
  const {
    timeRange,
    analysis,
    competitors,
    brandMentions,
    collectionStats,
    includeRecommendations
  } = data;

  let report = `# Market Intelligence Report

**Generated:** ${new Date().toISOString()}
**Period:** ${timeRange}

## Executive Summary

- **Total Content Analyzed:** ${(collectionStats as Record<string, unknown>).totalContent}
- **Sources Active:** ${(collectionStats as Record<string, unknown>).activeSources}
- **AI Processing Rate:** ${(collectionStats as Record<string, unknown>).processingRate}%

## Top Pain Points

${(analysis as Record<string, unknown[]>).painPoints?.slice(0, 10).map((pp: unknown, i: number) => {
  const painPoint = pp as Record<string, unknown>;
  return `${i + 1}. **${painPoint.point}** (${painPoint.frequency} mentions)`;
}).join('\n') || 'No pain points available'}

## Top Feature Requests

${(analysis as Record<string, unknown[]>).featureRequests?.slice(0, 10).map((fr: unknown, i: number) => {
  const feature = fr as Record<string, unknown>;
  return `${i + 1}. **${feature.request}** (${feature.frequency} requests)`;
}).join('\n') || 'No feature requests available'}

## Competitor Analysis

| Competitor | Mentions | Avg Sentiment | Trend |
|------------|----------|---------------|-------|
${competitors.slice(0, 10).map((c: unknown) => {
  const comp = c as CompetitorData;
  return `| ${comp.name} | ${comp.totalMentions} | ${comp.avgSentiment.toFixed(2)}/5 | ${
    comp.avgSentiment > 3 ? '📈' : comp.avgSentiment < 3 ? '📉' : '➡️'
  } |`;
}).join('\n')}

## Urgent Brand Mentions

${brandMentions.length > 0 ? brandMentions.slice(0, 5).map((bm: unknown) => {
  const mention = bm as Record<string, unknown>;
  return `- **${(mention.urgency as string).toUpperCase()}:** ${mention.title || 'Untitled'} ([Link](${mention.url}))`;
}).join('\n') : 'No urgent brand mentions requiring response.'}

${includeRecommendations ? `
## Recommendations

Based on the analysis, here are key recommendations:

### Product Development
${(analysis as Record<string, unknown[]>).featureRequests?.slice(0, 3).map((fr: unknown) => {
  const feature = fr as Record<string, unknown>;
  return `- Consider implementing "${feature.request}" based on ${feature.frequency} user requests`;
}).join('\n') || '- No feature requests to analyze'}

### Customer Experience
${(analysis as Record<string, unknown[]>).painPoints?.slice(0, 3).map((pp: unknown) => {
  const painPoint = pp as Record<string, unknown>;
  return `- Address "${painPoint.point}" pain point affecting ${painPoint.frequency} users`;
}).join('\n') || '- No pain points to analyze'}

### Competitive Positioning
${competitors.filter((c: unknown) => (c as CompetitorData).avgSentiment > 4).slice(0, 2).map((c: unknown) => {
  const comp = c as CompetitorData;
  return `- Study ${comp.name}'s positive reception (${comp.avgSentiment.toFixed(2)}/5 sentiment)`;
}).join('\n') || '- No high-sentiment competitors to analyze'}
` : ''}

## Collection Statistics

- **Success Rate:** ${(collectionStats as Record<string, unknown>).successRate}%
- **Last Collection:** ${(collectionStats as Record<string, unknown>).lastRun}
- **Next Scheduled:** ${(collectionStats as Record<string, unknown>).nextRun}

---

*This report was automatically generated by the Market Intelligence system.*
`;

  return report;
}

function escapeCSV(str: string): string {
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function filterColumns(data: unknown[], columns: string[]): unknown[] {
  return data.map(item => {
    const filtered: Record<string, unknown> = {};
    columns.forEach(col => {
      filtered[col] = getNestedValue(item, col);
    });
    return filtered;
  });
}

function getNestedValue(obj: unknown, path: string): unknown {
  return path.split('.').reduce((curr, prop) => (curr as Record<string, unknown>)?.[prop], obj);
}

export default app;