/**
 * OptimizationService
 * Optimizes grocery lists for best prices and shopping routes
 */

import { 
  GroceryList, 
  GroceryItem, 
  OptimizedRoute, 
  StoreVisit,
  Store,
  OptimizationSettings,
  SuggestedItem,
  PurchasePattern
} from '../types';
import { priceAggregationService } from './PriceAggregationService';
import { anonymizationService } from './AnonymizationService';

export class OptimizationService {
  
  async generateSmartList(
    userId: string,
    location: { state: string; city?: string }
  ): Promise<GroceryList> {
    const startTime = Date.now();
    
    const patterns = await priceAggregationService.analyzePurchasePatterns(userId);
    
    const seasonalFactors = this.getSeasonalFactors(patterns, new Date());
    
    const autoItems: GroceryItem[] = patterns
      .filter(p => p.purchaseProbability >= 0.7)
      .map(p => ({
        id: this.generateId(),
        productName: this.formatProductName(p.productNormalized),
        productNormalized: p.productNormalized,
        quantity: Math.ceil((p.typicalQuantity || 1) * (seasonalFactors[p.productNormalized] || 1)),
        unit: this.inferUnit(p.productNormalized),
        brand: p.preferredBrand,
        addedBy: 'auto' as const,
        reason: p.suggestionReason,
        confidence: p.purchaseProbability,
        checked: false
      }));
    
    const suggestions: SuggestedItem[] = patterns
      .filter(p => p.purchaseProbability >= 0.5 && p.purchaseProbability < 0.7)
      .map(p => ({
        product: p.productNormalized,
        reason: p.suggestionReason || '',
        confidence: p.purchaseProbability,
        typicalQuantity: p.typicalQuantity,
        preferredBrand: p.preferredBrand,
        urgency: this.calculateUrgency(p),
        lastPurchased: p.lastPurchased,
        daysSinceLastPurchase: p.daysSinceLastPurchase,
        averageFrequency: p.averageFrequencyDays
      }));
    
    const enrichedItems = await this.enrichWithPriceData(autoItems, userId, location);
    
    const generationTime = (Date.now() - startTime) / 1000;
    const estimatedManualTime = 15 * 60;
    const timeSaved = estimatedManualTime - generationTime;
    
    return {
      id: this.generateId(),
      name: `Weekly Shopping - ${this.formatDate(new Date())}`,
      items: enrichedItems,
      suggestions: suggestions,
      optimizationSettings: {
        optimizeFor: 'balanced',
        maxStores: 2,
        maxDistance: 5,
        includeAlternatives: true,
        useCommunityData: true,
        priceDataTimeframe: '1week'
      },
      estimatedSavings: 0,
      createdAt: new Date(),
      lastOptimized: new Date(),
      generationMethod: 'auto',
      generationTime: `${generationTime.toFixed(1)}s`,
      timeSaved: `${Math.round(timeSaved / 60)} minutes`
    };
  }

  async optimizeShoppingRoute(
    list: GroceryList,
    userLocation: { lat: number; lng: number },
    settings: OptimizationSettings
  ): Promise<OptimizedRoute> {
    const stores = await this.getNearbyStores(userLocation, settings.maxDistance);
    
    const priceMatrix = await this.buildPriceMatrix(list.items, stores);
    
    const travelMatrix = this.calculateTravelMatrix(stores, userLocation);
    
    if (settings.maxStores === 1) {
      return this.optimizeSingleStore(list.items, priceMatrix, travelMatrix);
    } else {
      return this.optimizeMultiStore(
        list.items, 
        priceMatrix, 
        travelMatrix, 
        settings
      );
    }
  }

  private async enrichWithPriceData(
    items: GroceryItem[],
    userId: string,
    location: { state: string; city?: string }
  ): Promise<GroceryItem[]> {
    return Promise.all(items.map(async item => {
      const userHistory = await priceAggregationService.getUserPriceHistory(
        userId,
        item.productNormalized
      );
      
      const communityPrices = await priceAggregationService.getCommunityPrices(
        item.productNormalized,
        location
      );
      
      const alternatives = await priceAggregationService.findAlternatives(
        item.productNormalized,
        location
      );
      
      return {
        ...item,
        userHistoricalPrice: userHistory?.avgPrice,
        communityAvgPrice: communityPrices?.avgPrice,
        currentBestPrice: communityPrices?.minPrice,
        recommendedStore: undefined,
        potentialSavings: userHistory && communityPrices 
          ? Math.max(0, userHistory.avgPrice - communityPrices.minPrice)
          : 0,
        alternativeProducts: alternatives,
        priceTrend: communityPrices?.trend
      };
    }));
  }

