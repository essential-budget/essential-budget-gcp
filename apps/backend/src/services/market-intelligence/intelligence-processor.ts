/**
 * Intelligence Processor Service
 *
 * Processes collected market intelligence content using Gemini AI
 * Implements cost controls and batch processing for efficiency
 */

import { aiProvider } from '../../lib/ai-providers';
import { MarketIntelligenceRepository } from '../../repositories/admin-market-intelligence.repository';
import type {
  MarketIntelligence,
  ContentAnalysis,
  IntelligenceSummary
} from '../../repositories/admin-market-intelligence.repository';

export interface ProcessingResult {
  processed: number;
  failed: number;
  errors: Array<{ contentId: string; error: string }>;
  estimatedCost: number;
  totalTokens: {
    prompt: number;
    completion: number;
    total: number;
  };
}

export interface BrandAnalysis {
  mentionsEBApp: boolean;
  sentiment?: number;
  category?: 'direct' | 'comparison' | 'question' | 'recommendation';
  isOpportunity?: boolean;
  competitorsMentioned?: string[];
  userNeed?: string;
  suggestedAction?: string;
  priority?: 'high' | 'medium' | 'low';
}

export class IntelligenceProcessor {
  private repository: MarketIntelligenceRepository;

  // Cost control constants (Gemini pricing as of Sept 2025)
  private readonly COST_PER_1K_INPUT_TOKENS = 0.00035;  // Gemini Flash
  private readonly COST_PER_1K_OUTPUT_TOKENS = 0.00105; // Gemini Flash
  private readonly MAX_MONTHLY_COST = 8.00; // $8 budget limit
  private readonly BATCH_SIZE = 10; // Process 10 items per AI call to minimize costs

  constructor() {
    this.repository = new MarketIntelligenceRepository();
  }

  /**
   * Process unprocessed content with cost controls
   */
  async processUnprocessedContent(): Promise<ProcessingResult> {
    const unprocessed = await this.repository.getUnprocessedContent(50);
    const results: ProcessingResult = {
      processed: 0,
      failed: 0,
      errors: [],
      estimatedCost: 0,
      totalTokens: { prompt: 0, completion: 0, total: 0 }
    };

    // Process in batches to optimize API costs
    const batches = this.createBatches(unprocessed, this.BATCH_SIZE);

    for (const batch of batches) {
      try {
        // Check if we're within budget
        if (results.estimatedCost >= this.MAX_MONTHLY_COST * 0.8) {
          console.warn('Approaching monthly budget limit, stopping processing');
          break;
        }

        const batchAnalysis = await this.analyzeBatch(batch);

        // Update each item with its analysis
        for (let i = 0; i < batch.length; i++) {
          const content = batch[i];
          const analysis = batchAnalysis.analyses[i];

          if (analysis) {
            await this.repository.updateContentWithAnalysis(content.id, {
              aiProcessed: true,
              summary: analysis.summary,
              painPoints: analysis.painPoints,
              featureRequests: analysis.featureRequests,
              competitorMentions: analysis.competitorMentions,
              sentiment: analysis.sentiment
            });

            // Check for brand mentions
            if (this.isBrandMention(content, analysis)) {
              await this.processBrandMention(content, analysis);
            }

            results.processed++;
          } else {
            throw new Error('No analysis returned for content');
          }
        }

        // Update cost tracking
        results.totalTokens.prompt += batchAnalysis.tokens.prompt;
        results.totalTokens.completion += batchAnalysis.tokens.completion;
        results.totalTokens.total += batchAnalysis.tokens.total;
        results.estimatedCost += this.calculateCost(batchAnalysis.tokens);

      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);

        for (const content of batch) {
          results.failed++;
          results.errors.push({ contentId: content.id, error: errorMessage });

          // Mark as processed with error to avoid reprocessing
          await this.repository.markContentAsProcessedWithError(content.id, errorMessage);
        }
      }
    }

