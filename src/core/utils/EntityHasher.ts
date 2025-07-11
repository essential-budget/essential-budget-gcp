import type { Item, Account, Category } from '@/features/budget-tracker/types';

/**
 * Utility class for generating consistent hashes of budget tracker entities.
 * Used to detect changes in items, accounts, and categories for undo validation.
 * Uses Web Crypto API for browser compatibility.
 */
export class EntityHasher {
  /**
   * Generates a hash for an Item based on its core properties that affect event generation.
   * Includes schedules, name, description, and references to account/category.
   * Excludes res/del arrays since those are resolution metadata, not core item properties.
   */
  static async hashItem(item: Item): Promise<string> {
    const hashData = {
      sch: item.sch, // Schedules array - critical for event generation
      nm: item.nm,   // Item name
      des: item.des || '', // Description (normalize undefined to empty string)
      act: item.act, // Account ID reference
      cat: item.cat, // Category ID reference
      auto: item.auto, // Auto-pay indicator
      sort: item.sort, // Sort order
      // Note: Excluding res/del arrays - those are resolution metadata
    };

    return await this.createHash(hashData);
  }

  /**
   * Generates a hash for an Account based on properties that affect undo operations.
   * Excludes balance since that changes with every transaction.
   */
  static async hashAccount(account: Account): Promise<string> {
    const hashData = {
      nm: account.nm,   // Account name
      des: account.des, // Account description
      // Note: Excluding balance (bal) since it changes with transactions
    };

    return await this.createHash(hashData);
  }

  /**
   * Generates a hash for a Category based on its display and type properties.
   * Includes all properties that would affect event recreation.
   */
  static async hashCategory(category: Category): Promise<string> {
    const hashData = {
      nm: category.nm,   // Category name
      typ: category.typ, // Category type (income/expense)
      clr: category.clr || '', // Color
      bg: category.bg || '',   // Background
      icn: category.icn || '', // Icon
    };

    return await this.createHash(hashData);
  }

  /**
   * Creates a consistent hash from any data object.
   * Uses Web Crypto API SHA-256 for browser compatibility and deterministic JSON serialization.
   */
  private static async createHash(data: any): Promise<string> {
    // Create deterministic JSON string by sorting keys
    const jsonString = JSON.stringify(data, Object.keys(data).sort());
    
    // Convert string to ArrayBuffer
    const encoder = new TextEncoder();
    const dataBuffer = encoder.encode(jsonString);
    
    // Generate SHA-256 hash using Web Crypto API
    const hashBuffer = await crypto.subtle.digest('SHA-256', dataBuffer);
    
    // Convert ArrayBuffer to hex string
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }
}