  private optimizeSingleStore(
    items: GroceryItem[],
    priceMatrix: Map<string, Map<string, number>>,
    travelMatrix: Map<string, { distance: number; time: number }>
  ): OptimizedRoute {
    let bestStore: string | null = null;
    let bestCost = Infinity;
    let bestItems: GroceryItem[] = [];

    priceMatrix.forEach((storePrices, storeId) => {
      let totalCost = 0;
      const storeItems: GroceryItem[] = [];
      
      items.forEach(item => {
        const price = storePrices.get(item.productNormalized) || item.userHistoricalPrice || 0;
        totalCost += price * item.quantity;
        storeItems.push({
          ...item,
          currentBestPrice: price,
          recommendedStore: storeId
        });
      });
      
      const travelCost = this.estimateTravelCost(
        travelMatrix.get(storeId)?.distance || 0
      );
      const totalWithTravel = totalCost + travelCost;
      
      if (totalWithTravel < bestCost) {
        bestCost = totalWithTravel;
        bestStore = storeId;
        bestItems = storeItems;
      }
    });

    if (!bestStore) {
      return {
        stores: [],
        totalCost: 0,
        totalSavings: 0,
        totalDistance: 0,
        totalTime: 0,
        savingsPercent: 0
      };
    }

    const travel = travelMatrix.get(bestStore)!;
    const totalHistorical = items.reduce((sum, item) => 
      sum + (item.userHistoricalPrice || 0) * item.quantity, 0
    );
    const totalSavings = Math.max(0, totalHistorical - bestCost);

    return {
      stores: [{
        store: {
          id: bestStore,
          name: this.getStoreName(bestStore)
        },
        items: bestItems,
        subtotal: bestCost,
        distance: travel.distance,
        estimatedTime: travel.time
      }],
      totalCost: bestCost,
      totalSavings,
      totalDistance: travel.distance,
      totalTime: travel.time,
      savingsPercent: totalHistorical > 0 ? (totalSavings / totalHistorical) * 100 : 0
    };
  }

  private optimizeMultiStore(
    items: GroceryItem[],
    priceMatrix: Map<string, Map<string, number>>,
    travelMatrix: Map<string, { distance: number; time: number }>,
    settings: OptimizationSettings
  ): OptimizedRoute {
    const storeAssignments = new Map<string, GroceryItem[]>();
    const storeSubtotals = new Map<string, number>();
    
    items.forEach(item => {
      let bestStore: string | null = null;
      let bestPrice = Infinity;
      
      priceMatrix.forEach((storePrices, storeId) => {
        const price = storePrices.get(item.productNormalized) || Infinity;
        if (price < bestPrice) {
          bestPrice = price;
          bestStore = storeId;
        }
      });
      
      if (bestStore) {
        if (!storeAssignments.has(bestStore)) {
          storeAssignments.set(bestStore, []);
          storeSubtotals.set(bestStore, 0);
        }
        
        const enrichedItem = {
          ...item,
          currentBestPrice: bestPrice,
          recommendedStore: bestStore
        };
        
        storeAssignments.get(bestStore)!.push(enrichedItem);
        storeSubtotals.set(bestStore, 
          storeSubtotals.get(bestStore)! + bestPrice * item.quantity
        );
      }
    });
    
    const sortedStores = Array.from(storeAssignments.entries())
      .sort((a, b) => storeSubtotals.get(b[0])! - storeSubtotals.get(a[0])!)
      .slice(0, settings.maxStores);
    
    const storeVisits: StoreVisit[] = sortedStores.map(([storeId, items]) => {
      const travel = travelMatrix.get(storeId)!;
      return {
        store: {
          id: storeId,
          name: this.getStoreName(storeId)
        },
        items,
        subtotal: storeSubtotals.get(storeId)!,
        distance: travel.distance,
        estimatedTime: travel.time
      };
    });
    
    const orderedStores = this.optimizeVisitOrder(storeVisits, travelMatrix);
    
    const totalCost = orderedStores.reduce((sum, s) => sum + s.subtotal, 0);
    const totalDistance = orderedStores.reduce((sum, s) => sum + s.distance, 0);
    const totalTime = orderedStores.reduce((sum, s) => sum + s.estimatedTime, 0);
    
    const totalHistorical = items.reduce((sum, item) => 
      sum + (item.userHistoricalPrice || 0) * item.quantity, 0
    );
    const totalSavings = Math.max(0, totalHistorical - totalCost);
    
    return {
      stores: orderedStores,
      totalCost,
      totalSavings,
      totalDistance,
      totalTime,
      savingsPercent: totalHistorical > 0 ? (totalSavings / totalHistorical) * 100 : 0
    };
  }

  private async getNearbyStores(
    location: { lat: number; lng: number },
    maxDistance: number
  ): Promise<Store[]> {
    const stores: Store[] = [
      { id: 'walmart', name: 'Walmart', priceLevel: 'low' },
      { id: 'target', name: 'Target', priceLevel: 'medium' },
      { id: 'wholefoods', name: 'Whole Foods', priceLevel: 'high' },
      { id: 'kroger', name: 'Kroger', priceLevel: 'low' },
      { id: 'safeway', name: 'Safeway', priceLevel: 'medium' }
    ];
    
    return stores.map((store, index) => ({
      ...store,
      latitude: location.lat + (Math.random() - 0.5) * 0.1,
      longitude: location.lng + (Math.random() - 0.5) * 0.1,
      lastUpdated: new Date()
    }));
  }

