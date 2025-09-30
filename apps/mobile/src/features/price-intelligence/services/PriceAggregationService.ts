/**
 * PriceAggregationService
 * Aggregates and analyzes community price data for insights
 */

import {
  PriceData,
  CommunityPriceStats,
  AlternativeProduct,
  PurchasePattern,
} from '../types';
import { db } from '@/core/config/firebase-config';
import {
  collection,
  query,
  where,
  getDocs,
  orderBy,
  limit,
  Timestamp,
} from 'firebase/firestore';
import { BudgetTrackerService } from '@/features/budget-tracker/services/BudgetTrackerService';

export class PriceAggregationService {
  private readonly COMMUNITY_PRICES = 'community_prices';
  private readonly PRICE_STATS = 'community_price_stats';
  private readonly USER_RECEIPTS = 'receipts';
  private readonly RECEIPT_ITEMS = 'receipt_items';

  async getCommunityPrices(
    productNormalized: string,
    location: { state: string; city?: string },
  ): Promise<PriceData | null> {
    try {
      let q = query(
        collection(db, this.COMMUNITY_PRICES),
        where('productNormalized', '==', productNormalized),
        where('location.state', '==', location.state),
      );

      if (location.city) {
        q = query(q, where('location.city', '==', location.city));
      }

      q = query(q, orderBy('scannedDate', 'desc'), limit(100));

      const snapshot = await getDocs(q);

      if (snapshot.empty) {
        return null;
      }

      const prices: number[] = [];
      let latestDate = new Date(0);

      snapshot.forEach((doc) => {
        const data = doc.data();
        const items = data.productData || [];
        items.forEach((item: any) => {
          if (item.productNormalized === productNormalized && item.price) {
            prices.push(item.price);
            const docDate = data.scannedDate || new Date();
            if (docDate > latestDate) {
              latestDate = docDate;
            }
          }
        });
      });

      if (prices.length === 0) {
        return null;
      }

      prices.sort((a, b) => a - b);

      const previousPrices = await this.getPreviousPeriodPrices(
        productNormalized,
        location,
      );

      const trend = this.calculateTrend(prices, previousPrices);

      return {
        productNormalized,
        avgPrice: prices.reduce((a, b) => a + b, 0) / prices.length,
        medianPrice: prices[Math.floor(prices.length / 2)],
        minPrice: prices[0],
        maxPrice: prices[prices.length - 1],
        priceCount: prices.length,
        lastUpdated: latestDate,
        trend: trend.direction,
        trendPercentage: trend.percentage,
      };
    } catch (error) {
      console.error('Error getting community prices:', error);
      return null;
    }
  }

  async getUserPriceHistory(
    userId: string,
    productNormalized: string,
  ): Promise<{
    avgPrice: number;
    lastPrice: number;
    priceHistory: Array<{ price: number; date: Date; store: string }>;
  } | null> {
    try {
      // Simply verify the userId is provided
      if (!userId) {
        return null;
      }

      const receiptsQuery = query(
        collection(db, this.USER_RECEIPTS),
        where('userId', '==', userId),
        orderBy('transactionDate', 'desc'),
        limit(50),
      );

      const receiptsSnapshot = await getDocs(receiptsQuery);
      const priceHistory: Array<{ price: number; date: Date; store: string }> =
        [];

      for (const receiptDoc of receiptsSnapshot.docs) {
        const receipt = receiptDoc.data();
        const itemsQuery = query(
          collection(db, this.RECEIPT_ITEMS),
          where('receiptId', '==', receiptDoc.id),
          where('productNormalized', '==', productNormalized),
        );

        const itemsSnapshot = await getDocs(itemsQuery);
        itemsSnapshot.forEach((itemDoc) => {
          const item = itemDoc.data();
          if (item.price) {
            priceHistory.push({
              price: item.price,
              date: receipt.transactionDate || new Date(),
              store: receipt.merchantNormalized || 'Unknown',
            });
          }
        });
      }

      if (priceHistory.length === 0) {
        return null;
      }

      const prices = priceHistory.map((h) => h.price);
      return {
        avgPrice: prices.reduce((a, b) => a + b, 0) / prices.length,
        lastPrice: priceHistory[0].price,
        priceHistory: priceHistory.slice(0, 10),
      };
    } catch (error) {
      console.error('Error getting user price history:', error);
      return null;
    }
  }

