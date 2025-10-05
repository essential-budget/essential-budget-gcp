/**
 * Receipt Service with PostgreSQL Integration
 *
 * Handles receipt operations using PostgreSQL via Firebase Data Connect
 * for full-text search capabilities.
 */

// Data Connect service has been removed - these features need PostgreSQL repositories
// TODO: Implement with direct PostgreSQL repositories when needed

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

export class ReceiptPostgresService {
  private userId: string;

  constructor(userId: string) {
    this.userId = userId;
  }

  /**
   * Create a new receipt with OCR text for searchability
   */
  async createReceipt(data: ReceiptData): Promise<Receipt> {
    console.log('Creating receipt with data:', data); // Use the parameter
    // Validate user authentication
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    // TODO: Implement with PostgreSQL repository
    throw new Error(
      'Receipt creation not yet implemented - requires PostgreSQL repository',
    );
  }

  /**
   * Search receipts using PostgreSQL full-text search
   * This is THE KEY FEATURE that requires PostgreSQL
   *
   * Examples:
   * - "milk" - finds all receipts containing milk
   * - "whole foods" - finds receipts from Whole Foods
   * - "coffee starbucks" - finds coffee purchases at Starbucks
   */
  async searchReceipts(
    query: string,
    options?: SearchOptions,
  ): Promise<SearchResult[]> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    if (!query || query.trim().length < 2) {
      throw new Error('Search query must be at least 2 characters');
    }

    // TODO: Implement with PostgreSQL repository for full-text search
    console.log('Receipt search not yet implemented:', query, options);
    return [];
  }

  /**
   * Get a single receipt by ID
   */
  async getReceipt(id: string): Promise<Receipt | null> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    // TODO: Implement with PostgreSQL repository
    console.log('Get receipt not yet implemented:', id);
    return null;
  }

  /**
   * Get user's receipts with pagination
   */
  async getUserReceipts(
    limit: number = 20,
    offset: number = 0,
  ): Promise<Receipt[]> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    // TODO: Implement with PostgreSQL repository
    console.log('Get user receipts not yet implemented:', limit, offset);
    return [];
  }

  /**
   * Update a receipt
   */
  async updateReceipt(id: string, updates: Partial<Receipt>): Promise<void> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    // Remove readonly fields
    const {
      id: _id,
      userId: _userId,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...validUpdates
    } = updates;

    // TODO: Implement with PostgreSQL repository
    console.log('Update receipt not yet implemented:', id, validUpdates);
    throw new Error('Receipt update not yet implemented');
  }

  /**
   * Delete a receipt
   */
  async deleteReceipt(id: string): Promise<void> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    // TODO: Implement with PostgreSQL repository
    console.log('Delete receipt not yet implemented:', id);
    throw new Error('Receipt deletion not yet implemented');
  }

  /**
   * Get receipts by date range with search capability
   */
  async getReceiptsByDateRange(
    startDate: Date,
    endDate: Date,
    searchQuery?: string,
  ): Promise<Receipt[] | SearchResult[]> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    if (searchQuery) {
      // Use full-text search with date filtering
      return await this.searchReceipts(searchQuery, {
        startDate,
        endDate,
        limit: 100,
      });
    } else {
      // TODO: Implement with PostgreSQL repository
      const receipts: Receipt[] = [];

      // Filter by date range
      return receipts.filter((r) => {
        const txDate = new Date(r.transactionDate);
        return txDate >= startDate && txDate <= endDate;
      });
    }
  }

  /**
   * Get receipt statistics
   */
  async getReceiptStatistics(
    startDate?: Date,
    endDate?: Date,
  ): Promise<{
    totalReceipts: number;
    totalAmount: number;
    averageAmount: number;
    topMerchants: Array<{ merchant: string; count: number; total: number }>;
    monthlyTrend: Array<{ month: string; count: number; total: number }>;
  }> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    // TODO: Implement with PostgreSQL repository
    const receipts: Receipt[] = [];

    // Filter by date range if provided
    const filteredReceipts = receipts.filter((r) => {
      if (!startDate || !endDate) return true;
      const txDate = new Date(r.transactionDate);
      return txDate >= startDate && txDate <= endDate;
    });

    // Calculate statistics
    const stats = {
      totalReceipts: filteredReceipts.length,
      totalAmount: 0,
      averageAmount: 0,
      topMerchants: [] as Array<{
        merchant: string;
        count: number;
        total: number;
      }>,
      monthlyTrend: [] as Array<{
        month: string;
        count: number;
        total: number;
      }>,
    };

    // Merchant aggregation
    const merchantMap = new Map<string, { count: number; total: number }>();
    const monthMap = new Map<string, { count: number; total: number }>();

    filteredReceipts.forEach((receipt) => {
      stats.totalAmount += receipt.total;

      // Aggregate by merchant
      const merchantData = merchantMap.get(receipt.merchant) || {
        count: 0,
        total: 0,
      };
      merchantData.count++;
      merchantData.total += receipt.total;
      merchantMap.set(receipt.merchant, merchantData);

      // Aggregate by month
      const month = new Date(receipt.transactionDate).toISOString().slice(0, 7);
      const monthData = monthMap.get(month) || { count: 0, total: 0 };
      monthData.count++;
      monthData.total += receipt.total;
      monthMap.set(month, monthData);
    });

    // Calculate average
    stats.averageAmount =
      stats.totalReceipts > 0 ? stats.totalAmount / stats.totalReceipts : 0;

    // Top merchants (sorted by total spending)
    stats.topMerchants = Array.from(merchantMap.entries())
      .map(([merchant, data]) => ({ merchant, ...data }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 10);

    // Monthly trend (sorted by month)
    stats.monthlyTrend = Array.from(monthMap.entries())
      .map(([month, data]) => ({ month, ...data }))
      .sort((a, b) => a.month.localeCompare(b.month));

    return stats;
  }

  /**
   * Bulk import receipts (useful for migration or batch processing)
   */
  async bulkImportReceipts(receipts: ReceiptData[]): Promise<{
    success: number;
    failed: number;
    errors: Array<{ index: number; error: string }>;
  }> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    const results = {
      success: 0,
      failed: 0,
      errors: [] as Array<{ index: number; error: string }>,
    };

    // Process receipts in parallel batches of 5
    const batchSize = 5;
    for (let i = 0; i < receipts.length; i += batchSize) {
      const batch = receipts.slice(i, i + batchSize);
      const promises = batch.map(async (receipt, batchIndex) => {
        const index = i + batchIndex;
        try {
          await this.createReceipt(receipt);
          results.success++;
        } catch (error) {
          results.failed++;
          results.errors.push({
            index,
            error: error instanceof Error ? error.message : 'Unknown error',
          });
        }
      });

      await Promise.all(promises);
    }

    console.log(
      `Bulk import completed: ${results.success} success, ${results.failed} failed`,
    );

    return results;
  }
}
