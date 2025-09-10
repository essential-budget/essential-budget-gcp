/**
 * Data Connect Service (PostgreSQL Operations)
 * 
 * This service handles all PostgreSQL operations via Firebase Data Connect.
 * Completely separate from Firestore - following separation of concerns.
 * 
 * Features:
 * - Receipt management with full-text search
 * - Smart grocery list generation
 * - Community price tracking (anonymous)
 * - Purchase pattern analysis
 * 
 * NOTE: Data Connect SDK will be generated after PostgreSQL setup.
 * This is a placeholder implementation until then.
 */

// ============================================
// TYPE DEFINITIONS
// ============================================

export interface Receipt {
  id: string;
  userId: string;
  merchant: string;
  transactionDate: Date;
  total: number;
  imageUrl: string;
  ocrText?: string;
  latitude?: number;
  longitude?: number;
  city?: string;
  state?: string;
  zip?: string;
  subtotal?: number;
  tax?: number;
  tip?: number;
  paymentMethod?: string;
  ocrConfidence?: number;
  aiConfidence?: number;
  aiParsedJson?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReceiptData {
  merchant: string;
  transactionDate: Date;
  total: number;
  imageUrl: string;
  ocrText?: string;
  latitude?: number;
  longitude?: number;
  city?: string;
  state?: string;
  zip?: string;
  subtotal?: number;
  tax?: number;
  tip?: number;
  paymentMethod?: string;
  ocrConfidence?: number;
  aiConfidence?: number;
  aiParsedJson?: Record<string, unknown>;
}

export interface SearchOptions {
  startDate?: Date;
  endDate?: Date;
  limit?: number;
  offset?: number;
}

export interface SearchResult {
  receipt: Receipt;
  rank: number;
  headline: string; // Snippet with highlighted search terms
}

export interface GroceryList {
  id: string;
  userId: string;
  name: string;
  items: GroceryItem[];
  createdAt: Date;
  updatedAt: Date;
  completedAt?: Date;
  totalEstimate?: number;
}

export interface GroceryItem {
  id: string;
  productName: string;
  productNormalized: string;
  quantity: number;
  unit?: string;
  estimatedPrice?: number;
  checked: boolean;
  category?: string;
  aiSuggested?: boolean;
  confidenceScore?: number;
}

export interface GroceryListData {
  name: string;
  items: Omit<GroceryItem, 'id'>[];
}

export interface SmartListResult {
  suggestions: GroceryItem[];
  patterns: PurchasePattern[];
  confidenceThreshold: number;
  generatedAt: Date;
}

export interface PurchasePattern {
  productNormalized: string;
  frequency: number;
  averageInterval: number;
  lastPurchased: Date;
  confidenceScore: number;
}

export interface PurchasePatterns {
  patterns: PurchasePattern[];
  totalReceipts: number;
  dateRange: {
    start: Date;
    end: Date;
  };
}

export interface StoreOptimization {
  storeId: string;
  storeName: string;
  estimatedTotal: number;
  availableItems: number;
  totalItems: number;
  savingsAmount: number;
  optimizationScore: number;
}

export interface AnonymousPriceData {
  productNormalized: string;
  price: number;
  unit?: string;
  merchant: string;
  state: string;
  city?: string;
  zipPrefix?: string; // First 3 digits only for privacy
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
}

// ============================================
// DATA CONNECT SERVICE
// ============================================

class DataConnectService {
  private dataConnectSDK: typeof import('../dataconnect-sdk') | null = null;

  constructor() {
    this.initializeDataConnect();
  }

  private async initializeDataConnect() {
    try {
      const sdk = await import('../dataconnect-sdk');
      this.dataConnectSDK = sdk;
      console.log('Data Connect initialized with SDK functions');
    } catch (error) {
      console.error('Failed to initialize Data Connect:', error);
    }
  }


  // ============================================
  // RECEIPT OPERATIONS
  // ============================================

  /**
   * Create a new receipt
   */
  async createReceipt(userId: string, data: ReceiptData): Promise<Receipt> {
    if (!this.dataConnectSDK) {
      throw new Error('Data Connect SDK not initialized');
    }
    
    const result = await this.dataConnectSDK.createReceipt({
      userId,
      merchant: data.merchant,
      transactionDate: data.transactionDate.toISOString().split('T')[0],
      total: data.total,
      imageUrl: data.imageUrl,
      ocrText: data.ocrText || null
    });
    
    return {
      id: result.data.receipt_insert.id,
      userId,
      merchant: data.merchant,
      transactionDate: data.transactionDate,
      total: data.total,
      imageUrl: data.imageUrl,
      ocrText: data.ocrText,
      createdAt: new Date(),
      updatedAt: new Date()
    };
  }

  /**
   * Get a single receipt by ID
   * Includes user verification for security
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async getReceipt(id: string, userId: string): Promise<Receipt | null> {
    // TODO: Implement when query is added to Data Connect schema
    throw new Error('getReceipt not yet implemented - requires Data Connect query');
  }

  /**
   * Get user's receipts with pagination
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async getUserReceipts(userId: string, limit: number = 20, offset: number = 0): Promise<Receipt[]> {
    if (!this.dataConnectSDK) {
      throw new Error('Data Connect SDK not initialized');
    }
    
    const result = await this.dataConnectSDK.getUserReceipts({ userId });
    
    return result.data.receipts.map(r => ({
      id: r.id,
      userId,
      merchant: r.merchant,
      transactionDate: new Date(r.transactionDate),
      total: r.total,
      imageUrl: r.imageUrl,
      createdAt: new Date(),
      updatedAt: new Date()
    }));
  }

  /**
   * Search receipts using PostgreSQL full-text search
   * This is THE KEY FEATURE that requires PostgreSQL
   */
  /* eslint-disable @typescript-eslint/no-unused-vars */
  async searchReceipts(
    userId: string,
    query: string,
    options?: SearchOptions
  ): Promise<SearchResult[]> {
    /* eslint-enable @typescript-eslint/no-unused-vars */
    // TODO: This requires the search_receipts SQL function to be called
    // Will be implemented after SQL migrations are run
    throw new Error('searchReceipts requires PostgreSQL functions - run SQL migrations first');
  }

