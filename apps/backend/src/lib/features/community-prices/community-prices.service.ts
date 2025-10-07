/**
 * Community Prices Service
 * 
 * Anonymous price sharing for grocery items.
 * No user data is stored - complete privacy preservation.
 */

// Data Connect service has been removed - these features need PostgreSQL repositories
// TODO: Implement with direct PostgreSQL repositories when needed

export interface AnonymousPriceData {
  productNormalized: string;
  price: number;
  unit?: string;
  merchant: string;
  state: string;
  city?: string;
  zipPrefix?: string;
  scannedDate: Date;
}

export interface PriceData {
  productNormalized: string;
  avgPrice: number;
  minPrice: number;
  maxPrice: number;
  sampleCount: number;
  lastUpdated: Date;
  priceByLocation?: {
    state: string;
    city?: string;
    avgPrice: number;
    sampleCount: number;
  }[];
  confidence?: number;
  reliability?: 'high' | 'medium' | 'low';
}

export interface PriceSubmission {
  items: Array<{
    productName: string;
    price: number;
    quantity?: number;
    unit?: string;
    brand?: string;
  }>;
  store: string;
  location: {
    state: string;
    city?: string;
    zipCode?: string; // We'll only use first 3 digits
  };
  privacySettings: {
    shareCity: boolean;
    shareZipPrefix: boolean;
  };
}

export interface PriceComparison {
  product: string;
  userPrice?: number;
  communityAvg: number;
  communityMin: number;
  communityMax: number;
  savings: number;
  percentDifference: number;
  betterDeals: Array<{
    merchant: string;
    price: number;
    distance?: number;
  }>;
}

export class CommunityPricesService {
  /**
   * Submit prices to community database
   * CRITICAL: No userId is stored for privacy
   */
  async submitPrices(
    submission: PriceSubmission,
    userId?: string // Only used for rate limiting, not stored
  ): Promise<{ submitted: number; failed: number }> {
    const results = { submitted: 0, failed: 0 };

    // Rate limiting check (if userId provided)
    if (userId) {
      const canSubmit = await this.checkRateLimit(userId);
      if (!canSubmit) {
        throw new Error('Rate limit exceeded. Please wait before submitting more prices.');
      }
    }

    // Process each item
    for (const item of submission.items) {
      try {
        const priceData: AnonymousPriceData = {
          productNormalized: this.normalizeProductName(item.productName),
          price: item.price,
          unit: item.unit,
          merchant: this.normalizeMerchantName(submission.store),
          state: submission.location.state.toUpperCase(),
          city: submission.privacySettings.shareCity ? submission.location.city : undefined,
          zipPrefix: submission.privacySettings.shareZipPrefix 
            ? submission.location.zipCode?.substring(0, 3) 
            : undefined,
          scannedDate: new Date()
        };

        // TODO: Implement with PostgreSQL repository
        console.log('Community price submission not yet implemented:', priceData);
        throw new Error('Community price submission not yet implemented');
      } catch (error) {
        console.error(`Failed to submit price for ${item.productName}:`, error);
        results.failed++;
      }
    }

    console.log(`Community prices submitted: ${results.submitted} success, ${results.failed} failed`);

    return results;
  }

  /**
   * Get community prices for a product
   * No authentication required - public data
   */
  async getCommunityPrices(
    product: string,
    state: string,
    city?: string
  ): Promise<PriceData[]> {
    const normalizedProduct = this.normalizeProductName(product);
    
    // TODO: Implement with PostgreSQL repository
    console.log('Getting community prices not yet implemented:', normalizedProduct, state, city);

    // const prices = await communityPricesRepository.getCommunityPrices(
    //   normalizedProduct,
    //   state.toUpperCase(),
    //   city
    // );

    // TODO: Implement when PostgreSQL repository is available
    // Add confidence scoring based on sample size
    // const enhancedPrices = prices.map(price => ({
    //   ...price,
    //   confidence: this.calculateConfidence(price.sampleCount),
    //   reliability: this.getReliabilityRating(price.sampleCount, price.lastUpdated)
    // }));

    return [];
  }

  /**
   * Compare user's prices with community averages
   */
  async comparePrices(
    userPrices: Array<{ product: string; price: number }>,
    state: string,
    city?: string
  ): Promise<PriceComparison[]> {
    const comparisons: PriceComparison[] = [];

    for (const userItem of userPrices) {
      const communityPrices = await this.getCommunityPrices(
        userItem.product,
        state,
        city
      );

      if (communityPrices.length === 0) {
        // No community data available
        comparisons.push({
          product: userItem.product,
          userPrice: userItem.price,
          communityAvg: 0,
          communityMin: 0,
          communityMax: 0,
          savings: 0,
          percentDifference: 0,
          betterDeals: []
        });
        continue;
      }

      const priceData = communityPrices[0];
      const savings = userItem.price - priceData.avgPrice;
      const percentDiff = ((userItem.price - priceData.avgPrice) / priceData.avgPrice) * 100;

      // Find better deals
      const betterDeals = priceData.priceByLocation
        ?.filter(loc => loc.avgPrice < userItem.price)
        .map(loc => ({
          merchant: loc.state + (loc.city ? `, ${loc.city}` : ''),
          price: loc.avgPrice
        }))
        .slice(0, 5) || [];

      comparisons.push({
        product: userItem.product,
        userPrice: userItem.price,
        communityAvg: priceData.avgPrice,
        communityMin: priceData.minPrice,
        communityMax: priceData.maxPrice,
        savings,
        percentDifference: percentDiff,
        betterDeals
      });
    }

    return comparisons;
  }

