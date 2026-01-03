/**
 * Affiliates Repository
 *
 * Handles database operations for affiliate programs.
 * Single Responsibility: CRUD operations for affiliates table.
 */

import type { Sql } from 'postgres';
import type { OfferResult } from '../services/offer-analyzer.service';

// Database row type (matches affiliates table schema)
interface AffiliatesRow {
  id: string;
  affiliate_id: string;
  name: string;
  partner: string;
  category: string;
  tier: number;
  commission_amount: number;
  commission_type: string;
  recurring_months: number | null;
  networks: string[];
  affiliate_link: string;
  cookie_duration_days: number;
  min_mau: number;
  difficulty: string;
  approval_time_days: string;
  trigger_config: unknown; // JSONB
  description: string;
  message_template: string;
  ui_priority: number;
  enabled: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface AffiliateWithDetails
  extends Omit<AffiliatesRow, 'trigger_config'> {
  trigger_config: TriggerConfig;
}

export interface TriggerConfig {
  type: string;
  rules: Record<string, unknown>;
  aiPrompt: string;
}

export interface FindAffiliatesOptions {
  tier?: number;
  category?: string;
  enabled?: boolean;
  minMauThreshold?: number;
}

export class AffiliatesRepository {
  constructor(private sqlClient: Sql) {}

  /**
   * Find all enabled affiliates for a given tier and user's MAU
   */
  async findByTier(tier: number = 0): Promise<AffiliateWithDetails[]> {
    // row-security-ignore: System operation - affiliates table is public catalog data
    const affiliates = await this.sqlClient<AffiliatesRow[]>`
      SELECT *
      FROM affiliates
      WHERE tier <= ${tier}
        AND enabled = true
      ORDER BY ui_priority ASC, commission_amount DESC
    `;

    return affiliates.map(this.mapToAffiliate);
  }

  /**
   * Find all enabled affiliates (for Gemini context caching)
   */
  async findAllEnabled(): Promise<AffiliateWithDetails[]> {
    // row-security-ignore: System operation - affiliates table is public catalog data
    const affiliates = await this.sqlClient<AffiliatesRow[]>`
      SELECT *
      FROM affiliates
      WHERE enabled = true
      ORDER BY ui_priority ASC, commission_amount DESC
    `;

    return affiliates.map(this.mapToAffiliate);
  }

  /**
   * Find affiliate by ID
   */
  async findById(affiliateId: string): Promise<AffiliateWithDetails | null> {
    // row-security-ignore: System operation - affiliates table is public catalog data
    const [affiliate] = await this.sqlClient<AffiliatesRow[]>`
      SELECT *
      FROM affiliates
      WHERE affiliate_id = ${affiliateId}
    `;

    return affiliate ? this.mapToAffiliate(affiliate) : null;
  }

  /**
   * Find affiliates by category
   */
  async findByCategory(
    category: string,
    enabled: boolean = true,
  ): Promise<AffiliateWithDetails[]> {
    // row-security-ignore: System operation - affiliates table is public catalog data
    const affiliates = await this.sqlClient<AffiliatesRow[]>`
      SELECT *
      FROM affiliates
      WHERE category = ${category}
        AND enabled = ${enabled}
      ORDER BY commission_amount DESC
    `;

    return affiliates.map(this.mapToAffiliate);
  }

  /**
   * Find affiliates by multiple filters
   */
  async find(options: FindAffiliatesOptions): Promise<AffiliateWithDetails[]> {
    // Build dynamic query conditions
    const conditions: Array<ReturnType<Sql['unsafe']>> = [];

    if (options.tier !== undefined) {
      conditions.push(this.sqlClient`tier <= ${options.tier}`);
    }

    if (options.category) {
      conditions.push(this.sqlClient`category = ${options.category}`);
    }

    if (options.enabled !== undefined) {
      conditions.push(this.sqlClient`enabled = ${options.enabled}`);
    }

    if (options.minMauThreshold !== undefined) {
      conditions.push(this.sqlClient`min_mau <= ${options.minMauThreshold}`);
    }

    // If no conditions, return all enabled
    if (conditions.length === 0) {
      return this.findAllEnabled();
    }

    // Build WHERE clause by joining conditions with AND
    const whereClause = conditions.reduce((acc, cond, i) => {
      return i === 0 ? cond : this.sqlClient`${acc} AND ${cond}`;
    });

    // row-security-ignore: System operation - affiliates table is public catalog data
    const affiliates = await this.sqlClient<AffiliatesRow[]>`
      SELECT *
      FROM affiliates
      WHERE ${whereClause}
      ORDER BY ui_priority ASC, commission_amount DESC
    `;

    return affiliates.map(this.mapToAffiliate);
  }

  /**
   * Get total count by tier
   */
  async countByTier(): Promise<Array<{ tier: number; count: number }>> {
    // row-security-ignore: System operation - affiliates table is public catalog data
    return await this.sqlClient<Array<{ tier: number; count: number }>>`
      SELECT tier, COUNT(*) as count
      FROM affiliates
      WHERE enabled = true
      GROUP BY tier
      ORDER BY tier ASC
    `;
  }

