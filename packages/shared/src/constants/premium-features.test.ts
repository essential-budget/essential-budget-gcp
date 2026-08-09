import { describe, it, expect } from 'vitest';
import {
  FEATURE_IDS,
  PREMIUM_FEATURES,
  RESOURCE_LIMITS,
  getPremiumFeatureById,
} from './premium-features';
import { RECEIPT_QUOTA_FREE_LIFETIME } from './receipt-quota';

/**
 * `PREMIUM_FEATURES` is the single source of truth for the upgrade page and for
 * every premium claim in the user documentation. A row that is present but
 * malformed renders as a blank card rather than failing loudly, so the shape
 * assertions here are the only thing standing between a typo and an empty
 * paywall entry in production.
 */
describe('PREMIUM_FEATURES shape', () => {
  it('gives every feature a non-empty name, title and description', () => {
    for (const feature of PREMIUM_FEATURES) {
      expect(feature.id.length).toBeGreaterThan(0);
      expect(feature.name.length).toBeGreaterThan(0);
      expect(feature.title.length).toBeGreaterThan(0);
      expect(feature.description.length).toBeGreaterThan(0);
      expect(feature.icon.length).toBeGreaterThan(0);
      expect(feature.isPremium).toBe(true);
    }
  });

  it('uses a known FEATURE_IDS value for every row', () => {
    const known = new Set<string>(Object.values(FEATURE_IDS));
    for (const feature of PREMIUM_FEATURES) {
      expect(known.has(feature.id)).toBe(true);
    }
  });

  it('lists each feature once', () => {
    const ids = PREMIUM_FEATURES.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps name and title in step', () => {
    // `title` exists only as a backward-compatible alias for `name`. They drift
    // when someone edits one and not the other, and the surface that reads
    // `title` then shows stale copy next to the surface that reads `name`.
    for (const feature of PREMIUM_FEATURES) {
      expect(feature.title).toBe(feature.name);
    }
  });
});

/**
 * Recipe photos, A1 (owner decision 2026-08-01): a LISTED premium feature, so
 * it appears on the upgrade page and in the docs generated from this file.
 * Recipe scanning stays unlisted; the two are deliberately different.
 */
describe('recipe photos is a listed premium feature', () => {
  it('has an entry', () => {
    const feature = getPremiumFeatureById(FEATURE_IDS.RECIPE_PHOTOS);
    expect(feature).toBeDefined();
    expect(feature!.name).toBe('Recipe Photos');
    expect(feature!.isPremium).toBe(true);
  });

  it('states the photo cap from the constant rather than a hardcoded number', () => {
    // The description interpolates RESOURCE_LIMITS.IMAGES_PER_RECIPE. If the
    // cap changes and the copy is hardcoded, the upgrade page promises a limit
    // the server does not enforce, which is the worst direction for that error.
    const feature = getPremiumFeatureById(FEATURE_IDS.RECIPE_PHOTOS);
    expect(feature!.description).toContain(
      String(RESOURCE_LIMITS.IMAGES_PER_RECIPE),
    );
  });

  it('tells free users that viewing is not gated', () => {
    // Upload is premium; viewing a shared or published recipe's photos is not.
    // The paywall copy has to say so, or a free collaborator reads the card as
    // "I cannot see photos at all".
    const feature = getPremiumFeatureById(FEATURE_IDS.RECIPE_PHOTOS);
    expect(feature!.description.toLowerCase()).toContain('free');
  });
});

describe('RESOURCE_LIMITS.IMAGES_PER_RECIPE', () => {
  it('is the ten the plan specifies', () => {
    expect(RESOURCE_LIMITS.IMAGES_PER_RECIPE).toBe(10);
  });
});

/**
 * Receipt-based budgeting, v2 pricing D5 (owner decision 2026-08-08): building
 * or syncing a budget from receipts is a LISTED premium feature, the gating
 * helper behind the sync button's upsell and the backend's requirePremium gate
 * on the sync routes. Scanning (within the free allowance) and every
 * receipt report stay free; the entry has to say so, or a free user reads the
 * card as "receipts are premium now".
 */
describe('receipt-based budgeting is a listed premium feature (D5)', () => {
  it('has an entry', () => {
    const feature = getPremiumFeatureById(FEATURE_IDS.RECEIPT_BUDGET_SYNC);
    expect(feature).toBeDefined();
    expect(feature!.name).toBe('Receipt-Based Budgeting');
    expect(feature!.isPremium).toBe(true);
  });

  it('tells free users that scanning and reports are not gated', () => {
    const feature = getPremiumFeatureById(FEATURE_IDS.RECEIPT_BUDGET_SYNC);
    expect(feature!.description.toLowerCase()).toContain('free');
    expect(feature!.description.toLowerCase()).toContain('report');
  });
});

describe('receipt scanning names the enforced free allowance', () => {
  it('states the free scan count from the quota constant, never hardcoded', () => {
    // The description interpolates RECEIPT_QUOTA_FREE_LIFETIME. Before v2
    // pricing it hardcoded "the free 5", which survived two allowance changes
    // and promised a limit the server did not enforce.
    const feature = getPremiumFeatureById(FEATURE_IDS.RECEIPT_SCANNING);
    expect(feature!.description).toContain(String(RECEIPT_QUOTA_FREE_LIFETIME));
    expect(feature!.description).not.toMatch(/free 5|a month/);
  });
});
