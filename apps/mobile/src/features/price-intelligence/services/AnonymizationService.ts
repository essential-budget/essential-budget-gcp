/**
 * AnonymizationService
 * Handles privacy-preserving data anonymization for community sharing
 */

import { 
  PrivacySettings, 
  AnonymizedReceiptData, 
  AnonymizedItem, 
  AnonymizedLocation 
} from '../types';
import { db } from '@/core/config/firebase-config';
import { 
  collection, 
  addDoc, 
  query, 
  where, 
  getDocs,
  doc,
  updateDoc,
  increment
} from 'firebase/firestore';

export class AnonymizationService {
  private readonly COMMUNITY_COLLECTION = 'community_prices';
  private readonly CONTRIBUTION_COLLECTION = 'data_contributions';
  
  private readonly ESSENTIAL_ITEMS = new Set([
    'milk', 'bread', 'eggs', 'toilet paper', 'water',
    'butter', 'cheese', 'chicken', 'beef', 'rice',
    'pasta', 'tomatoes', 'potatoes', 'onions', 'garlic'
  ]);

  async shareReceiptData(
    receipt: any,
    items: any[],
    privacySettings: PrivacySettings,
    userId: string
  ): Promise<void> {
    if (!privacySettings.shareAnonymousData) {
      return;
    }

    const daysSinceReceipt = this.daysSince(receipt.transactionDate);
    if (daysSinceReceipt < privacySettings.shareDataOlderThan) {
      return;
    }

    if (privacySettings.excludedMerchants.includes(receipt.merchantNormalized)) {
      return;
    }

    const anonymizedData: AnonymizedReceiptData = {
      id: this.generateUUID(),
      productData: this.anonymizeItems(items, privacySettings),
      location: this.anonymizeLocation(
        {
          state: receipt.state,
          city: receipt.city,
          zip: receipt.zip,
          country: 'US'
        },
        privacySettings.shareGeographicArea
      ),
      merchant: privacySettings.shareMerchantData 
        ? this.normalizeMerchant(receipt.merchantNormalized) 
        : null,
      scannedDate: this.roundToWeek(receipt.transactionDate),
      confidenceScore: receipt.aiConfidence,
      dataQualityScore: this.calculateQuality(receipt, items)
    };

    await this.submitToCommunity(anonymizedData);
    await this.updateContributionScore(userId);
  }

  private anonymizeItems(
    items: any[],
    settings: PrivacySettings
  ): AnonymizedItem[] {
    if (!settings.shareItemPrices) return [];

    return items
      .filter(item => {
        if (settings.excludedCategories.includes(item.category || '')) {
          return false;
        }
        if (settings.excludedProducts.includes(item.productNormalized || '')) {
          return false;
        }
        return true;
      })
      .map(item => ({
        productNormalized: this.normalizeProduct(item.description),
        brand: this.shouldShareBrand(item.brand) ? item.brand : null,
        category: item.category,
        price: this.roundPrice(item.price),
        unitPrice: item.unitPrice ? this.roundPrice(item.unitPrice) : undefined,
        quantity: Math.round(item.quantity || 1),
        unitType: item.unit
      }));
  }

  private anonymizeLocation(
    location: any,
    level: 'none' | 'state' | 'city' | 'zipcode'
  ): AnonymizedLocation | undefined {
    switch(level) {
      case 'none':
        return undefined;
        
      case 'state':
        return { 
          state: location.state,
          country: location.country 
        };
        
      case 'city':
        return { 
          state: location.state,
          city: this.generalizeCity(location.city),
          country: location.country 
        };
        
      case 'zipcode':
        return {
          state: location.state,
          city: this.generalizeCity(location.city),
          zipPrefix: location.zip ? location.zip.substring(0, 3) : undefined,
          country: location.country
        };
        
      default:
        return undefined;
    }
  }