  /**
   * Get total count of enabled affiliates
   */
  async countAll(): Promise<number> {
    // row-security-ignore: System operation - affiliates table is public catalog data
    const [{ total }] = await this.sqlClient<[{ total: number }]>`
      SELECT COUNT(*) as total
      FROM affiliates
      WHERE enabled = true
    `;
    return total;
  }

  /**
   * Get count by category
   */
  async countByCategory(): Promise<Array<{ category: string; count: number }>> {
    // row-security-ignore: System operation - affiliates table is public catalog data
    return await this.sqlClient<Array<{ category: string; count: number }>>`
      SELECT category, COUNT(*) as count
      FROM affiliates
      WHERE enabled = true
      GROUP BY category
      ORDER BY count DESC
    `;
  }

  /**
   * Update affiliate enabled status
   */
  async updateEnabled(affiliateId: string, enabled: boolean): Promise<void> {
    // row-security-ignore: Admin operation - affiliate management
    await this.sqlClient`
      UPDATE affiliates
      SET enabled = ${enabled},
          updated_at = NOW()
      WHERE affiliate_id = ${affiliateId}
    `;
  }

  /**
   * Update affiliate commission
   */
  async updateCommission(
    affiliateId: string,
    commissionAmount: number,
    commissionType: string,
    recurringMonths: number | null,
  ): Promise<void> {
    // row-security-ignore: Admin operation - affiliate management
    await this.sqlClient`
      UPDATE affiliates
      SET commission_amount = ${commissionAmount},
          commission_type = ${commissionType},
          recurring_months = ${recurringMonths},
          updated_at = NOW()
      WHERE affiliate_id = ${affiliateId}
    `;
  }

  /**
   * Update affiliate UI priority
   */
  async updateUiPriority(
    affiliateId: string,
    uiPriority: number,
  ): Promise<void> {
    // row-security-ignore: Admin operation - affiliate management
    await this.sqlClient`
      UPDATE affiliates
      SET ui_priority = ${uiPriority},
          updated_at = NOW()
      WHERE affiliate_id = ${affiliateId}
    `;
  }

  /**
   * Format affiliates for Gemini AI context (structured for prompt)
   */
  formatForAiContext(affiliates: AffiliateWithDetails[]): string {
    const formatted = affiliates.map((affiliate, index) => {
      const commission = (affiliate.commission_amount / 100).toFixed(2);
      const recurring =
        affiliate.commission_type === 'recurring'
          ? ` (recurring ${
              affiliate.recurring_months
                ? affiliate.recurring_months + ' months'
                : 'lifetime'
            })`
          : '';

      return `
${index + 1}. ${affiliate.name}
   - ID: "${affiliate.affiliate_id}"
   - Category: ${affiliate.category}
   - Commission: $${commission}${recurring}
   - Trigger Type: ${affiliate.trigger_config.type}
   - Detection Rules: ${JSON.stringify(affiliate.trigger_config.rules)}
   - AI Prompt: ${affiliate.trigger_config.aiPrompt}
   - Message Template: "${affiliate.message_template}"
   - UI Priority: ${affiliate.ui_priority}
`.trim();
    });

    return formatted.join('\n\n');
  }

  /**
   * Get formatted JSON for UI (client-side rendering)
   */
  formatForUi(affiliates: AffiliateWithDetails[]): Array<{
    id: string;
    name: string;
    partner: string;
    category: string;
    description: string;
    commission: {
      amount: number;
      type: string;
      recurringMonths: number | null;
    };
    messageTemplate: string;
    affiliateLink: string;
    uiPriority: number;
  }> {
    return affiliates.map((affiliate) => ({
      id: affiliate.affiliate_id,
      name: affiliate.name,
      partner: affiliate.partner,
      category: affiliate.category,
      description: affiliate.description,
      commission: {
        amount: affiliate.commission_amount,
        type: affiliate.commission_type,
        recurringMonths: affiliate.recurring_months,
      },
      messageTemplate: affiliate.message_template,
      affiliateLink: affiliate.affiliate_link,
      uiPriority: affiliate.ui_priority,
    }));
  }

  /**
   * Convert AffiliateWithDetails to OfferResult format
   * This ensures consistent API response structure whether offers
   * come from deterministic matching or AI enhancement
   */
  toOfferResult(affiliate: AffiliateWithDetails): OfferResult {
    return {
      id: affiliate.affiliate_id,
      triggered: true,
      confidence: 0.85, // Default confidence for deterministic matches
      commission: affiliate.commission_amount,
      purposeCategory: affiliate.category,
      savings: 0, // Will be calculated based on specific offer type
      savingsCalc: affiliate.description,
      timeframe: 'annual',
      reason: affiliate.description,
      message: affiliate.message_template,
      dataPoints: {
        name: affiliate.name,
        category: affiliate.category,
        affiliateLink: affiliate.affiliate_link,
        partner: affiliate.partner,
        tier: affiliate.tier,
        commissionType: affiliate.commission_type,
        recurringMonths: affiliate.recurring_months,
        networks: affiliate.networks,
        cookieDurationDays: affiliate.cookie_duration_days,
        difficulty: affiliate.difficulty,
      },
    };
  }

  /**
   * Map database row to typed affiliate object
   */
  private mapToAffiliate(row: AffiliatesRow): AffiliateWithDetails {
    return {
      ...row,
      trigger_config: row.trigger_config as TriggerConfig,
    };
  }
}