  async findAlternatives(
    product: string,
    location: { state: string; city?: string },
    maxAlternatives: number = 3,
  ): Promise<AlternativeProduct[]> {
    try {
      const currentPrice = await this.getCommunityPrices(product, location);
      if (!currentPrice) {
        return [];
      }

      const category = await this.getProductCategory(product);
      if (!category) {
        return [];
      }

      const categoryQuery = query(
        collection(db, this.PRICE_STATS),
        where('category', '==', category),
        where('state', '==', location.state),
        orderBy('avgPrice', 'asc'),
        limit(20),
      );

      const snapshot = await getDocs(categoryQuery);
      const alternatives: AlternativeProduct[] = [];

      snapshot.forEach((doc) => {
        const data = doc.data();
        if (
          data.productNormalized !== product &&
          data.avgPrice < currentPrice.avgPrice
        ) {
          const savingsPercent =
            ((currentPrice.avgPrice - data.avgPrice) / currentPrice.avgPrice) *
            100;

          alternatives.push({
            productName: data.productNormalized,
            brand: data.brand,
            price: data.avgPrice,
            savingsPercent,
            popularity: data.sampleCount,
            recommended: savingsPercent > 20,
          });
        }
      });

      return alternatives
        .sort((a, b) => b.savingsPercent - a.savingsPercent)
        .slice(0, maxAlternatives);
    } catch (error) {
      console.error('Error finding alternatives:', error);
      return [];
    }
  }

  async analyzePurchasePatterns(userId: string): Promise<PurchasePattern[]> {
    try {
      // Simply verify the userId is provided
      if (!userId) {
        return [];
      }

      const sixMonthsAgo = new Date();
      sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

      const receiptsQuery = query(
        collection(db, this.USER_RECEIPTS),
        where('userId', '==', userId),
        where('transactionDate', '>=', Timestamp.fromDate(sixMonthsAgo)),
        orderBy('transactionDate', 'desc'),
      );

      const receiptsSnapshot = await getDocs(receiptsQuery);
      const productPurchases = new Map<
        string,
        Array<{
          date: Date;
          quantity: number;
          brand: string;
          store: string;
        }>
      >();

      for (const receiptDoc of receiptsSnapshot.docs) {
        const receipt = receiptDoc.data();
        const itemsQuery = query(
          collection(db, this.RECEIPT_ITEMS),
          where('receiptId', '==', receiptDoc.id),
        );

        const itemsSnapshot = await getDocs(itemsQuery);
        itemsSnapshot.forEach((itemDoc) => {
          const item = itemDoc.data();
          const productKey = item.productNormalized || item.description;

          if (!productPurchases.has(productKey)) {
            productPurchases.set(productKey, []);
          }

          productPurchases.get(productKey)!.push({
            date: receipt.transactionDate || new Date(),
            quantity: item.quantity || 1,
            brand: item.brand || '',
            store: receipt.merchantNormalized || '',
          });
        });
      }

      const patterns: PurchasePattern[] = [];

      productPurchases.forEach((purchases, product) => {
        if (purchases.length >= 3) {
          const sortedPurchases = purchases.sort(
            (a, b) => a.date.getTime() - b.date.getTime(),
          );

          const frequencies: number[] = [];
          for (let i = 1; i < sortedPurchases.length; i++) {
            const daysDiff = Math.floor(
              (sortedPurchases[i].date.getTime() -
                sortedPurchases[i - 1].date.getTime()) /
                (1000 * 60 * 60 * 24),
            );
            frequencies.push(daysDiff);
          }

          const avgFrequency =
            frequencies.length > 0
              ? frequencies.reduce((a, b) => a + b, 0) / frequencies.length
              : 30;

          const lastPurchase = sortedPurchases[sortedPurchases.length - 1];
          const daysSinceLast = Math.floor(
            (new Date().getTime() - lastPurchase.date.getTime()) /
              (1000 * 60 * 60 * 24),
          );

          let probability = 0;
          if (daysSinceLast > avgFrequency * 1.5) {
            probability = 0.95;
          } else if (daysSinceLast > avgFrequency * 1.2) {
            probability = 0.85;
          } else if (daysSinceLast > avgFrequency) {
            probability = 0.7;
          } else if (daysSinceLast > avgFrequency * 0.8) {
            probability = 0.5;
          } else {
            probability = 0.3;
          }

          const brandCounts = new Map<string, number>();
          const storeCounts = new Map<string, number>();
          let totalQuantity = 0;

          purchases.forEach((p) => {
            if (p.brand) {
              brandCounts.set(p.brand, (brandCounts.get(p.brand) || 0) + 1);
            }
            if (p.store) {
              storeCounts.set(p.store, (storeCounts.get(p.store) || 0) + 1);
            }
            totalQuantity += p.quantity;
          });

          const preferredBrand = Array.from(brandCounts.entries()).sort(
            (a, b) => b[1] - a[1],
          )[0]?.[0];

          const preferredStore = Array.from(storeCounts.entries()).sort(
            (a, b) => b[1] - a[1],
          )[0]?.[0];

          let suggestionReason = '';
          if (daysSinceLast > avgFrequency * 1.5) {
            suggestionReason = `You're ${Math.round(daysSinceLast - avgFrequency)} days overdue`;
          } else if (daysSinceLast > avgFrequency) {
            suggestionReason = `Usually bought every ${Math.round(avgFrequency)} days`;
          } else {
            suggestionReason = `Due in ${Math.round(avgFrequency - daysSinceLast)} days`;
          }

          patterns.push({
            productNormalized: product,
            averageFrequencyDays: avgFrequency,
            lastPurchased: lastPurchase.date,
            daysSinceLastPurchase: daysSinceLast,
            purchaseProbability: probability,
            typicalQuantity: Math.round(totalQuantity / purchases.length),
            preferredBrand,
            preferredStore,
            suggestionReason,
          });
        }
      });

      return patterns.sort(
        (a, b) => b.purchaseProbability - a.purchaseProbability,
      );
    } catch (error) {
      console.error('Error analyzing purchase patterns:', error);
      return [];
    }
  }