    console.log(`Processing complete: ${results.processed} processed, ${results.failed} failed, cost: $${results.estimatedCost.toFixed(4)}`);
    return results;
  }

  /**
   * Analyze a batch of content together for efficiency
   */
  private async analyzeBatch(batch: MarketIntelligence[]): Promise<{
    analyses: ContentAnalysis[];
    tokens: { prompt: number; completion: number; total: number };
  }> {
    const batchPrompt = this.createBatchPrompt(batch);

    const response = await aiProvider.getCompletion([
      {
        role: 'system',
        content: 'You are a market research analyst specializing in fintech and budgeting apps. Extract actionable insights from user content. Respond with a JSON array where each object corresponds to the input content in order.'
      },
      { role: 'user', content: batchPrompt }
    ], 'low', 0.3); // Use low reasoning level with Gemini Flash for cost efficiency

    try {
      const analyses = JSON.parse(response.content || '[]');
      return {
        analyses,
        tokens: response.tokens
      };
    } catch {
      // If JSON parsing fails, create basic analyses
      const basicAnalyses = batch.map(() => ({
        summary: 'Failed to parse AI response',
        painPoints: [],
        featureRequests: [],
        competitorMentions: {},
        sentiment: 3
      }));

      return {
        analyses: basicAnalyses,
        tokens: response.tokens
      };
    }
  }

  /**
   * Create a batch prompt for multiple content items
   */
  private createBatchPrompt(batch: MarketIntelligence[]): string {
    const contentItems = batch.map((content, index) => ({
      index,
      type: content.contentType,
      title: content.title,
      content: this.truncateContent(content.rawContent || '', 1500) // Limit content length
    }));

    return `
    Analyze these ${contentItems.length} pieces of content about budgeting/finance apps.

    For each item, extract and provide:
    1. summary: Brief 2-3 sentence summary
    2. painPoints: Array of specific problems/frustrations about budgeting apps
    3. featureRequests: Array of features or improvements users want
    4. competitorMentions: Object with competitor names as keys and context as values
       (Look for: Mint, YNAB, EveryDollar, PocketGuard, Quicken, Personal Capital, Rocket Money)
    5. sentiment: Overall sentiment 1-5 (1=very negative, 5=very positive)

    Content items:
    ${JSON.stringify(contentItems, null, 2)}

    Respond with a JSON array where each object matches the structure above and corresponds to each input item in order.
    Focus on actionable insights for a budgeting app product team.
    `;
  }

  /**
   * Analyze a single content item (fallback for when batch processing fails)
   */
  private async analyzeContent(content: MarketIntelligence): Promise<ContentAnalysis> {
    const prompt = `
    Analyze this ${content.contentType} content about budgeting/finance apps:

    Title: ${content.title}
    Content: ${this.truncateContent(content.rawContent || '', 3000)}

    Extract and provide in JSON format:
    1. summary: Brief 2-3 sentence summary of the main points
    2. painPoints: Array of specific problems/frustrations mentioned about budgeting apps
    3. featureRequests: Array of features or improvements users want
    4. competitorMentions: Object with competitor names as keys and context of mention as values
       (Look for: Mint, YNAB, EveryDollar, PocketGuard, Quicken, Personal Capital, Rocket Money)
    5. sentiment: Overall sentiment score 1-5 (1=very negative, 5=very positive)

    Focus on extracting actionable insights for a budgeting app product team.

    Response format:
    {
      "summary": "...",
      "painPoints": ["point1", "point2"],
      "featureRequests": ["feature1", "feature2"],
      "competitorMentions": {"Mint": "context of mention", "YNAB": "context"},
      "sentiment": 3
    }
    `;

    const response = await aiProvider.getCompletion([
      {
        role: 'system',
        content: 'You are a market research analyst specializing in fintech and budgeting apps. Extract actionable insights from user content.'
      },
      { role: 'user', content: prompt }
    ], 'low', 0.3); // Use low reasoning for cost efficiency

    try {
      return JSON.parse(response.content || '{}');
    } catch {
      // If JSON parsing fails, return a basic analysis
      return {
        summary: response.content?.substring(0, 200) || '',
        painPoints: [],
        featureRequests: [],
        competitorMentions: {},
        sentiment: 3,
      };
    }
  }

  /**
   * Check if content mentions EB App brand
   */
  private isBrandMention(content: MarketIntelligence, _analysis: ContentAnalysis): boolean {
    const brandKeywords = ['eb app', 'ebapp', 'e.b. app', 'eb budget'];
    const contentText = `${content.title} ${content.rawContent}`.toLowerCase();

    return brandKeywords.some(keyword => contentText.includes(keyword));
  }

  /**
   * Process content that mentions the brand
   */
  private async processBrandMention(content: MarketIntelligence, _analysis: ContentAnalysis): Promise<void> {
    const brandAnalysis = await this.analyzeBrandMention(content);

    // Determine urgency based on sentiment and context
    let urgency: 'low' | 'medium' | 'high' | 'urgent' = 'low';
    if (brandAnalysis.sentiment && brandAnalysis.sentiment <= 2) {
      urgency = 'urgent';
    } else if (brandAnalysis.category === 'question') {
      urgency = 'high';
    } else if (brandAnalysis.category === 'comparison') {
      urgency = 'medium';
    }

    // Create brand mention record
    await this.repository.createBrandMention({
      intelligenceId: content.id,
      mentionType: brandAnalysis.category || 'direct',
      sentiment: brandAnalysis.sentiment,
      urgency,
      requiresResponse: urgency === 'urgent' || urgency === 'high',
      responseDrafted: brandAnalysis.suggestedAction
    });
  }

  /**
   * Analyze brand mention for response strategy
   */
  private async analyzeBrandMention(content: MarketIntelligence): Promise<BrandAnalysis> {
    const prompt = `
    Analyze this mention of EB App (or absence of mention in a relevant context):

    Platform: ${content.contentType}
    Title: ${content.title}
    Content: ${this.truncateContent(content.rawContent || '', 2000)}

    Determine:
    1. mentionsEBApp: boolean - Does this directly mention EB App?
    2. sentiment: 1-5 (only if EB App is mentioned)
    3. category: "direct" | "comparison" | "question" | "recommendation"
    4. isOpportunity: boolean - Could we helpfully engage here?
    5. competitorsMentioned: Array of competitor names mentioned
    6. userNeed: What the user is looking for
    7. suggestedAction:
       - If negative mention: Suggested response
       - If question: Answer to provide
       - If opportunity: How to engage helpfully without being spammy
    8. priority: "high" | "medium" | "low"
       - High: Negative review or urgent issue
       - Medium: Question or comparison
       - Low: Positive mention or general discussion

    Response in JSON format.
    `;

    const response = await aiProvider.getCompletion([
      {
        role: 'system',
        content: 'Analyze brand mentions and engagement opportunities for EB App budgeting application.'
      },
      { role: 'user', content: prompt }
    ], 'low', 0.3);

    try {
      return JSON.parse(response.content || '{}');
    } catch {
      return {
        mentionsEBApp: false,
        priority: 'low'
      };
    }
  }

  /**
   * Generate weekly intelligence summary
   */
  async generateWeeklySummary(): Promise<void> {
    const weekStart = new Date();
    weekStart.setDate(weekStart.getDate() - 7);
    weekStart.setHours(0, 0, 0, 0);

    // Call the PostgreSQL function that generates the summary
    await this.repository.generateWeeklySummary(weekStart);

    // Get the generated summary
    const summary = await this.repository.getWeeklySummary(weekStart.toISOString());

    if (summary) {
      // Generate AI recommendations based on the summary
      const recommendations = await this.generateRecommendations(summary);

      // Update summary with AI recommendations
      await this.repository.updateSummaryRecommendations(summary.id, recommendations);
    }
  }

  /**
   * Generate strategic recommendations from weekly summary
   */
  private async generateRecommendations(summary: IntelligenceSummary): Promise<string> {
    const prompt = `
    Based on this weekly market intelligence summary, provide strategic recommendations:

    Top Pain Points:
    ${summary.topPainPoints?.map(p => `- ${p.point} (${p.frequency} mentions)`).join('\n')}

    Top Feature Requests:
    ${summary.topFeatureRequests?.map(f => `- ${f.request} (${f.frequency} mentions)`).join('\n')}

    Competitor Analysis:
    ${Object.entries(summary.competitorAnalysis || {}).map(([name, data]) =>
      `- ${name}: ${data.mentions} mentions, sentiment: ${data.sentiment}`
    ).join('\n')}

    Emerging Trends:
    ${summary.emergingTrends?.join('\n')}

    Provide 3-5 strategic recommendations for the EB App product team.
    Focus on actionable items that address user needs and competitive positioning.
    Format as a numbered list with clear, specific actions.
    `;

    const response = await aiProvider.getCompletion([
      {
        role: 'system',
        content: 'You are a product strategy advisor for EB App, a budgeting application. Provide strategic recommendations based on market intelligence.'
      },
      { role: 'user', content: prompt }
    ], 'medium', 0.7); // Use medium reasoning for strategic insights

    return response.content || '';
  }

  /**
   * Calculate cost based on token usage
   */
  private calculateCost(tokens: { prompt: number; completion: number }): number {
    const inputCost = (tokens.prompt / 1000) * this.COST_PER_1K_INPUT_TOKENS;
    const outputCost = (tokens.completion / 1000) * this.COST_PER_1K_OUTPUT_TOKENS;
    return inputCost + outputCost;
  }

  /**
   * Get current month's processing cost
   */
  async getCurrentMonthCost(): Promise<number> {
    // This would need to be implemented to track actual costs
    // For now, returning estimate based on processing
    const processed = await this.repository.getUnprocessedContent(0);
    const estimatedTokensPerItem = 500;
    const totalTokens = processed.length * estimatedTokensPerItem;
    return this.calculateCost({ prompt: totalTokens * 0.8, completion: totalTokens * 0.2 });
  }

  /**
   * Create batches from content array
   */
  private createBatches<T>(items: T[], batchSize: number): T[][] {
    const batches: T[][] = [];
    for (let i = 0; i < items.length; i += batchSize) {
      batches.push(items.slice(i, i + batchSize));
    }
    return batches;
  }

  /**
   * Truncate content to limit token usage
   */
  private truncateContent(content: string, maxLength: number): string {
    if (content.length <= maxLength) {
      return content;
    }
    return content.substring(0, maxLength) + '... [truncated]';
  }

  /**
   * Process engagement opportunities
   */
  async processEngagementOpportunities(): Promise<{ processed: number; opportunities: number }> {
    const unprocessed = await this.repository.getUnprocessedContent(20);
    let processed = 0;
    let opportunities = 0;

    for (const content of unprocessed) {
      try {
        const analysis = await this.analyzeForEngagement(content);

        if (analysis.isOpportunity) {
          // Mark as engagement opportunity
          await this.repository.createBrandMention({
            intelligenceId: content.id,
            mentionType: 'recommendation',
            urgency: 'medium',
            requiresResponse: false,
            responseDrafted: analysis.suggestedAction
          });
          opportunities++;
        }

        processed++;
      } catch (error) {
        console.error(`Error processing opportunity ${content.id}:`, error);
      }
    }

    return { processed, opportunities };
  }

  /**
   * Analyze content for engagement opportunities
   */
  private async analyzeForEngagement(content: MarketIntelligence): Promise<{
    isOpportunity: boolean;
    suggestedAction?: string;
  }> {
    const indicators = [
      'recommend', 'suggestion', 'what app', 'which app',
      'looking for', 'need help', 'alternatives to', 'better than'
    ];

    const contentText = `${content.title} ${content.rawContent}`.toLowerCase();
    const hasIndicator = indicators.some(indicator => contentText.includes(indicator));

    if (!hasIndicator) {
      return { isOpportunity: false };
    }

    // Use AI to determine if this is a genuine opportunity
    const prompt = `
    Is this a good opportunity to helpfully mention EB App budgeting application?

    Content: ${this.truncateContent(contentText, 1000)}

    Respond with JSON:
    {
      "isOpportunity": boolean,
      "suggestedAction": "How to engage if opportunity" or null
    }

    Only mark as opportunity if the user is genuinely looking for budget app recommendations.
    `;

    const response = await aiProvider.getCompletion([
      { role: 'system', content: 'Identify engagement opportunities for EB App.' },
      { role: 'user', content: prompt }
    ], 'minimal', 0.3);

    try {
      return JSON.parse(response.content || '{}');
    } catch {
      return { isOpportunity: false };
    }
  }
}