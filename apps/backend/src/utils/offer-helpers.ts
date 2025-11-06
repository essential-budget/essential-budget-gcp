/**
 * Offer Helpers
 *
 * Utility functions for offer detection and processing.
 * Single Responsibility: Helper functions for offer manipulation and calculation.
 */

import type { OfferResult } from '../services/offer-analyzer.service';

/**
 * Fisher-Yates shuffle algorithm for random array shuffling
 * Used to randomly select offers instead of always showing highest-commission ones
 */
export function shuffleArray<T>(array: T[]): T[] {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

/**
 * Filter offers to max 2 per category and shuffle for fair distribution
 * After normalization, all offers are OfferResult with purposeCategory
 */
export function filterAndShuffleOffers(offers: OfferResult[]): OfferResult[] {
  const offersByCategory = new Map<string, OfferResult[]>();

  offers.forEach((opp) => {
    const category = opp.purposeCategory || 'other';

    if (!offersByCategory.has(category)) {
      offersByCategory.set(category, []);
    }
    offersByCategory.get(category)!.push(opp);
  });

  // Take random 2 from each category (ensures all offers get shown over time)
  return Array.from(offersByCategory.entries())
    .sort(([catA], [catB]) => catA.localeCompare(catB)) // Sort categories alphabetically
    .flatMap(([_category, categoryOpps]) => {
      return shuffleArray(categoryOpps).slice(0, 2); // Random 2 per category
    });
}

/**
 * Merge and deduplicate offers from multiple sources
 * Normalizes deterministic offers to OfferResult format for consistency
 */
export function mergeAndDeduplicateOffers(
  deterministicOpps: OfferResult[],
  aiOpps: OfferResult[],
): OfferResult[] {
  const seen = new Set<string>();
  const merged: OfferResult[] = [];

  // Add deterministic offers first (higher quality)
  for (const opp of deterministicOpps) {
    const key = opp.id;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(opp);
    }
  }

  // Add AI offers that weren't already found
  for (const opp of aiOpps) {
    const key = opp.id;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(opp);
    }
  }

  return merged;
}

/**
 * Calculate conservative total savings
 * If multiple offers have same purposeCategory, only count LOWEST savings (conservative)
 * Example: Two loan refinancing options showing $1000 and $800 in savings
 * User can only refinance once, so we count the lower $800 (more realistic)
 */
export function calculateConservativeSavings(offers: OfferResult[]): number {
  const savingsByPurpose = new Map<string, number>();

  offers.forEach((opp) => {
    const purpose = opp.purposeCategory || opp.id; // Use ID if no purposeCategory
    const currentMin = savingsByPurpose.get(purpose);

    if (currentMin === undefined) {
      savingsByPurpose.set(purpose, opp.savings || 0);
    } else {
      // Use MIN instead of MAX for conservative estimate
      savingsByPurpose.set(purpose, Math.min(currentMin, opp.savings || 0));
    }
  });

  // Sum the min savings per purpose category
  return Array.from(savingsByPurpose.values()).reduce(
    (sum, savings) => sum + savings,
    0,
  );
}
