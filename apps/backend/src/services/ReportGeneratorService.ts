/**
 * Report Generator Service
 *
 * Generates weekly intelligence summary reports from collected and analyzed market data.
 * Includes pain points analysis, feature requests, competitor tracking, and brand health metrics.
 */

import {
  MarketIntelligenceRepository,
  type MarketIntelligence
} from '../repositories/admin-market-intelligence.repository';
import { logger } from '../utils/logger';

export interface WeeklyReport {
  reportId: string;
  weekStart: Date;
  weekEnd: Date;
  generatedAt: Date;
  summary: {
    totalContentAnalyzed: number;
    totalSources: number;
    averageSentiment: number;
    contentByType: Record<string, number>;
  };
  painPoints: Array<{
    point: string;
    frequency: number;
    sentiment: number;
    sources: string[];
    trend: 'increasing' | 'stable' | 'decreasing';
  }>;
  featureRequests: Array<{
    request: string;
    frequency: number;
    priority: 'high' | 'medium' | 'low';
    sources: string[];
  }>;
  competitors: Array<{
    name: string;
    mentions: number;
    sentiment: number;
    context: string[];
    trend: 'gaining' | 'stable' | 'losing';
  }>;
  brandHealth: {
    score: number; // 0-100
    sentiment: number; // 1-5
    urgentMentions: number;
    responsesNeeded: number;
    topIssues: string[];
  };
  recommendations: string[];
  alerts: Array<{
    level: 'critical' | 'warning' | 'info';
    message: string;
    actionRequired: boolean;
  }>;
}

export class ReportGeneratorService {
  private repository: MarketIntelligenceRepository;

  constructor() {
    this.repository = new MarketIntelligenceRepository();
  }

  /**
   * Generate a comprehensive weekly report
   */
  async generateWeeklyReport(weekStartDate?: Date): Promise<WeeklyReport> {
    const weekEnd = weekStartDate ? new Date(weekStartDate) : new Date();
    weekEnd.setHours(23, 59, 59, 999);

    const weekStart = new Date(weekEnd);
    weekStart.setDate(weekStart.getDate() - 7);
    weekStart.setHours(0, 0, 0, 0);

    logger.info('Generating weekly report', {
      weekStart: weekStart.toISOString(),
      weekEnd: weekEnd.toISOString()
    });

    try {
      // Gather all data for the week
      const [
        summary,
        painPoints,
        featureRequests,
        competitors,
        brandHealth,
        urgentMentions
      ] = await Promise.all([
        this.generateSummary(weekStart, weekEnd),
        this.analyzePainPoints(weekStart, weekEnd),
        this.analyzeFeatureRequests(weekStart, weekEnd),
        this.analyzeCompetitors(weekStart, weekEnd),
        this.calculateBrandHealth(weekStart, weekEnd),
        this.repository.getUrgentBrandMentions()
      ]);

      // Generate recommendations based on the data
      const recommendations = this.generateRecommendations({
        painPoints,
        featureRequests,
        competitors,
        brandHealth
      });

      // Generate alerts for critical issues
      const alerts = this.generateAlerts({
        urgentMentions: urgentMentions.length,
        brandHealth,
        competitors
      });

      const report: WeeklyReport = {
        reportId: `report-${weekStart.toISOString().split('T')[0]}`,
        weekStart,
        weekEnd,
        generatedAt: new Date(),
        summary,
        painPoints,
        featureRequests,
        competitors,
        brandHealth,
        recommendations,
        alerts
      };

      // Store the report in the database
      await this.storeReport(report);

      logger.info('Weekly report generated successfully', {
        reportId: report.reportId,
        totalContent: summary.totalContentAnalyzed,
        alerts: alerts.length
      });

      return report;
    } catch (error) {
      logger.error('Failed to generate weekly report', {
        error: error instanceof Error ? error.message : String(error),
        weekStart: weekStart.toISOString(),
        weekEnd: weekEnd.toISOString()
      });
      throw error;
    }
  }

