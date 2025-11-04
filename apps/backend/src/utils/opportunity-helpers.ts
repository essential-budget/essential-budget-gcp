/**
 * Opportunity Helpers
 *
 * Utility functions for opportunity detection and processing.
 * Single Responsibility: Helper functions for opportunity manipulation and calculation.
 */

import type { OpportunityResult } from '../services/opportunity-analyzer.service';

/**
 * Fisher-Yates shuffle algorithm for random array shuffling
 * Used to randomly select opportunities instead of always showing highest-commission ones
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
 * Filter opportunities to max 2 per category and shuffle for fair distribution
 * After normalization, all opportunities are OpportunityResult with purposeCategory
 */
export function filterAndShuffleOpportunities(opportunities: OpportunityResult[]): OpportunityResult[] {
  const opportunitiesByCategory = new Map<string, OpportunityResult[]>();

  opportunities.forEach(opp => {
    const category = opp.purposeCategory || 'other';

    if (!opportunitiesByCategory.has(category)) {
      opportunitiesByCategory.set(category, []);
    }
    opportunitiesByCategory.get(category)!.push(opp);
  });

  // Take random 2 from each category (ensures all opportunities get shown over time)
  return Array.from(opportunitiesByCategory.entries())
    .sort(([catA], [catB]) => catA.localeCompare(catB)) // Sort categories alphabetically
    .flatMap(([_category, categoryOpps]) => {
      return shuffleArray(categoryOpps).slice(0, 2); // Random 2 per category
    });
}

/**
 * Merge and deduplicate opportunities from multiple sources
 * Normalizes deterministic opportunities to OpportunityResult format for consistency
 */
export function mergeAndDeduplicateOpportunities(
  deterministicOpps: OpportunityResult[],
  aiOpps: OpportunityResult[]
): OpportunityResult[] {
  const seen = new Set<string>();
  const merged: OpportunityResult[] = [];

  // Add deterministic opportunities first (higher quality)
  for (const opp of deterministicOpps) {
    const key = opp.id;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(opp);
    }
  }

  // Add AI opportunities that weren't already found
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
 * If multiple opportunities have same purposeCategory, only count LOWEST savings (conservative)
 * Example: Two loan refinancing options showing $1000 and $800 in savings
 * User can only refinance once, so we count the lower $800 (more realistic)
 */
export function calculateConservativeSavings(opportunities: OpportunityResult[]): number {
  const savingsByPurpose = new Map<string, number>();

  opportunities.forEach((opp) => {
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
    0
  );
}
