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
// DATA CONNECT CLIENT INTERFACE
// ============================================

/**
 * Interface for the Data Connect client that will be generated
 * after Firebase Data Connect setup with PostgreSQL
 */
interface DataConnectClient {
  // Receipt operations
  createReceipt: (userId: string, data: ReceiptData) => Promise<Receipt>;
  getReceipt: (id: string, userId: string) => Promise<Receipt | null>;
  getUserReceipts: (userId: string, limit: number, offset: number) => Promise<Receipt[]>;
  searchReceipts: (userId: string, query: string, options?: SearchOptions) => Promise<SearchResult[]>;
  updateReceipt: (id: string, userId: string, updates: Partial<Receipt>) => Promise<void>;
  deleteReceipt: (id: string, userId: string) => Promise<void>;
  
  // Grocery list operations
  createGroceryList: (userId: string, data: GroceryListData) => Promise<GroceryList>;
  generateSmartList: (userId: string, threshold: number) => Promise<SmartListResult>;
  analyzePurchasePatterns: (userId: string) => Promise<PurchasePatterns>;
  optimizeListByStore: (listId: string, storeIds: string[]) => Promise<StoreOptimization[]>;
  
  // Community prices
  submitCommunityPrice: (data: AnonymousPriceData) => Promise<void>;
  getCommunityPrices: (product: string, state: string, city?: string) => Promise<PriceData[]>;
}

// ============================================
// DATA CONNECT SERVICE
// ============================================

class DataConnectService {
  private dataConnectClient: DataConnectClient | null = null;

  constructor() {
    this.initializeDataConnect();
  }

  private async initializeDataConnect() {
    // TODO: Initialize Data Connect client after PostgreSQL setup
    // This will be replaced with:
    // import { getDataConnect } from '../dataconnect-sdk';
    // this.dataConnectClient = getDataConnect();
    
    console.log('Data Connect will be initialized after PostgreSQL deployment');
  }

  private ensureClient(): DataConnectClient {
    if (!this.dataConnectClient) {
      throw new Error('Data Connect not initialized. PostgreSQL setup required.');
    }
    return this.dataConnectClient;
  }

  // ============================================
  // RECEIPT OPERATIONS
  // ============================================

  /**
   * Create a new receipt
   */
  async createReceipt(userId: string, data: ReceiptData): Promise<Receipt> {
    const client = this.ensureClient();
    return await client.createReceipt(userId, data);
  }

  /**
   * Get a single receipt by ID
   * Includes user verification for security
   */
  async getReceipt(id: string, userId: string): Promise<Receipt | null> {
    const client = this.ensureClient();
    return await client.getReceipt(id, userId);
  }

  /**
   * Get user's receipts with pagination
   */
  async getUserReceipts(userId: string, limit: number = 20, offset: number = 0): Promise<Receipt[]> {
    const client = this.ensureClient();
    return await client.getUserReceipts(userId, limit, offset);
  }

  /**
   * Search receipts using PostgreSQL full-text search
   * This is THE KEY FEATURE that requires PostgreSQL
   */
  async searchReceipts(
    userId: string,
    query: string,
    options?: SearchOptions
  ): Promise<SearchResult[]> {
    const client = this.ensureClient();
    return await client.searchReceipts(userId, query, options);
  }

  /**
   * Update a receipt
   */
  async updateReceipt(id: string, userId: string, updates: Partial<Receipt>): Promise<void> {
    const client = this.ensureClient();
    await client.updateReceipt(id, userId, updates);
  }

  /**
   * Delete a receipt
   */
  async deleteReceipt(id: string, userId: string): Promise<void> {
    const client = this.ensureClient();
    await client.deleteReceipt(id, userId);
  }

  // ============================================
  // GROCERY LIST OPERATIONS
  // ============================================

  /**
   * Create a new grocery list
   */
  async createGroceryList(userId: string, data: GroceryListData): Promise<GroceryList> {
    const client = this.ensureClient();
    return await client.createGroceryList(userId, data);
  }

  /**
   * Generate smart grocery list using AI and purchase patterns
   */
  async generateSmartList(userId: string, threshold: number = 0.5): Promise<SmartListResult> {
    const client = this.ensureClient();
    return await client.generateSmartList(userId, threshold);
  }

  /**
   * Analyze user's purchase patterns
   */
  async analyzePurchasePatterns(userId: string): Promise<PurchasePatterns> {
    const client = this.ensureClient();
    return await client.analyzePurchasePatterns(userId);
  }

  /**
   * Optimize grocery list by store availability and prices
   */
  async optimizeListByStore(listId: string, storeIds: string[]): Promise<StoreOptimization[]> {
    const client = this.ensureClient();
    return await client.optimizeListByStore(listId, storeIds);
  }

  // ============================================
  // COMMUNITY PRICE OPERATIONS
  // ============================================

  /**
   * Submit anonymous price data to community
   * IMPORTANT: No userId is stored in community_prices table for privacy
   */
  async submitCommunityPrice(data: AnonymousPriceData): Promise<void> {
    const client = this.ensureClient();
    
    // Ensure no user information is included
    const anonymizedData: AnonymousPriceData = {
      productNormalized: data.productNormalized,
      price: data.price,
      unit: data.unit,
      merchant: data.merchant,
      state: data.state,
      city: data.city, // Optional - user can choose to share
      zipPrefix: data.zipPrefix?.substring(0, 3), // Only first 3 digits
      scannedDate: data.scannedDate
    };
    
    await client.submitCommunityPrice(anonymizedData);
  }

  /**
   * Get community price data for a product
   * Returns aggregated anonymous price information
   */
  async getCommunityPrices(
    product: string,
    state: string,
    city?: string
  ): Promise<PriceData[]> {
    const client = this.ensureClient();
    return await client.getCommunityPrices(product, state, city);
  }

  // ============================================
  // PLACEHOLDER IMPLEMENTATIONS
  // ============================================

  /**
   * Temporary placeholder implementation for testing
   * Will be removed once Data Connect is set up
   */
  async getPlaceholderData(): Promise<{ message: string; status: string }> {
    return {
      message: 'Data Connect service is ready but PostgreSQL is not yet configured',
      status: 'placeholder'
    };
  }
}

// Export singleton instance
export const dataConnectService = new DataConnectService();