import { describe, expect, it } from 'vitest';
import {
  CANONICAL_CATEGORY_TREE,
  CANONICAL_CATEGORY_TREE_VERSION,
  flattenCanonicalCategories,
} from './canonical-categories';
import { BudgetingIcons } from './BudgetingIcons';

const VALID_ICONS = new Set<string>(Object.values(BudgetingIcons));

describe('CANONICAL_CATEGORY_TREE', () => {
  it('is versioned (bump on any node change)', () => {
    expect(CANONICAL_CATEGORY_TREE_VERSION).toBe(1);
  });

  it('uses names that are unique case-insensitively across BOTH levels (migration 003 uniqueness is per budget, not per parent)', () => {
    const names = flattenCanonicalCategories().map((r) => r.nm.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it('uses only icons the mobile budgeting icon map can resolve', () => {
    for (const row of flattenCanonicalCategories()) {
      expect(VALID_ICONS.has(row.icn), `icon ${row.icn} (${row.nm})`).toBe(
        true,
      );
    }
  });

  it('fits the backup schema name limits (1-50 chars)', () => {
    for (const row of flattenCanonicalCategories()) {
      expect(row.nm.length).toBeGreaterThanOrEqual(1);
      expect(row.nm.length).toBeLessThanOrEqual(50);
    }
  });

  it('has exactly one income root and expense everywhere else', () => {
    const income = CANONICAL_CATEGORY_TREE.filter((c) => c.typ === 'I');
    expect(income.map((c) => c.nm)).toEqual(['Income']);
    for (const category of CANONICAL_CATEGORY_TREE) {
      expect(['I', 'E']).toContain(category.typ);
    }
  });

  it('contains the E3 minimum expansion: Utilities split into Electric/Water/Natural Gas/Internet/Phone', () => {
    const utilities = CANONICAL_CATEGORY_TREE.find((c) => c.nm === 'Utilities');
    expect(utilities).toBeDefined();
    expect(utilities!.sub.map((s) => s.nm)).toEqual([
      'Electric',
      'Water',
      'Natural Gas',
      'Internet',
      'Phone',
    ]);
  });

  it('contains the E3 minimum expansion: new top-level categories', () => {
    const topLevel = CANONICAL_CATEGORY_TREE.map((c) => c.nm);
    for (const nm of [
      'Personal Care',
      'Fitness',
      'Education',
      'Travel',
      'Gifts',
      'Kids',
    ]) {
      expect(topLevel).toContain(nm);
    }
  });

  it('keeps the existing Sample Budget structure', () => {
    const topLevel = CANONICAL_CATEGORY_TREE.map((c) => c.nm);
    for (const nm of [
      'Housing',
      'Utilities',
      'Food',
      'Transportation',
      'Insurance',
      'Healthcare',
      'Services',
      'Pets',
      'Entertainment',
      'Holiday',
      'Transfers',
    ]) {
      expect(topLevel).toContain(nm);
    }
    const byName = new Map(CANONICAL_CATEGORY_TREE.map((c) => [c.nm, c]));
    expect(byName.get('Entertainment')!.sub.map((s) => s.nm)).toContain(
      'Subscriptions',
    );
    expect(byName.get('Holiday')!.sub.map((s) => s.nm)).toContain('Christmas');
    expect(byName.get('Transfers')!.sub.map((s) => s.nm)).toEqual([
      'Emergency Fund',
      'Savings',
    ]);
  });
});

describe('flattenCanonicalCategories', () => {
  it('emits every parent before its subcategories, with par by name', () => {
    const rows = flattenCanonicalCategories();
    const seen = new Set<string>();
    for (const row of rows) {
      if (row.par) {
        expect(seen.has(row.par), `${row.nm} after parent ${row.par}`).toBe(
          true,
        );
      }
      seen.add(row.nm);
    }
  });

  it('resolves every par to a TOP-LEVEL category (the tree is strictly two levels)', () => {
    const topLevel = new Set(CANONICAL_CATEGORY_TREE.map((c) => c.nm));
    for (const row of flattenCanonicalCategories()) {
      if (row.par !== undefined) {
        expect(topLevel.has(row.par), `${row.nm} -> ${row.par}`).toBe(true);
      }
    }
  });

  it('gives every subcategory its parent type (the repository enforces type equality on parent links)', () => {
    const typeOf = new Map(
      CANONICAL_CATEGORY_TREE.map((c) => [c.nm, c.typ] as const),
    );
    for (const row of flattenCanonicalCategories()) {
      if (row.par !== undefined) {
        expect(row.typ).toBe(typeOf.get(row.par)!);
      }
    }
  });

  it('covers the whole tree (every node exactly once)', () => {
    const expected = CANONICAL_CATEGORY_TREE.reduce(
      (n, c) => n + 1 + c.sub.length,
      0,
    );
    expect(flattenCanonicalCategories()).toHaveLength(expected);
  });

  it('returns a fresh array each call (callers may not share mutable state)', () => {
    const a = flattenCanonicalCategories();
    const b = flattenCanonicalCategories();
    expect(a).not.toBe(b);
    expect(a).toEqual(b);
  });
});
