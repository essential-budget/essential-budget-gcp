/**
 * Amazon Categories Repository
 *
 * Handles queries for Amazon category affiliate links.
 * Uses PostgreSQL full-text search to match categories against user budget categories.
 *
 * Single Responsibility: Database operations for amazon_categories table.
 */

import { BaseRepository, type RepositoryOptions } from './base.repository';

// ====================================================================
// TYPES
// ====================================================================

export interface AmazonCategory {
  id: string;
  name: string;
  affiliateLink: string;
  iconName: string | null;
  priority: number;
}

export interface MatchedAmazonCategory extends AmazonCategory {
  /** Which user category triggered the match */
  matchedUserCategory: string;
  /** Full-text search relevance score */
  relevanceScore: number;
}

// Database row type (snake_case)
interface AmazonCategoryRow {
  id: string;
  name: string;
  affiliate_link: string;
  icon_name: string | null;
  priority: number;
  rank?: string;
}

// ====================================================================
// REPOSITORY CLASS
// ====================================================================

export class AmazonCategoriesRepository extends BaseRepository<AmazonCategory> {
  /**
   * Transform database row to domain object
   */
  private transformRow(row: AmazonCategoryRow): AmazonCategory {
    return {
      id: row.id,
      name: row.name,
      affiliateLink: row.affiliate_link,
      iconName: row.icon_name,
      priority: row.priority,
    };
  }

  /**
   * Find categories matching a user's category name using full-text search
   */
  async findByCategory(
    categoryName: string,
    limit: number = 3,
  ): Promise<MatchedAmazonCategory[]> {
    if (!categoryName || categoryName.trim().length < 2) {
      return [];
    }

    const rows = await this.sqlClient<AmazonCategoryRow[]>`
      SELECT
        id,
        name,
        affiliate_link,
        icon_name,
        priority,
        ts_rank(category_keywords, plainto_tsquery('english', ${categoryName})) as rank
      FROM amazon_categories
      WHERE enabled = true
        AND category_keywords @@ plainto_tsquery('english', ${categoryName})
      ORDER BY rank DESC, priority DESC
      LIMIT ${limit}
    `;

    return rows.map((row) => ({
      ...this.transformRow(row),
      matchedUserCategory: categoryName,
      relevanceScore: row.rank ? parseFloat(row.rank) : 0,
    }));
  }

  /**
   * Find categories for multiple user category names at once
   * Deduplicates categories that match multiple user categories
   */
  async findByCategories(
    categoryNames: string[],
    limitPerCategory: number = 2,
    totalLimit: number = 6,
  ): Promise<MatchedAmazonCategory[]> {
    if (categoryNames.length === 0) return [];

    const allMatches: MatchedAmazonCategory[] = [];
    const seenIds = new Set<string>();

    for (const categoryName of categoryNames) {
      const matches = await this.findByCategory(categoryName, limitPerCategory);

      for (const match of matches) {
        if (!seenIds.has(match.id)) {
          seenIds.add(match.id);
          allMatches.push(match);
        }
      }

      if (allMatches.length >= totalLimit) break;
    }

    return allMatches
      .sort(
        (a, b) =>
          b.relevanceScore - a.relevanceScore || b.priority - a.priority,
      )
      .slice(0, totalLimit);
  }

  /**
   * Find categories using weighted search terms
   * Combines relevance scores with term weights for better ranking
   */
  async findByWeightedTerms(
    terms: Array<{ term: string; weight: number }>,
    totalLimit: number = 6,
  ): Promise<MatchedAmazonCategory[]> {
    if (terms.length === 0) return [];

    // Map to accumulate scores per category
    const categoryScores = new Map<
      string,
      {
        category: MatchedAmazonCategory;
        totalScore: number;
        matchedTerms: string[];
      }
    >();

    for (const { term, weight } of terms) {
      if (!term || term.trim().length < 2) continue;

      const rows = await this.sqlClient<AmazonCategoryRow[]>`
        SELECT
          id,
          name,
          affiliate_link,
          icon_name,
          priority,
          ts_rank(category_keywords, plainto_tsquery('english', ${term})) as rank
        FROM amazon_categories
        WHERE enabled = true
          AND category_keywords @@ plainto_tsquery('english', ${term})
        ORDER BY rank DESC
        LIMIT 3
      `;

      for (const row of rows) {
        const relevanceScore = row.rank ? parseFloat(row.rank) : 0;
        // Combined score: relevance * term weight * priority factor
        const score = relevanceScore * weight * (1 + row.priority / 100);

        const existing = categoryScores.get(row.id);
        if (existing) {
          // Category matched multiple terms - boost score
          existing.totalScore += score;
          existing.matchedTerms.push(term);
        } else {
          categoryScores.set(row.id, {
            category: {
              ...this.transformRow(row),
              matchedUserCategory: term,
              relevanceScore,
            },
            totalScore: score,
            matchedTerms: [term],
          });
        }
      }
    }

    // Convert to array, sort by total score, take top N
    return Array.from(categoryScores.values())
      .sort((a, b) => b.totalScore - a.totalScore)
      .slice(0, totalLimit)
      .map(({ category, matchedTerms }) => ({
        ...category,
        matchedUserCategory: matchedTerms.join(', '),
      }));
  }

  /**
   * Get all enabled categories (for admin/debugging)
   */
  async findAll(): Promise<AmazonCategory[]> {
    const rows = await this.sqlClient<AmazonCategoryRow[]>`
      SELECT id, name, affiliate_link, icon_name, priority
      FROM amazon_categories
      WHERE enabled = true
      ORDER BY priority DESC, name
    `;

    return rows.map((row) => this.transformRow(row));
  }
}

// ====================================================================
// FACTORY FUNCTION
// ====================================================================

export function createAmazonCategoriesRepository(
  options?: RepositoryOptions,
): AmazonCategoriesRepository {
  return new AmazonCategoriesRepository(options);
}
