import { describe, it, expect } from 'vitest';
import type { ProposedLine } from '@my-eb-app/shared/schemas/budget-tracker';
import { collapseReceiptLines } from './collapseReceiptLines';

function line(
  p: Partial<ProposedLine> & { id: string; tot: number },
): ProposedLine {
  return { taxonomyVer: 1, ...p };
}

describe('collapseReceiptLines', () => {
  it('returns an empty list for no lines', () => {
    expect(collapseReceiptLines([])).toEqual([]);
  });

  it('leaves a distinct line as a single-count group (no quantity)', () => {
    const out = collapseReceiptLines([
      line({ id: 'a', nm: 'Organic Carrots', prod: 'carrots', tot: 262 }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      key: 'a',
      nm: 'Organic Carrots',
      prod: 'carrots',
      count: 1,
      unit: 262,
      total: 262,
      ids: ['a'],
    });
  });

  it('merges identical copies into one group with a quantity and summed total', () => {
    const out = collapseReceiptLines([
      line({ id: 'a1', nm: 'Organic Avocado', prod: 'avocado', tot: 436 }),
      line({ id: 'a2', nm: 'Organic Avocado', prod: 'avocado', tot: 436 }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      key: 'a1',
      nm: 'Organic Avocado',
      count: 2,
      unit: 436,
      total: 872,
      ids: ['a1', 'a2'],
    });
  });

  it('combines the total as a sum of cents (never unit * count drift)', () => {
    // Three at 116c -> 348c. Summing the stored cents must equal the bucket math.
    const out = collapseReceiptLines([
      line({ id: 't1', nm: 'Triple Bean', prod: 'triple-bean', tot: 116 }),
      line({ id: 't2', nm: 'Triple Bean', prod: 'triple-bean', tot: 116 }),
      line({ id: 't3', nm: 'Triple Bean', prod: 'triple-bean', tot: 116 }),
    ]);
    expect(out[0].count).toBe(3);
    expect(out[0].total).toBe(348);
  });

  it('groups non-adjacent duplicates and emits each group at its first position', () => {
    const out = collapseReceiptLines([
      line({ id: 't1', nm: 'Triple Bean', prod: 'triple-bean', tot: 116 }),
      line({ id: 'b1', nm: 'Black Beans', prod: 'black-beans', tot: 116 }),
      line({ id: 't2', nm: 'Triple Bean', prod: 'triple-bean', tot: 116 }),
      line({ id: 't3', nm: 'Triple Bean', prod: 'triple-bean', tot: 116 }),
      line({ id: 'b2', nm: 'Black Beans', prod: 'black-beans', tot: 116 }),
    ]);
    expect(out.map((g) => [g.nm, g.count, g.total])).toEqual([
      ['Triple Bean', 3, 348],
      ['Black Beans', 2, 232],
    ]);
    expect(out[0].ids).toEqual(['t1', 't2', 't3']);
    expect(out[1].ids).toEqual(['b1', 'b2']);
  });

  it('does NOT merge the same product at different prices (one on sale)', () => {
    const out = collapseReceiptLines([
      line({ id: 'a1', nm: 'Avocado', prod: 'avocado', tot: 436 }),
      line({ id: 'a2', nm: 'Avocado', prod: 'avocado', tot: 300 }),
    ]);
    expect(out).toHaveLength(2);
    expect(out.map((g) => [g.unit, g.count])).toEqual([
      [436, 1],
      [300, 1],
    ]);
  });

  it('does NOT merge different products that share a price', () => {
    const out = collapseReceiptLines([
      line({ id: 't', nm: 'Triple Bean', prod: 'triple-bean', tot: 116 }),
      line({ id: 'b', nm: 'Black Beans', prod: 'black-beans', tot: 116 }),
    ]);
    expect(out).toHaveLength(2);
  });

  it('falls back to the display name when there is no canonical product key', () => {
    const out = collapseReceiptLines([
      line({ id: 'x1', nm: 'Face Tissue', tot: 224 }),
      line({ id: 'x2', nm: 'Face Tissue', tot: 224 }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ nm: 'Face Tissue', count: 2, total: 448 });
  });

  it('keeps a prod-tagged line and a name-only line separate even when they look alike', () => {
    // One copy canonicalized, one not: grouping by prod-vs-name keeps mapping
    // correct (the name-only copy has no mapping key to ride the other).
    const out = collapseReceiptLines([
      line({ id: 'm1', nm: 'MILK', prod: 'milk', tot: 399 }),
      line({ id: 'm2', nm: 'MILK', tot: 399 }),
    ]);
    expect(out).toHaveLength(2);
  });

  it('preserves the original order of distinct lines', () => {
    const out = collapseReceiptLines([
      line({ id: '1', nm: 'Avocado', prod: 'avocado', tot: 436 }),
      line({ id: '2', nm: 'Carrots', prod: 'carrots', tot: 262 }),
      line({ id: '3', nm: 'Bananas', prod: 'bananas', tot: 360 }),
    ]);
    expect(out.map((g) => g.nm)).toEqual(['Avocado', 'Carrots', 'Bananas']);
  });
});