  private async getPreviousPeriodPrices(
    productNormalized: string,
    location: { state: string; city?: string },
  ): Promise<number[]> {
    try {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

      const sixtyDaysAgo = new Date();
      sixtyDaysAgo.setDate(sixtyDaysAgo.getDate() - 60);

      let q = query(
        collection(db, this.COMMUNITY_PRICES),
        where('productNormalized', '==', productNormalized),
        where('location.state', '==', location.state),
        where('scannedDate', '>=', Timestamp.fromDate(sixtyDaysAgo)),
        where('scannedDate', '<', Timestamp.fromDate(thirtyDaysAgo)),
      );

      if (location.city) {
        q = query(q, where('location.city', '==', location.city));
      }

      const snapshot = await getDocs(q);
      const prices: number[] = [];

      snapshot.forEach((doc) => {
        const data = doc.data();
        const items = data.productData || [];
        items.forEach((item: any) => {
          if (item.productNormalized === productNormalized && item.price) {
            prices.push(item.price);
          }
        });
      });

      return prices;
    } catch (error) {
      console.error('Error getting previous period prices:', error);
      return [];
    }
  }

  private calculateTrend(
    currentPrices: number[],
    previousPrices: number[],
  ): { direction: 'up' | 'down' | 'stable'; percentage: number } {
    if (previousPrices.length === 0 || currentPrices.length === 0) {
      return { direction: 'stable', percentage: 0 };
    }

    const currentAvg =
      currentPrices.reduce((a, b) => a + b, 0) / currentPrices.length;
    const previousAvg =
      previousPrices.reduce((a, b) => a + b, 0) / previousPrices.length;

    const percentageChange = ((currentAvg - previousAvg) / previousAvg) * 100;

    if (Math.abs(percentageChange) < 2) {
      return { direction: 'stable', percentage: 0 };
    } else if (percentageChange > 0) {
      return { direction: 'up', percentage: percentageChange };
    } else {
      return { direction: 'down', percentage: Math.abs(percentageChange) };
    }
  }

  private async getProductCategory(product: string): Promise<string | null> {
    try {
      const statsQuery = query(
        collection(db, this.PRICE_STATS),
        where('productNormalized', '==', product),
        limit(1),
      );

      const snapshot = await getDocs(statsQuery);
      if (!snapshot.empty) {
        return snapshot.docs[0].data().category || null;
      }

      const categories = {
        dairy: ['milk', 'cheese', 'butter', 'yogurt', 'cream'],
        meat: ['chicken', 'beef', 'pork', 'turkey', 'fish'],
        produce: ['apple', 'banana', 'tomato', 'potato', 'onion'],
        bakery: ['bread', 'bagel', 'muffin', 'cake', 'donut'],
        pantry: ['rice', 'pasta', 'cereal', 'flour', 'sugar'],
      };

      for (const [category, keywords] of Object.entries(categories)) {
        if (
          keywords.some((keyword) => product.toLowerCase().includes(keyword))
        ) {
          return category;
        }
      }

      return 'other';
    } catch (error) {
      console.error('Error getting product category:', error);
      return null;
    }
  }
}

export const priceAggregationService = new PriceAggregationService();