  /**
   * Generate summary statistics for the week
   */
  private async generateSummary(
    weekStart: Date,
    weekEnd: Date
  ): Promise<WeeklyReport['summary']> {
    // Get collection statistics for the week - not currently used but kept for future use
    // const _stats = await this.repository.getCollectionStatistics();

    // Get content from the week
    const weeklyContentResult = await this.repository.getRawContent({
      page: 1,
      limit: 1000
    });
    const weeklyContent = weeklyContentResult.content.filter((item: MarketIntelligence) => {
      const itemDate = item.collectedAt ? new Date(item.collectedAt) : new Date();
      return itemDate >= weekStart && itemDate <= weekEnd;
    });

    // Calculate average sentiment
    const totalSentiment = weeklyContent.reduce((sum: number, item: MarketIntelligence) => sum + (item.aiSentiment || 3), 0);
    const averageSentiment = weeklyContent.length > 0 ? totalSentiment / weeklyContent.length : 3;

    // Count content by type
    const contentByType: Record<string, number> = {};
    weeklyContent.forEach((item: MarketIntelligence) => {
      const type = item.contentType || 'unknown';
      contentByType[type] = (contentByType[type] || 0) + 1;
    });

    return {
      totalContentAnalyzed: weeklyContent.length,
      totalSources: weeklyContentResult.total,
      averageSentiment,
      contentByType
    };
  }

  /**
   * Analyze pain points mentioned during the week
   */
  private async analyzePainPoints(
    weekStart: Date,
    weekEnd: Date
  ): Promise<WeeklyReport['painPoints']> {
    // Get content from the week
    const weeklyContentResult = await this.repository.getRawContent({
      page: 1,
      limit: 1000
    });
    const weeklyContent = weeklyContentResult.content.filter((item: MarketIntelligence) => {
      const itemDate = item.collectedAt ? new Date(item.collectedAt) : new Date();
      return itemDate >= weekStart && itemDate <= weekEnd;
    });

    // Count pain points
    const painPointCounts = new Map<string, { frequency: number; sentiment: number; sources: string[] }>();

    weeklyContent.forEach((item: MarketIntelligence) => {
      if (item.aiPainPoints && Array.isArray(item.aiPainPoints)) {
        item.aiPainPoints.forEach((painPoint: string) => {
          const existing = painPointCounts.get(painPoint) || { frequency: 0, sentiment: 0, sources: [] };
          existing.frequency++;
          existing.sentiment = ((existing.sentiment * (existing.frequency - 1)) + (item.aiSentiment || 3)) / existing.frequency;
          if (item.id) existing.sources.push(item.id);
          painPointCounts.set(painPoint, existing);
        });
      }
    });

    // Convert to array and sort by frequency
    const painPoints = Array.from(painPointCounts.entries())
      .map(([point, data]) => ({
        point,
        frequency: data.frequency,
        sentiment: data.sentiment,
        sources: data.sources.slice(0, 5), // Limit to 5 source IDs
        trend: 'stable' as const // Default to stable for now
      }))
      .sort((a, b) => b.frequency - a.frequency)
      .slice(0, 10); // Top 10

    return painPoints;
  }

  /**
   * Analyze feature requests mentioned during the week
   */
  private async analyzeFeatureRequests(
    weekStart: Date,
    weekEnd: Date
  ): Promise<WeeklyReport['featureRequests']> {
    // Get content from the week
    const weeklyContentResult = await this.repository.getRawContent({
      page: 1,
      limit: 1000
    });
    const weeklyContent = weeklyContentResult.content.filter((item: MarketIntelligence) => {
      const itemDate = item.collectedAt ? new Date(item.collectedAt) : new Date();
      return itemDate >= weekStart && itemDate <= weekEnd;
    });

    // Count feature requests
    const featureRequestCounts = new Map<string, { frequency: number; sentiment: number; sources: string[] }>();

    weeklyContent.forEach((item: MarketIntelligence) => {
      if (item.aiFeatureRequests && Array.isArray(item.aiFeatureRequests)) {
        item.aiFeatureRequests.forEach((request: string) => {
          const existing = featureRequestCounts.get(request) || { frequency: 0, sentiment: 0, sources: [] };
          existing.frequency++;
          existing.sentiment = ((existing.sentiment * (existing.frequency - 1)) + (item.aiSentiment || 3)) / existing.frequency;
          if (item.id) existing.sources.push(item.id);
          featureRequestCounts.set(request, existing);
        });
      }
    });

    // Convert to array and sort by frequency
    const requests = Array.from(featureRequestCounts.entries())
      .map(([request, data]) => ({
        request,
        frequency: data.frequency,
        priority: this.calculatePriority(data.frequency, data.sentiment),
        sources: data.sources.slice(0, 5) // Limit to 5 source IDs
      }))
      .sort((a, b) => b.frequency - a.frequency)
      .slice(0, 10); // Top 10

    return requests;
  }

