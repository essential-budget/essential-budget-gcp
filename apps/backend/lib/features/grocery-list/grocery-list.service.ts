/**
 * Smart Grocery List Service
 * 
 * Leverages PostgreSQL for pattern analysis and smart list generation.
 * Uses AI to predict what users need based on purchase history.
 */

import { dataConnectService } from '../../services/dataconnect.service';
import type { 
  GroceryList,
  GroceryListData,
  GroceryItem,
  SmartListResult,
  PurchasePatterns,
  StoreOptimization
} from '../../services/dataconnect.service';

export class GroceryListService {
  private userId: string;

  constructor(userId: string) {
    this.userId = userId;
  }

  /**
   * Create a new grocery list
   */
  async createGroceryList(data: GroceryListData): Promise<GroceryList> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    // Normalize product names for better matching
    const normalizedItems = data.items.map(item => ({
      ...item,
      productNormalized: this.normalizeProductName(item.productName)
    }));

    const listData: GroceryListData = {
      ...data,
      items: normalizedItems
    };

    const list = await dataConnectService.createGroceryList(this.userId, listData);

    console.log(`Grocery list created: ${list.id} with ${list.items.length} items`);

    return list;
  }

  /**
   * Generate a smart grocery list using AI and purchase patterns
   * 
   * This analyzes:
   * - Purchase frequency patterns
   * - Time since last purchase
   * - Seasonal patterns
   * - User preferences
   */
  async generateSmartList(confidenceThreshold: number = 0.7): Promise<SmartListResult> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    if (confidenceThreshold < 0 || confidenceThreshold > 1) {
      throw new Error('Confidence threshold must be between 0 and 1');
    }

    const smartList = await dataConnectService.generateSmartList(
      this.userId,
      confidenceThreshold
    );

    // Enhance suggestions with category grouping
    const enhancedSuggestions = this.groupItemsByCategory(smartList.suggestions);

    console.log(`Smart list generated with ${smartList.suggestions.length} suggestions`);

    return {
      ...smartList,
      suggestions: enhancedSuggestions
    };
  }

  /**
   * Analyze user's purchase patterns
   */
  async analyzePurchasePatterns(): Promise<PurchasePatterns> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    const patterns = await dataConnectService.analyzePurchasePatterns(this.userId);

    // Add insights to patterns
    const enhancedPatterns: PurchasePatterns = {
      ...patterns,
      patterns: patterns.patterns.map(pattern => ({
        ...pattern,
        // Add repurchase recommendation
        shouldRepurchase: this.shouldRepurchase(
          pattern.lastPurchased,
          pattern.averageInterval
        )
      }))
    };

    console.log(`Analyzed ${patterns.patterns.length} purchase patterns`);

    return enhancedPatterns;
  }

  /**
   * Optimize grocery list by store availability and prices
   * 
   * Finds the best store(s) to shop at based on:
   * - Item availability
   * - Total cost
   * - Distance (if location provided)
   */
  async optimizeListByStore(
    listId: string,
    storeIds: string[]
  ): Promise<StoreOptimization[]> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    if (!storeIds.length) {
      throw new Error('At least one store ID required');
    }

    const optimizations = await dataConnectService.optimizeListByStore(
      listId,
      storeIds
    );

    // Sort by optimization score
    const sorted = optimizations.sort((a, b) => 
      b.optimizationScore - a.optimizationScore
    );

    console.log(`List optimized across ${storeIds.length} stores`);

    return sorted;
  }

  /**
   * Create a smart list from receipt history
   * 
   * Generates a list of frequently purchased items that are likely
   * needed based on purchase intervals
   */
  async createListFromHistory(
    _daysToAnalyze: number = 90,
    minFrequency: number = 2
  ): Promise<GroceryList> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    // Get purchase patterns
    const patterns = await this.analyzePurchasePatterns();

    // Filter patterns based on criteria
    const itemsNeeded = patterns.patterns
      .filter(pattern => {
        // Must have been purchased at least minFrequency times
        if (pattern.frequency < minFrequency) return false;

        // Check if it's time to repurchase
        return this.shouldRepurchase(
          pattern.lastPurchased,
          pattern.averageInterval
        );
      })
      .map(pattern => ({
        productName: pattern.productNormalized,
        productNormalized: pattern.productNormalized,
        quantity: 1, // Default quantity
        estimatedPrice: pattern.confidenceScore * 10, // Placeholder
        category: this.inferCategory(pattern.productNormalized),
        checked: false,
        aiSuggested: true,
        confidenceScore: pattern.confidenceScore
      }));

    // Create the list
    const listData: GroceryListData = {
      name: `Smart List - ${new Date().toLocaleDateString()}`,
      items: itemsNeeded
    };

    const list = await this.createGroceryList(listData);

    console.log(`Created smart list with ${itemsNeeded.length} items from history`);

    return list;
  }

  /**
   * Get personalized product recommendations
   */
  async getProductRecommendations(
    currentList: string[],
    maxRecommendations: number = 10
  ): Promise<GroceryItem[]> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    // Get purchase patterns
    const patterns = await this.analyzePurchasePatterns();

    // Find frequently bought together items
    const recommendations: GroceryItem[] = [];
    const currentNormalized = currentList.map(item => 
      this.normalizeProductName(item)
    );

    patterns.patterns.forEach(pattern => {
      // Skip if already in list
      if (currentNormalized.includes(pattern.productNormalized)) {
        return;
      }

      // Check if this item is frequently bought with current list items
      // (This would need more sophisticated association analysis in production)
      if (pattern.confidenceScore > 0.6) {
        recommendations.push({
          id: `rec-${pattern.productNormalized}`,
          productName: pattern.productNormalized,
          productNormalized: pattern.productNormalized,
          quantity: 1,
          checked: false,
          category: this.inferCategory(pattern.productNormalized),
          aiSuggested: true,
          confidenceScore: pattern.confidenceScore
        });
      }
    });

    // Sort by confidence and limit
    return recommendations
      .sort((a, b) => (b.confidenceScore || 0) - (a.confidenceScore || 0))
      .slice(0, maxRecommendations);
  }

  async shareList(_listId: string, _email: string): Promise<void> {
    throw new Error('List sharing not yet implemented - single user architecture');
  }

  // ============================================
  // HELPER METHODS
  // ============================================

  /**
   * Normalize product names for better matching
   */
  private normalizeProductName(name: string): string {
    return name
      .toLowerCase()
      .trim()
      .replace(/[^\w\s]/g, '') // Remove special characters
      .replace(/\s+/g, ' ') // Normalize whitespace
      .replace(/\b(organic|fresh|frozen|dried)\b/g, '') // Remove modifiers
      .trim();
  }

  /**
   * Group items by category for better organization
   */
  private groupItemsByCategory(items: GroceryItem[]): GroceryItem[] {
    const categoryOrder = [
      'produce',
      'dairy',
      'meat',
      'bakery',
      'frozen',
      'pantry',
      'beverages',
      'snacks',
      'household',
      'other'
    ];

    return items.sort((a, b) => {
      const aIndex = categoryOrder.indexOf(a.category || 'other');
      const bIndex = categoryOrder.indexOf(b.category || 'other');
      return aIndex - bIndex;
    });
  }

  /**
   * Determine if an item should be repurchased based on patterns
   */
  private shouldRepurchase(lastPurchased: Date, averageInterval: number): boolean {
    const daysSinceLastPurchase = Math.floor(
      (Date.now() - new Date(lastPurchased).getTime()) / (1000 * 60 * 60 * 24)
    );

    // Suggest repurchase if we're within 20% of the average interval
    const threshold = averageInterval * 0.8;
    return daysSinceLastPurchase >= threshold;
  }

  /**
   * Infer product category from name
   */
  private inferCategory(productName: string): string {
    const normalized = productName.toLowerCase();

    const categoryMap: Record<string, string[]> = {
      produce: ['apple', 'banana', 'orange', 'tomato', 'lettuce', 'carrot', 'potato'],
      dairy: ['milk', 'cheese', 'yogurt', 'butter', 'cream', 'eggs'],
      meat: ['chicken', 'beef', 'pork', 'turkey', 'bacon', 'sausage'],
      bakery: ['bread', 'bagel', 'muffin', 'croissant', 'cake'],
      frozen: ['ice cream', 'frozen', 'pizza'],
      beverages: ['soda', 'juice', 'water', 'coffee', 'tea'],
      snacks: ['chips', 'cookies', 'crackers', 'nuts'],
      household: ['paper', 'soap', 'detergent', 'cleaner']
    };

    for (const [category, keywords] of Object.entries(categoryMap)) {
      if (keywords.some(keyword => normalized.includes(keyword))) {
        return category;
      }
    }

    return 'pantry'; // Default category
  }
}