  /**
   * Update a receipt
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async updateReceipt(id: string, userId: string, updates: Partial<Receipt>): Promise<void> {
    // TODO: Implement when mutation is added to Data Connect schema
    throw new Error('updateReceipt not yet implemented - requires Data Connect mutation');
  }

  /**
   * Delete a receipt
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async deleteReceipt(id: string, userId: string): Promise<void> {
    // TODO: Implement when mutation is added to Data Connect schema
    throw new Error('deleteReceipt not yet implemented - requires Data Connect mutation');
  }

  // ============================================
  // GROCERY LIST OPERATIONS
  // ============================================

  /**
   * Create a new grocery list
   */
  async createGroceryList(userId: string, data: GroceryListData): Promise<GroceryList> {
    if (!this.dataConnectSDK) {
      throw new Error('Data Connect SDK not initialized');
    }
    
    const result = await this.dataConnectSDK.createGroceryList({
      userId,
      name: data.name
    });
    
    return {
      id: result.data.groceryList_insert.id,
      userId,
      name: data.name,
      items: data.items.map((item, index) => ({
        id: `${result.data.groceryList_insert.id}-${index}`,
        ...item,
        checked: false
      })),
      createdAt: new Date(),
      updatedAt: new Date()
    };
  }

  /**
   * Generate smart grocery list using AI and purchase patterns
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async generateSmartList(userId: string, threshold: number = 0.5): Promise<SmartListResult> {
    // TODO: This requires the generate_smart_suggestions SQL function
    // Will be implemented after SQL migrations are run
    throw new Error('generateSmartList requires PostgreSQL functions - run SQL migrations first');
  }

  /**
   * Analyze user's purchase patterns
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async analyzePurchasePatterns(userId: string): Promise<PurchasePatterns> {
    // TODO: This requires the analyze_purchase_patterns SQL function
    // Will be implemented after SQL migrations are run
    throw new Error('analyzePurchasePatterns requires PostgreSQL functions - run SQL migrations first');
  }

  /**
   * Optimize grocery list by store availability and prices
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async optimizeListByStore(listId: string, storeIds: string[]): Promise<StoreOptimization[]> {
    // TODO: Implement when store optimization logic is added
    throw new Error('optimizeListByStore not yet implemented');
  }

  // ============================================
  // COMMUNITY PRICE OPERATIONS
  // ============================================

  /**
   * Submit anonymous price data to community
   * IMPORTANT: No userId is stored in community_prices table for privacy
   */
  async submitCommunityPrice(data: AnonymousPriceData): Promise<void> {
    if (!this.dataConnectSDK) {
      throw new Error('Data Connect SDK not initialized');
    }
    
    await this.dataConnectSDK.submitCommunityPrice({
      productNormalized: data.productNormalized,
      price: data.price,
      merchant: data.merchant,
      state: data.state,
      scannedDate: data.scannedDate.toISOString().split('T')[0]
    });
  }

  /**
   * Get community price data for a product
   * Returns aggregated anonymous price information
   */
  /* eslint-disable @typescript-eslint/no-unused-vars */
  async getCommunityPrices(
    product: string,
    state: string,
    city?: string
  ): Promise<PriceData[]> {
    /* eslint-enable @typescript-eslint/no-unused-vars */
    if (!this.dataConnectSDK) {
      throw new Error('Data Connect SDK not initialized');
    }
    
    const result = await this.dataConnectSDK.getCommunityPrices({
      product,
      state
    });
    
    // Group prices by product and calculate aggregates
    const priceMap = new Map<string, PriceData>();
    
    result.data.communityPrices.forEach(price => {
      const key = price.productNormalized;
      if (!priceMap.has(key)) {
        priceMap.set(key, {
          productNormalized: price.productNormalized,
          avgPrice: price.price,
          minPrice: price.price,
          maxPrice: price.price,
          sampleCount: 1,
          lastUpdated: new Date(price.scannedDate)
        });
      } else {
        const existing = priceMap.get(key)!;
        existing.sampleCount++;
        existing.minPrice = Math.min(existing.minPrice, price.price);
        existing.maxPrice = Math.max(existing.maxPrice, price.price);
        existing.avgPrice = ((existing.avgPrice * (existing.sampleCount - 1)) + price.price) / existing.sampleCount;
        existing.lastUpdated = new Date(Math.max(existing.lastUpdated.getTime(), new Date(price.scannedDate).getTime()));
      }
    });
    
    return Array.from(priceMap.values());
  }

  // ============================================
  // PLACEHOLDER IMPLEMENTATIONS
  // ============================================

  async getPlaceholderData(): Promise<{ message: string; status: string }> {
    return {
      message: 'Data Connect service is ready but PostgreSQL is not yet configured',
      status: 'placeholder'
    };
  }
}

// Export singleton instance
export const dataConnectService = new DataConnectService();