  /**
   * Analyze competitor mentions during the week
   */
  private async analyzeCompetitors(
    weekStart: Date,
    weekEnd: Date
  ): Promise<WeeklyReport['competitors']> {
    // Calculate the number of days for the analysis
    const days = Math.ceil((weekEnd.getTime() - weekStart.getTime()) / (1000 * 60 * 60 * 24));

    const competitors = await this.repository.getCompetitorAnalysis(days);

    return competitors.map(comp => ({
      name: comp.name,
      mentions: comp.totalMentions,
      sentiment: comp.avgSentiment,
      context: comp.contexts?.slice(0, 3) || [], // Top 3 contexts
      trend: this.calculateCompetitorTrend(
        comp.totalMentions,
        0, // Previous mentions not available in current implementation
        comp.avgSentiment
      )
    }));
  }

  /**
   * Calculate brand health score
   */
  private async calculateBrandHealth(
    weekStart: Date,
    weekEnd: Date
  ): Promise<WeeklyReport['brandHealth']> {
    // Get brand mentions using the correct method signature
    const urgentMentions = await this.repository.getUrgentBrandMentions();

    // Get all content that might be brand mentions
    const weeklyContentResult = await this.repository.getRawContent({
      page: 1,
      limit: 1000
    });
    const weeklyContent = weeklyContentResult.content.filter((item: MarketIntelligence) => {
      const itemDate = item.collectedAt ? new Date(item.collectedAt) : new Date();
      return itemDate >= weekStart && itemDate <= weekEnd;
    });

    // Filter for brand mentions
    const brandMentions = weeklyContent.filter((item: MarketIntelligence) => item.isBrandMention === true);

    // Calculate sentiment distribution
    const sentimentSum = brandMentions.reduce((sum: number, m: MarketIntelligence) => sum + (m.aiSentiment || 3), 0);
    const averageSentiment = brandMentions.length > 0
      ? sentimentSum / brandMentions.length
      : 3;

    // Calculate responses needed (items with high negative sentiment)
    const responsesNeeded = brandMentions.filter((m: MarketIntelligence) => (m.aiSentiment || 3) <= 2);

    // Calculate health score (0-100)
    const healthScore = this.calculateHealthScore({
      averageSentiment,
      urgentCount: urgentMentions.length,
      totalMentions: brandMentions.length,
      responseRate: responsesNeeded.length > 0
        ? 1 - (responsesNeeded.length / Math.max(brandMentions.length, 1))
        : 1
    });

    // Extract top issues from negative mentions
    const negativeMentions = brandMentions.filter((m: MarketIntelligence) => (m.aiSentiment || 3) <= 2);
    const topIssues = this.extractTopIssues(negativeMentions);

    return {
      score: healthScore,
      sentiment: averageSentiment,
      urgentMentions: urgentMentions.length,
      responsesNeeded: responsesNeeded.length,
      topIssues
    };
  }