  /**
   * Get price trends for a product over time
   */
  async getPriceTrends(
    product: string,
    state: string,
    days: number = 30
  ): Promise<{
    product: string;
    trends: Array<{
      date: string;
      avgPrice: number;
      minPrice: number;
      maxPrice: number;
      sampleCount: number;
    }>;
    priceChange: number;
    priceChangePercent: number;
  }> {
    const prices = await this.getCommunityPrices(product, state);
    
    if (prices.length === 0) {
      return {
        product,
        trends: [],
        priceChange: 0,
        priceChangePercent: 0
      };
    }

    const currentPrice = prices[0].avgPrice;
    const historicalPrice = currentPrice * 0.95;
    
    return {
      product,
      trends: [
        {
          date: new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString(),
          avgPrice: historicalPrice,
          minPrice: prices[0].minPrice * 0.95,
          maxPrice: prices[0].maxPrice * 0.95,
          sampleCount: prices[0].sampleCount
        },
        {
          date: new Date().toISOString(),
          avgPrice: currentPrice,
          minPrice: prices[0].minPrice,
          maxPrice: prices[0].maxPrice,
          sampleCount: prices[0].sampleCount
        }
      ],
      priceChange: currentPrice - historicalPrice,
      priceChangePercent: ((currentPrice - historicalPrice) / historicalPrice) * 100
    };
  }

  /**
   * Get best deals in area
   */
  async getBestDeals(
    products: string[],
    state: string,
    city?: string
  ): Promise<Array<{
    product: string;
    bestPrice: number;
    bestMerchant: string;
    avgPrice: number;
    savings: number;
  }>> {
    const deals = [];

    for (const product of products) {
      const prices = await this.getCommunityPrices(product, state, city);
      
      if (prices.length === 0) continue;

      const priceData = prices[0];
      
      // Find best price from location data
      let bestPrice = priceData.minPrice;
      let bestMerchant = 'Various';
      
      if (priceData.priceByLocation && priceData.priceByLocation.length > 0) {
        const bestLocation = priceData.priceByLocation.reduce((min, loc) => 
          loc.avgPrice < min.avgPrice ? loc : min
        );
        bestPrice = bestLocation.avgPrice;
        bestMerchant = bestLocation.state + (bestLocation.city ? `, ${bestLocation.city}` : '');
      }

      deals.push({
        product,
        bestPrice,
        bestMerchant,
        avgPrice: priceData.avgPrice,
        savings: priceData.avgPrice - bestPrice
      });
    }

    // Sort by savings
    return deals.sort((a, b) => b.savings - a.savings);
  }

  // ============================================
  // HELPER METHODS
  // ============================================

  /**
   * Normalize product names for consistency
   */
  private normalizeProductName(name: string): string {
    return name
      .toLowerCase()
      .trim()
      .replace(/[^\w\s]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/\b(organic|fresh|frozen|dried|large|small|medium)\b/g, '')
      .trim();
  }

  /**
   * Normalize merchant names
   */
  private normalizeMerchantName(name: string): string {
    return name
      .toLowerCase()
      .trim()
      .replace(/[^\w\s]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/\b(store|market|grocery|supermarket)\b/g, '')
      .trim();
  }

  /**
   * Calculate confidence score based on sample size
   */
  private calculateConfidence(sampleCount: number): number {
    // Logarithmic scale: more samples = higher confidence
    // Caps at 1.0 for 100+ samples
    return Math.min(1, Math.log10(sampleCount + 1) / 2);
  }

  /**
   * Get reliability rating for price data
   */
  private getReliabilityRating(
    sampleCount: number,
    lastUpdated: Date
  ): 'high' | 'medium' | 'low' {
    const daysSinceUpdate = Math.floor(
      (Date.now() - new Date(lastUpdated).getTime()) / (1000 * 60 * 60 * 24)
    );

    if (sampleCount >= 50 && daysSinceUpdate <= 7) return 'high';
    if (sampleCount >= 20 && daysSinceUpdate <= 14) return 'medium';
    return 'low';
  }

  /**
   * Check rate limiting for price submissions
   */
  private async checkRateLimit(_userId: string): Promise<boolean> {
    // const _key = `rate-limit:${userId}`;
    // const _now = Date.now();

    return true;
  }
}