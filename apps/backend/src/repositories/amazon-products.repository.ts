/**
 * Amazon Products Repository
 *
 * Handles queries for curated Amazon affiliate products.
 * Uses PostgreSQL full-text search to match products against user category names.
 *
 * Single Responsibility: Database operations for amazon_products table.
 */

import { BaseRepository, type RepositoryOptions } from './base.repository';

// ====================================================================
// TYPES
// ====================================================================

export interface AmazonProduct {
  id: string;
  asin: string;
  name: string;
  affiliateLink: string;
  imageUrl: string | null;
  rating: number;
  priceCents: number | null;
  categoryName: string;
  commissionPercent: number | null;
  priority: number;
}

export interface MatchedAmazonProduct extends AmazonProduct {
  /** Which user category triggered the match */
  matchedUserCategory: string;
  /** Full-text search relevance score */
  relevanceScore: number;
}

// Database row type (snake_case)
interface AmazonProductRow {
  id: string;
  asin: string;
  name: string;
  affiliate_link: string;
  image_url: string | null;
  rating: string; // DECIMAL comes as string
  price_cents: number | null;
  category_name: string;
  commission_percent: string | null; // DECIMAL comes as string
  priority: number;
  rank?: string; // ts_rank result
}

// ====================================================================
// REPOSITORY CLASS
// ====================================================================

export class AmazonProductsRepository extends BaseRepository<AmazonProduct> {
  /**
   * Transform database row to domain object
   */
  private transformRow(row: AmazonProductRow): AmazonProduct {
    return {
      id: row.id,
      asin: row.asin,
      name: row.name,
      affiliateLink: row.affiliate_link,
      imageUrl: row.image_url,
      rating: parseFloat(row.rating),
      priceCents: row.price_cents,
      categoryName: row.category_name,
      commissionPercent: row.commission_percent
        ? parseFloat(row.commission_percent)
        : null,
      priority: row.priority,
    };
  }

  /**
   * Find products matching a user's category name using full-text search
   *
   * Uses plainto_tsquery for natural language matching.
   * This handles user input like "Pet Food" or "Dog Stuff".
   *
   * @param categoryName - User's category name (e.g., "Pet Food", "Dog Stuff")
   * @param limit - Max products to return per category
   * @returns Products sorted by relevance score and priority
   */
  async findByCategory(
    categoryName: string,
    limit: number = 5,
  ): Promise<MatchedAmazonProduct[]> {
    // Skip empty or very short category names
    if (!categoryName || categoryName.trim().length < 2) {
      return [];
    }

    const rows = await this.sqlClient<AmazonProductRow[]>`
      SELECT
        id,
        asin,
        name,
        affiliate_link,
        image_url,
        rating,
        price_cents,
        category_name,
        commission_percent,
        priority,
        ts_rank(category_keywords, plainto_tsquery('english', ${categoryName})) as rank
      FROM amazon_products
      WHERE enabled = true
        AND category_keywords @@ plainto_tsquery('english', ${categoryName})
      ORDER BY rank DESC, priority DESC, rating DESC
      LIMIT ${limit}
    `;

    return rows.map((row) => ({
      ...this.transformRow(row),
      matchedUserCategory: categoryName,
      relevanceScore: row.rank ? parseFloat(row.rank) : 0,
    }));
  }

  /**
   * Find products for multiple categories at once
   * Deduplicates products that match multiple categories
   *
   * @param categoryNames - Array of user category names
   * @param limitPerCategory - Max products per category
   * @param totalLimit - Max total products to return
   */
  async findByCategories(
    categoryNames: string[],
    limitPerCategory: number = 3,
    totalLimit: number = 10,
  ): Promise<MatchedAmazonProduct[]> {
    if (categoryNames.length === 0) return [];

    const allMatches: MatchedAmazonProduct[] = [];
    const seenAsins = new Set<string>();

    for (const categoryName of categoryNames) {
      const matches = await this.findByCategory(categoryName, limitPerCategory);

      for (const match of matches) {
        if (!seenAsins.has(match.asin)) {
          seenAsins.add(match.asin);
          allMatches.push(match);
        }
      }

      if (allMatches.length >= totalLimit) break;
    }

    // Sort by relevance score, then priority
    return allMatches
      .sort(
        (a, b) =>
          b.relevanceScore - a.relevanceScore || b.priority - a.priority,
      )
      .slice(0, totalLimit);
  }

  /**
   * Find products using AI-generated search terms
   *
   * Similar to findByCategories but optimized for AI-generated terms.
   * Uses the same full-text search matching.
   *
   * @param searchTerms - AI-generated search terms (e.g., ["dog treats", "pet toys"])
   * @param limitPerTerm - Max products per search term (default 2)
   * @param totalLimit - Max total products to return (default 10)
   */
  async findBySearchTerms(
    searchTerms: string[],
    limitPerTerm: number = 2,
    totalLimit: number = 10,
  ): Promise<MatchedAmazonProduct[]> {
    if (searchTerms.length === 0) return [];

    const allMatches: MatchedAmazonProduct[] = [];
    const seenAsins = new Set<string>();

    for (const term of searchTerms) {
      // Skip empty or very short terms
      if (!term || term.trim().length < 2) continue;

      const matches = await this.findByCategory(term.trim(), limitPerTerm);

      for (const match of matches) {
        if (!seenAsins.has(match.asin)) {
          seenAsins.add(match.asin);
          allMatches.push({
            ...match,
            matchedUserCategory: term, // Store which AI term matched
          });
        }
      }

      if (allMatches.length >= totalLimit) break;
    }

    // Sort by relevance score, then priority
    return allMatches
      .sort(
        (a, b) =>
          b.relevanceScore - a.relevanceScore || b.priority - a.priority,
      )
      .slice(0, totalLimit);
  }

  /**
   * Get all enabled products (for admin/debugging)
   */
  async findAll(): Promise<AmazonProduct[]> {
    const rows = await this.sqlClient<AmazonProductRow[]>`
      SELECT
        id, asin, name, affiliate_link, image_url, rating,
        price_cents, category_name, commission_percent, priority
      FROM amazon_products
      WHERE enabled = true
      ORDER BY category_name, priority DESC
    `;

    return rows.map((row) => this.transformRow(row));
  }

  /**
   * Get products by category name (exact match for admin)
   */
  async findByCategoryName(categoryName: string): Promise<AmazonProduct[]> {
    const rows = await this.sqlClient<AmazonProductRow[]>`
      SELECT
        id, asin, name, affiliate_link, image_url, rating,
        price_cents, category_name, commission_percent, priority
      FROM amazon_products
      WHERE enabled = true AND category_name = ${categoryName}
      ORDER BY priority DESC, rating DESC
    `;

    return rows.map((row) => this.transformRow(row));
  }

  /**
   * Count products by category (for admin dashboard)
   */
  async countByCategory(): Promise<
    Array<{ categoryName: string; count: number }>
  > {
    const rows = await this.sqlClient<
      Array<{ category_name: string; count: string }>
    >`
      SELECT category_name, COUNT(*) as count
      FROM amazon_products
      WHERE enabled = true
      GROUP BY category_name
      ORDER BY count DESC
    `;

    return rows.map((row) => ({
      categoryName: row.category_name,
      count: parseInt(row.count, 10),
    }));
  }
}

// ====================================================================
// FACTORY FUNCTION
// ====================================================================

export function createAmazonProductsRepository(
  options?: RepositoryOptions,
): AmazonProductsRepository {
  return new AmazonProductsRepository(options);
}