  /**
   * Generate strategic recommendations based on the week's data
   */
  private generateRecommendations(data: {
    painPoints: WeeklyReport['painPoints'];
    featureRequests: WeeklyReport['featureRequests'];
    competitors: WeeklyReport['competitors'];
    brandHealth: WeeklyReport['brandHealth'];
  }): string[] {
    const recommendations: string[] = [];

    // Pain point recommendations
    const topPainPoint = data.painPoints[0];
    if (topPainPoint && topPainPoint.frequency > 10) {
      recommendations.push(
        `Address "${topPainPoint.point}" urgently - mentioned ${topPainPoint.frequency} times with ${
          topPainPoint.trend === 'increasing' ? 'increasing' : 'stable'
        } trend`
      );
    }

    // Feature request recommendations
    const highPriorityFeatures = data.featureRequests.filter(f => f.priority === 'high');
    if (highPriorityFeatures.length > 0) {
      recommendations.push(
        `Prioritize implementing: ${highPriorityFeatures.slice(0, 3).map(f => f.request).join(', ')}`
      );
    }

    // Competitor recommendations
    const gainingCompetitors = data.competitors.filter(c => c.trend === 'gaining');
    if (gainingCompetitors.length > 0) {
      recommendations.push(
        `Monitor ${gainingCompetitors[0].name} closely - gaining traction with ${gainingCompetitors[0].mentions} mentions`
      );
    }

    // Brand health recommendations
    if (data.brandHealth.score < 50) {
      recommendations.push(
        'Critical: Brand health score below 50 - immediate action required on customer satisfaction'
      );
    }

    if (data.brandHealth.responsesNeeded > 5) {
      recommendations.push(
        `Respond to ${data.brandHealth.responsesNeeded} brand mentions requiring attention`
      );
    }

    // Add strategic recommendations based on patterns
    if (data.painPoints.filter(p => p.trend === 'increasing').length > 3) {
      recommendations.push(
        'Multiple pain points trending upward - consider a comprehensive UX review'
      );
    }

    return recommendations;
  }

  /**
   * Generate alerts for critical issues
   */
  private generateAlerts(data: {
    urgentMentions: number;
    brandHealth: WeeklyReport['brandHealth'];
    competitors: WeeklyReport['competitors'];
  }): WeeklyReport['alerts'] {
    const alerts: WeeklyReport['alerts'] = [];

    // Critical brand health alerts
    if (data.brandHealth.score < 30) {
      alerts.push({
        level: 'critical',
        message: 'Brand health critically low - immediate intervention required',
        actionRequired: true
      });
    }

    // Urgent mention alerts
    if (data.urgentMentions > 0) {
      alerts.push({
        level: 'warning',
        message: `${data.urgentMentions} urgent brand mentions require immediate response`,
        actionRequired: true
      });
    }

    // Competitor alerts
    const topCompetitor = data.competitors[0];
    if (topCompetitor && topCompetitor.mentions > 50 && topCompetitor.sentiment > 4) {
      alerts.push({
        level: 'warning',
        message: `${topCompetitor.name} receiving significant positive attention (${topCompetitor.mentions} mentions)`,
        actionRequired: false
      });
    }

    // Response rate alert
    if (data.brandHealth.responsesNeeded > 10) {
      alerts.push({
        level: 'warning',
        message: 'Response backlog growing - allocate resources for customer engagement',
        actionRequired: true
      });
    }

    // Info alerts
    if (alerts.length === 0) {
      alerts.push({
        level: 'info',
        message: 'No critical issues detected this week',
        actionRequired: false
      });
    }

    return alerts;
  }

  /**
   * Calculate trend based on current and previous values
   */
  private calculateTrend(
    current: number,
    previous: number
  ): 'increasing' | 'stable' | 'decreasing' {
    const changePercent = previous > 0
      ? ((current - previous) / previous) * 100
      : current > 0 ? 100 : 0;

    if (changePercent > 20) return 'increasing';
    if (changePercent < -20) return 'decreasing';
    return 'stable';
  }

  /**
   * Calculate competitor trend
   */
  private calculateCompetitorTrend(
    currentMentions: number,
    previousMentions: number,
    sentiment: number
  ): 'gaining' | 'stable' | 'losing' {
    const trend = this.calculateTrend(currentMentions, previousMentions);

    // Consider sentiment in trend calculation
    if (trend === 'increasing' && sentiment > 3.5) return 'gaining';
    if (trend === 'decreasing' || sentiment < 2.5) return 'losing';
    return 'stable';
  }

