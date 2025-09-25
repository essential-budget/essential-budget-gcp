/**
 * Receipt Service with PostgreSQL Integration
 * 
 * Handles receipt operations using PostgreSQL via Firebase Data Connect
 * for full-text search capabilities that Firestore cannot provide.
 */

import { dataConnectService } from '../../services/dataconnect.service';
import type { 
  Receipt, 
  ReceiptData, 
  SearchOptions, 
  SearchResult 
} from '../../services/dataconnect.service';

export class ReceiptPostgresService {
  private userId: string;

  constructor(userId: string) {
    this.userId = userId;
  }

  /**
   * Create a new receipt with OCR text for searchability
   */
  async createReceipt(data: ReceiptData): Promise<Receipt> {
    // Validate user authentication
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    // Create receipt in PostgreSQL
    const receipt = await dataConnectService.createReceipt(this.userId, data);

    // Log for monitoring
    console.log(`Receipt created: ${receipt.id} for user ${this.userId}`);

    return receipt;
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
    options?: SearchOptions
  ): Promise<SearchResult[]> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    if (!query || query.trim().length < 2) {
      throw new Error('Search query must be at least 2 characters');
    }

    // Use PostgreSQL full-text search via Data Connect
    const results = await dataConnectService.searchReceipts(
      this.userId,
      query,
      options
    );

    console.log(`Search for "${query}" returned ${results.length} results`);

    return results;
  }

  /**
   * Get a single receipt by ID
   */
  async getReceipt(id: string): Promise<Receipt | null> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    const receipt = await dataConnectService.getReceipt(id, this.userId);
    
    if (!receipt) {
      console.log(`Receipt ${id} not found for user ${this.userId}`);
    }

    return receipt;
  }

  /**
   * Get user's receipts with pagination
   */
  async getUserReceipts(limit: number = 20, offset: number = 0): Promise<Receipt[]> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    const receipts = await dataConnectService.getUserReceipts(
      this.userId,
      limit,
      offset
    );

    return receipts;
  }

  /**
   * Update a receipt
   */
  async updateReceipt(id: string, updates: Partial<Receipt>): Promise<void> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    // Remove readonly fields
    const { id: _id, userId: _userId, createdAt: _createdAt, updatedAt: _updatedAt, ...validUpdates } = updates;

    await dataConnectService.updateReceipt(id, this.userId, validUpdates as Partial<Receipt>);

    console.log(`Receipt ${id} updated for user ${this.userId}`);
  }

  /**
   * Delete a receipt
   */
  async deleteReceipt(id: string): Promise<void> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    await dataConnectService.deleteReceipt(id, this.userId);

    console.log(`Receipt ${id} deleted for user ${this.userId}`);
  }

  /**
   * Get receipts by date range with search capability
   */
  async getReceiptsByDateRange(
    startDate: Date,
    endDate: Date,
    searchQuery?: string
  ): Promise<Receipt[] | SearchResult[]> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    if (searchQuery) {
      // Use full-text search with date filtering
      return await this.searchReceipts(searchQuery, {
        startDate,
        endDate,
        limit: 100
      });
    } else {
      // Get all receipts in date range
      const receipts = await dataConnectService.getUserReceipts(this.userId, 100, 0);
      
      // Filter by date range
      return receipts.filter(r => {
        const txDate = new Date(r.transactionDate);
        return txDate >= startDate && txDate <= endDate;
      });
    }
  }

  /**
   * Get receipt statistics
   */
  async getReceiptStatistics(startDate?: Date, endDate?: Date): Promise<{
    totalReceipts: number;
    totalAmount: number;
    averageAmount: number;
    topMerchants: Array<{ merchant: string; count: number; total: number }>;
    monthlyTrend: Array<{ month: string; count: number; total: number }>;
  }> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    // Get all user receipts (with reasonable limit)
    const receipts = await dataConnectService.getUserReceipts(this.userId, 1000, 0);

    // Filter by date range if provided
    const filteredReceipts = receipts.filter(r => {
      if (!startDate || !endDate) return true;
      const txDate = new Date(r.transactionDate);
      return txDate >= startDate && txDate <= endDate;
    });

    // Calculate statistics
    const stats = {
      totalReceipts: filteredReceipts.length,
      totalAmount: 0,
      averageAmount: 0,
      topMerchants: [] as Array<{ merchant: string; count: number; total: number }>,
      monthlyTrend: [] as Array<{ month: string; count: number; total: number }>
    };

    // Merchant aggregation
    const merchantMap = new Map<string, { count: number; total: number }>();
    const monthMap = new Map<string, { count: number; total: number }>();

    filteredReceipts.forEach(receipt => {
      stats.totalAmount += receipt.total;

      // Aggregate by merchant
      const merchantData = merchantMap.get(receipt.merchant) || { count: 0, total: 0 };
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
    stats.averageAmount = stats.totalReceipts > 0 
      ? stats.totalAmount / stats.totalReceipts 
      : 0;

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
    errors: Array<{ index: number; error: string }> 
  }> {
    if (!this.userId) {
      throw new Error('User authentication required');
    }

    const results = {
      success: 0,
      failed: 0,
      errors: [] as Array<{ index: number; error: string }>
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
            error: error instanceof Error ? error.message : 'Unknown error'
          });
        }
      });
      
      await Promise.all(promises);
    }

    console.log(`Bulk import completed: ${results.success} success, ${results.failed} failed`);

    return results;
  }
}