  private async buildPriceMatrix(
    items: GroceryItem[],
    stores: Store[]
  ): Promise<Map<string, Map<string, number>>> {
    const matrix = new Map<string, Map<string, number>>();
    
    stores.forEach(store => {
      const storePrices = new Map<string, number>();
      
      items.forEach(item => {
        let basePrice = item.userHistoricalPrice || item.communityAvgPrice || 5;
        
        switch(store.priceLevel) {
          case 'low':
            basePrice *= 0.9;
            break;
          case 'high':
            basePrice *= 1.15;
            break;
          default:
            basePrice *= 1.0;
        }
        
        basePrice += (Math.random() - 0.5) * 0.5;
        
        storePrices.set(item.productNormalized, Math.max(0.5, basePrice));
      });
      
      matrix.set(store.id, storePrices);
    });
    
    return matrix;
  }

  private calculateTravelMatrix(
    stores: Store[],
    userLocation: { lat: number; lng: number }
  ): Map<string, { distance: number; time: number }> {
    const matrix = new Map<string, { distance: number; time: number }>();
    
    stores.forEach(store => {
      const distance = this.calculateDistance(
        userLocation.lat,
        userLocation.lng,
        store.latitude || userLocation.lat,
        store.longitude || userLocation.lng
      );
      
      const time = Math.round(distance * 3);
      
      matrix.set(store.id, { distance, time });
    });
    
    return matrix;
  }

  private calculateDistance(
    lat1: number, 
    lon1: number, 
    lat2: number, 
    lon2: number
  ): number {
    const R = 3959;
    const dLat = this.toRad(lat2 - lat1);
    const dLon = this.toRad(lon2 - lon1);
    const a = 
      Math.sin(dLat/2) * Math.sin(dLat/2) +
      Math.cos(this.toRad(lat1)) * Math.cos(this.toRad(lat2)) *
      Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
  }

  private toRad(deg: number): number {
    return deg * (Math.PI/180);
  }

  private optimizeVisitOrder(
    stores: StoreVisit[],
    travelMatrix: Map<string, { distance: number; time: number }>
  ): StoreVisit[] {
    return stores.sort((a, b) => a.distance - b.distance);
  }

  private estimateTravelCost(distance: number): number {
    const costPerMile = 0.65;
    return distance * costPerMile;
  }

  private calculateUrgency(pattern: PurchasePattern): number {
    const overdueFactor = Math.max(0, 
      (pattern.daysSinceLastPurchase - pattern.averageFrequencyDays) / 
      pattern.averageFrequencyDays
    );
    
    const frequencyFactor = 1 / Math.max(pattern.averageFrequencyDays, 1);
    
    const essentialFactor = anonymizationService.getEssentialScore(pattern.productNormalized);
    
    return (overdueFactor * 0.5) + 
           (frequencyFactor * 0.3) + 
           (essentialFactor * 0.2);
  }

  private getSeasonalFactors(
    patterns: PurchasePattern[], 
    date: Date
  ): Record<string, number> {
    const month = date.getMonth();
    const factors: Record<string, number> = {};
    
    patterns.forEach(pattern => {
      if (pattern.seasonalPattern) {
        if (pattern.seasonalPattern.peakMonths.includes(month)) {
          factors[pattern.productNormalized] = 1.3;
        } else if (pattern.seasonalPattern.offMonths.includes(month)) {
          factors[pattern.productNormalized] = 0.7;
        } else {
          factors[pattern.productNormalized] = 1.0;
        }
      } else {
        factors[pattern.productNormalized] = 1.0;
      }
    });
    
    return factors;
  }

  private formatProductName(normalized: string): string {
    return normalized
      .split(' ')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  }

  private inferUnit(product: string): string {
    const units: Record<string, string> = {
      milk: 'gallon',
      bread: 'loaf',
      eggs: 'dozen',
      butter: 'lb',
      cheese: 'lb',
      meat: 'lb',
      produce: 'lb'
    };
    
    for (const [key, unit] of Object.entries(units)) {
      if (product.toLowerCase().includes(key)) {
        return unit;
      }
    }
    
    return 'unit';
  }

  private getStoreName(storeId: string): string {
    const storeNames: Record<string, string> = {
      walmart: 'Walmart',
      target: 'Target',
      wholefoods: 'Whole Foods',
      kroger: 'Kroger',
      safeway: 'Safeway'
    };
    
    return storeNames[storeId] || storeId;
  }

  private formatDate(date: Date): string {
    return date.toLocaleDateString('en-US', { 
      month: 'short', 
      day: 'numeric', 
      year: 'numeric' 
    });
  }

  private generateId(): string {
    return Date.now().toString(36) + Math.random().toString(36).substr(2);
  }
}

export const optimizationService = new OptimizationService();