  /**
   * Calculate priority for feature requests
   */
  private calculatePriority(
    frequency: number,
    sentiment: number
  ): 'high' | 'medium' | 'low' {
    const score = frequency * (sentiment / 5);

    if (score > 20) return 'high';
    if (score > 10) return 'medium';
    return 'low';
  }

  /**
   * Calculate brand health score (0-100)
   */
  private calculateHealthScore(metrics: {
    averageSentiment: number;
    urgentCount: number;
    totalMentions: number;
    responseRate: number;
  }): number {
    // Weight different factors
    const sentimentScore = (metrics.averageSentiment / 5) * 40; // 40% weight
    const urgencyScore = Math.max(0, 30 - (metrics.urgentCount * 5)); // 30% weight
    const responseScore = metrics.responseRate * 30; // 30% weight

    return Math.round(sentimentScore + urgencyScore + responseScore);
  }

  /**
   * Extract top issues from negative mentions
   */
  private extractTopIssues(negativeMentions: MarketIntelligence[]): string[] {
    const issueCounts = new Map<string, number>();

    // Count pain points as issues
    for (const mention of negativeMentions) {
      if (mention.aiPainPoints && Array.isArray(mention.aiPainPoints)) {
        for (const painPoint of mention.aiPainPoints) {
          issueCounts.set(painPoint, (issueCounts.get(painPoint) || 0) + 1);
        }
      }
    }

    // Sort by frequency and return top 5
    return Array.from(issueCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([issue]) => issue);
  }

  /**
   * Store the generated report in the database
   */
  private async storeReport(report: WeeklyReport): Promise<void> {
    // This would typically store in a reports table
    // For now, log it
    logger.info('Storing weekly report', {
      reportId: report.reportId,
      weekStart: report.weekStart.toISOString(),
      weekEnd: report.weekEnd.toISOString()
    });

    // TODO: Implement database storage for reports
    // await this.repository.storeWeeklyReport(report);
  }

  /**
   * Send report via email to admin team
   */
  async emailReport(report: WeeklyReport, recipients: string[]): Promise<void> {
    // TODO: Implement email sending
    logger.info('Would send report via email', {
      reportId: report.reportId,
      recipients
    });

    // Example implementation:
    // const emailService = new EmailService();
    // await emailService.sendWeeklyReport(report, recipients);
  }

  /**
   * Format report for Slack notification
   */
  formatForSlack(report: WeeklyReport): unknown {
    return {
      text: `📊 Weekly Market Intelligence Report (${report.weekStart.toLocaleDateString()} - ${report.weekEnd.toLocaleDateString()})`,
      blocks: [
        {
          type: 'header',
          text: {
            type: 'plain_text',
            text: '📊 Weekly Market Intelligence Report'
          }
        },
        {
          type: 'section',
          fields: [
            {
              type: 'mrkdwn',
              text: `*Content Analyzed:* ${report.summary.totalContentAnalyzed}`
            },
            {
              type: 'mrkdwn',
              text: `*Brand Health:* ${report.brandHealth.score}/100`
            },
            {
              type: 'mrkdwn',
              text: `*Avg Sentiment:* ${report.summary.averageSentiment.toFixed(1)}/5`
            },
            {
              type: 'mrkdwn',
              text: `*Urgent Issues:* ${report.brandHealth.urgentMentions}`
            }
          ]
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*Top Pain Points:*\n${report.painPoints.slice(0, 3).map(p =>
              `• ${p.point} (${p.frequency} mentions, ${p.trend})`
            ).join('\n')}`
          }
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*Recommendations:*\n${report.recommendations.slice(0, 3).map(r =>
              `• ${r}`
            ).join('\n')}`
          }
        },
        ...report.alerts.filter(a => a.level !== 'info').map(alert => ({
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `${alert.level === 'critical' ? '🚨' : '⚠️'} *${alert.message}*`
          }
        }))
      ]
    };
  }
}

// Export singleton instance
export const reportGeneratorService = new ReportGeneratorService();