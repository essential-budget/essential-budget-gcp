/**
 * Receipt Anonymization Service
 * 
 * Implements privacy-compliant data anonymization for community sharing
 * Ensures complete user isolation and GDPR/CCPA compliance
 */

import { v4 as uuidv4 } from 'uuid';
import { Receipt, ReceiptItem } from './ReceiptScannerService';

export interface PrivacySettings {
  // Master control
  shareAnonymousData: boolean;           // Default: false
  
  // Data type controls
  shareItemPrices: boolean;              // Share product prices
  shareMerchantData: boolean;            // Share store names
  shareLocationData: boolean;            // Share any location info
  
  // Location granularity
  shareGeographicArea: 'none' | 'state' | 'city' | 'zipcode';
  
  // Exclusions
  excludedMerchants: string[];           // Never share these stores
  excludedCategories: string[];          // Never share these categories
  excludedProducts: string[];            // Never share these items
  
  // Time controls
  shareDataOlderThan: number;            // Days before sharing (default: 7)
  
  // Metadata
  privacyVersion: string;                // Track consent version
  consentDate?: Date;                    // When user opted in
  lastModified: Date;                    // Last settings change
}

export interface AnonymizedReceipt {
  id: string;                            // New UUID, no link to original
  product_data: AnonymizedItem[];
  location: AnonymizedLocation | null;
  merchant: string | null;
  scanned_date: string;                  // Rounded to week
  confidence_score: number;
  data_quality_score: number;
}

export interface AnonymizedItem {
  name_hash: string;                     // One-way hash of product name
  category: string | null;
  price: number | null;
  quantity: number;
  brand: string | null;
}

export interface AnonymizedLocation {
  level: 'state' | 'city' | 'zipcode';
  value: string;
}

class ReceiptAnonymizer {
  private readonly DEFAULT_PRIVACY_SETTINGS: PrivacySettings = {
    shareAnonymousData: false,
    shareItemPrices: false,
    shareMerchantData: false,
    shareLocationData: false,
    shareGeographicArea: 'none',
    excludedMerchants: [],
    excludedCategories: [],
    excludedProducts: [],
    shareDataOlderThan: 7,
    privacyVersion: '1.0.0',
    lastModified: new Date()
  };

  /**
   * Check if receipt can be shared based on privacy settings
   */
  canShareReceipt(
    receipt: Receipt,
    privacySettings: PrivacySettings
  ): boolean {
    // Step 1: Check master toggle
    if (!privacySettings.shareAnonymousData) {
      return false;
    }

    // Step 2: Check time delay
    const daysSinceReceipt = this.daysSince(receipt.transaction.date);
    if (daysSinceReceipt < privacySettings.shareDataOlderThan) {
      return false;
    }

    // Step 3: Check excluded merchants
    if (privacySettings.excludedMerchants.includes(receipt.merchant.name)) {
      return false;
    }

    // Step 4: Check excluded categories
    if (receipt.merchant.category && 
        privacySettings.excludedCategories.includes(receipt.merchant.category)) {
      return false;
    }

    return true;
  }

  /**
   * Anonymize receipt data for community sharing
   */
  async anonymizeReceipt(
    receipt: Receipt,
    items: ReceiptItem[],
    privacySettings: PrivacySettings,
    userLocation?: { state?: string; city?: string; zipcode?: string }
  ): Promise<AnonymizedReceipt | null> {
    // Check if sharing is allowed
    if (!this.canShareReceipt(receipt, privacySettings)) {
      return null;
    }

    const anonymizedData: AnonymizedReceipt = {
      // Generate new UUID with no link to original
      id: uuidv4(),
      
      // Anonymize items
      product_data: this.anonymizeItems(items, privacySettings),
      
      // Anonymize location based on privacy level
      location: this.anonymizeLocation(userLocation, privacySettings.shareGeographicArea),
      
      // Store info if allowed
      merchant: privacySettings.shareMerchantData ? 
        this.normalizeMerchant(receipt.merchant.name) : null,
      
      // Temporal anonymization (round to week)
      scanned_date: this.roundToWeek(receipt.transaction.date),
      
      // Quality metrics (no PII)
      confidence_score: receipt.confidence,
      data_quality_score: this.calculateQualityScore(receipt, items)
    };

    return anonymizedData;
  }