  private async submitToCommunity(data: AnonymizedReceiptData): Promise<void> {
    try {
      await addDoc(collection(db, this.COMMUNITY_COLLECTION), {
        ...data,
        submittedAt: new Date(),
        version: '1.0'
      });
    } catch (error) {
      console.error('Error submitting to community pool:', error);
    }
  }

  private async updateContributionScore(userId: string): Promise<void> {
    try {
      const contributionRef = doc(db, this.CONTRIBUTION_COLLECTION, userId);
      await updateDoc(contributionRef, {
        contributionCount: increment(1),
        lastContribution: new Date()
      });
    } catch (error) {
      const contributionRef = doc(db, this.CONTRIBUTION_COLLECTION, userId);
      await addDoc(collection(db, this.CONTRIBUTION_COLLECTION), {
        userId,
        contributionCount: 1,
        lastContribution: new Date(),
        qualityScore: 1.0,
        trustLevel: 'new'
      });
    }
  }

  private normalizeProduct(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^\w\s]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private normalizeMerchant(merchant: string): string {
    return merchant
      .toLowerCase()
      .replace(/[^\w\s]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/\s+(store|market|grocery|supermarket)$/i, '')
      .trim();
  }

  private shouldShareBrand(brand?: string): boolean {
    if (!brand) return false;
    const genericBrands = ['generic', 'store brand', 'no name', 'unknown'];
    return !genericBrands.includes(brand.toLowerCase());
  }

  private roundToWeek(date: Date): Date {
    const d = new Date(date);
    const day = d.getDay();
    const diff = d.getDate() - day;
    const weekStart = new Date(d.setDate(diff));
    weekStart.setHours(0, 0, 0, 0);
    return weekStart;
  }

  private roundPrice(price: number): number {
    return Math.round(price * 10) / 10;
  }

  private generalizeCity(city: string): string {
    return city;
  }

  private daysSince(date: Date): number {
    const now = new Date();
    const then = new Date(date);
    const diff = now.getTime() - then.getTime();
    return Math.floor(diff / (1000 * 60 * 60 * 24));
  }

  private calculateQuality(receipt: any, items: any[]): number {
    let score = 1.0;
    
    if (receipt.aiConfidence && receipt.aiConfidence < 0.8) {
      score *= 0.8;
    }
    
    if (items.length < 3) {
      score *= 0.7;
    }
    
    const missingPrices = items.filter(i => !i.price || i.price <= 0).length;
    if (missingPrices > 0) {
      score *= (1 - (missingPrices / items.length) * 0.5);
    }
    
    return Math.max(0.1, Math.min(1.0, score));
  }

  private generateUUID(): string {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = Math.random() * 16 | 0;
      const v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }

  async validateDataSeparation(): Promise<{
    passed: boolean;
    violations: Array<{
      severity: 'CRITICAL' | 'WARNING' | 'INFO';
      message: string;
    }>;
  }> {
    const violations: Array<{
      severity: 'CRITICAL' | 'WARNING' | 'INFO';
      message: string;
    }> = [];

    try {
      const communityData = await getDocs(
        query(collection(db, this.COMMUNITY_COLLECTION))
      );
      
      communityData.forEach(doc => {
        const data = doc.data();
        if (data.userId || data.user_id || data.email || data.phone) {
          violations.push({
            severity: 'CRITICAL',
            message: `Community data contains PII: ${doc.id}`
          });
        }
      });
    } catch (error) {
      violations.push({
        severity: 'WARNING',
        message: 'Could not validate community data separation'
      });
    }

    return {
      passed: violations.length === 0,
      violations
    };
  }

  getEssentialScore(product: string): number {
    const normalized = product.toLowerCase();
    if (this.ESSENTIAL_ITEMS.has(normalized)) {
      return 0.9;
    }
    
    for (const essential of this.ESSENTIAL_ITEMS) {
      if (normalized.includes(essential)) {
        return 0.7;
      }
    }
    
    return 0.5;
  }
}

export const anonymizationService = new AnonymizationService();