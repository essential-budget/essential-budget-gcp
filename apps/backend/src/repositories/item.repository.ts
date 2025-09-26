import { itemQueries, transactionHashQueries } from '../db/query-helpers';
import type {
  Item,
  CreateItemDto,
  UpdateItemDto,
} from '@my-eb-app/shared';

export class ItemRepository {
  async findById(id: string): Promise<Item | null> {
    return itemQueries.findById(id);
  }

  async findByUserId(userId: string, limit = 100): Promise<Item[]> {
    return itemQueries.findByUserId(userId, limit);
  }

  async findByBudgetId(budgetId: string, userId: string): Promise<Item[]> {
    return itemQueries.findByBudgetId(budgetId, userId);
  }

  async create(userId: string, data: CreateItemDto): Promise<Item> {
    return itemQueries.create(userId, data);
  }

  async update(id: string, userId: string, data: UpdateItemDto): Promise<Item | null> {
    return itemQueries.update(id, userId, data);
  }

  async findByHash(userId: string, hash: string): Promise<Item | null> {
    const txHash = await transactionHashQueries.findByHash(hash);
    if (!txHash) return null;
    return itemQueries.findById(txHash.item_id);
  }

  // Batch create items (for importing transactions)
  async createBatch(userId: string, items: CreateItemDto[]): Promise<Item[]> {
    // Process in parallel for better performance
    const promises = items.map(item =>
      this.create(userId, item).catch(error => {
        console.error('Failed to create item:', error);
        return null;
      })
    );

    const results = await Promise.all(promises);
    return results.filter((item): item is Item => item !== null);
  }

  // Check for duplicate transactions before importing
  async filterDuplicates(userId: string, hashes: string[]): Promise<string[]> {
    const uniqueHashes: string[] = [];

    // Check each hash in parallel
    const checks = await Promise.all(
      hashes.map(async hash => {
        const existing = await this.findByHash(userId, hash);
        return { hash, exists: !!existing };
      })
    );

    for (const { hash, exists } of checks) {
      if (!exists) {
        uniqueHashes.push(hash);
      }
    }

    return uniqueHashes;
  }
}