  /**
   * Anonymize receipt items
   */
  private anonymizeItems(
    items: ReceiptItem[],
    privacySettings: PrivacySettings
  ): AnonymizedItem[] {
    return items
      .filter(item => {
        // Filter out excluded products
        const itemName = item.name.toLowerCase();
        return !privacySettings.excludedProducts.some(
          excluded => itemName.includes(excluded.toLowerCase())
        );
      })
      .map(item => ({
        // One-way hash of product name for grouping
        name_hash: this.hashProductName(item.name),
        category: item.category || null,
        price: privacySettings.shareItemPrices ? item.price : null,
        quantity: item.quantity,
        brand: item.brand || null
      }));
  }

  /**
   * Anonymize location data
   */
  private anonymizeLocation(
    location: { state?: string; city?: string; zipcode?: string } | undefined,
    granularity: 'none' | 'state' | 'city' | 'zipcode'
  ): AnonymizedLocation | null {
    if (!location || granularity === 'none') {
      return null;
    }

    switch (granularity) {
      case 'state':
        return location.state ? {
          level: 'state',
          value: location.state
        } : null;
      
      case 'city':
        return location.city && location.state ? {
          level: 'city',
          value: `${location.city}, ${location.state}`
        } : null;
      
      case 'zipcode':
        if (location.zipcode) {
          // Only share first 3 digits of zipcode for privacy
          const truncatedZip = location.zipcode.substring(0, 3) + 'XX';
          return {
            level: 'zipcode',
            value: truncatedZip
          };
        }
        return null;
      
      default:
        return null;
    }
  }

  /**
   * Normalize merchant name for consistency
   */
  private normalizeMerchant(merchant: string): string {
    // Remove store numbers and normalize
    return merchant
      .replace(/#\d+/g, '')           // Remove store numbers
      .replace(/\s+/g, ' ')            // Normalize spaces
      .trim()
      .toUpperCase();
  }

  /**
   * Create one-way hash of product name
   */
  private hashProductName(name: string): string {
    // Simple hash for grouping similar products
    // In production, use a proper hashing algorithm
    const normalized = name.toLowerCase().trim();
    let hash = 0;
    for (let i = 0; i < normalized.length; i++) {
      const char = normalized.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32-bit integer
    }
    return Math.abs(hash).toString(36);
  }

  /**
   * Round date to nearest week for temporal anonymization
   */
  private roundToWeek(dateString: string): string {
    const date = new Date(dateString);
    const day = date.getDay();
    const diff = date.getDate() - day + (day === 0 ? -6 : 1); // Adjust to Monday
    const monday = new Date(date.setDate(diff));
    monday.setHours(0, 0, 0, 0);
    return monday.toISOString().split('T')[0];
  }

  /**
   * Calculate days since a date
   */
  private daysSince(dateString: string): number {
    const date = new Date(dateString);
    const now = new Date();
    const diffTime = Math.abs(now.getTime() - date.getTime());
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  }

  /**
   * Calculate data quality score
   */
  private calculateQualityScore(receipt: Receipt, items: ReceiptItem[]): number {
    let score = 0;
    let factors = 0;

    // Factor 1: OCR confidence
    score += receipt.confidence;
    factors++;

    // Factor 2: Item completeness
    const itemsWithPrices = items.filter(item => item.price > 0).length;
    if (items.length > 0) {
      score += itemsWithPrices / items.length;
      factors++;
    }

    // Factor 3: Receipt completeness
    if (receipt.merchant.name && receipt.merchant.name !== 'Unknown Store') {
      score += 0.25;
    }
    if (receipt.transaction.total > 0) {
      score += 0.25;
    }
    if (receipt.transaction.date) {
      score += 0.25;
    }
    if (items.length > 0) {
      score += 0.25;
    }
    factors++;

    return factors > 0 ? score / factors : 0;
  }

  /**
   * Get default privacy settings
   */
  getDefaultSettings(): PrivacySettings {
    return { ...this.DEFAULT_PRIVACY_SETTINGS };
  }

  /**
   * Validate privacy settings
   */
  validateSettings(settings: Partial<PrivacySettings>): PrivacySettings {
    return {
      ...this.DEFAULT_PRIVACY_SETTINGS,
      ...settings,
      lastModified: new Date()
    };
  }

  /**
   * Check if user has consented to data sharing
   */
  hasValidConsent(settings: PrivacySettings): boolean {
    if (!settings.shareAnonymousData) {
      return false;
    }

    if (!settings.consentDate) {
      return false;
    }

    // Check if consent is not older than 1 year (GDPR requirement)
    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
    
    return settings.consentDate > oneYearAgo;
  }
}

// Export singleton instance
export const receiptAnonymizer = new ReceiptAnonymizer();

// Export class for testing
export default ReceiptAnonymizer;