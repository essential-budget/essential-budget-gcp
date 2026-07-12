import { describe, it, expect } from 'vitest';
import {
  BulkSetProductMappingsSchema,
  BulkSetProductMappingsResultSchema,
  ProductFlowMappingSchema,
  ProductMappingSuggestionSchema,
  SetProductMappingSchema,
} from './product-mapping.schema';

/**
 * Bulk product-mapping API boundary (receipt -> event association, slice 2): the
 * map-many request bounds the batch to 1..50 rows (each a SetProductMapping), and
 * the result reports the saved mappings plus the canonicals that were skipped
 * because their target Flow was not in the budget.
 *
 * Slice 5.1 (complete rename, L5): the wire speaks `flowId` ONLY. The slice 3.2
 * dual-key window (`itemId` twins) is closed - a legacy `itemId`-keyed request
 * no longer identifies a target Flow and must reject.
 */

describe('BulkSetProductMappingsSchema', () => {
  it('accepts a batch of valid mappings (src defaults to manual)', () => {
    const parsed = BulkSetProductMappingsSchema.safeParse({
      mappings: [
        { prod: 'milk', flowId: 'i1' },
        { prod: 'eggs', flowId: 'i2', src: 'A' },
      ],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.mappings[0]!.src).toBe('M'); // default
    expect(parsed.success && parsed.data.mappings[1]!.src).toBe('A');
  });

  it('rejects an empty batch (min 1)', () => {
    expect(
      BulkSetProductMappingsSchema.safeParse({ mappings: [] }).success,
    ).toBe(false);
  });

  it('rejects a batch over 50 rows', () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => ({
      prod: `p${i}`,
      flowId: 'i1',
    }));
    expect(
      BulkSetProductMappingsSchema.safeParse({ mappings: tooMany }).success,
    ).toBe(false);
  });

  it('rejects a row missing flowId', () => {
    expect(
      BulkSetProductMappingsSchema.safeParse({
        mappings: [{ prod: 'milk' }],
      }).success,
    ).toBe(false);
  });

  it('rejects a row with an empty product', () => {
    expect(
      BulkSetProductMappingsSchema.safeParse({
        mappings: [{ prod: '', flowId: 'i1' }],
      }).success,
    ).toBe(false);
  });
});

describe('BulkSetProductMappingsResultSchema', () => {
  it('accepts saved mappings plus skipped canonicals', () => {
    const parsed = BulkSetProductMappingsResultSchema.safeParse({
      mappings: [
        {
          id: 'm1',
          bgt: 'b1',
          prod: 'milk',
          taxonomyVer: 1,
          flowId: 'i1',
          src: 'M',
          cre: '2026-06-25T00:00:00Z',
          upd: '2026-06-25T00:00:00Z',
          ver: 1,
        },
      ],
      skipped: ['caviar'],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.skipped).toEqual(['caviar']);
  });

  it('accepts an all-skipped result with no saved mappings', () => {
    const parsed = BulkSetProductMappingsResultSchema.safeParse({
      mappings: [],
      skipped: ['milk', 'eggs'],
    });
    expect(parsed.success).toBe(true);
  });
});

describe('SetProductMappingSchema (flowId only, slice 5.1)', () => {
  it('accepts flowId', () => {
    const parsed = SetProductMappingSchema.safeParse({
      prod: 'milk',
      flowId: 'i1',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects the retired legacy itemId alone (no target Flow)', () => {
    const parsed = SetProductMappingSchema.safeParse({
      prod: 'milk',
      itemId: 'i1',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a row carrying no flowId', () => {
    expect(SetProductMappingSchema.safeParse({ prod: 'milk' }).success).toBe(
      false,
    );
  });

  it('rejects an empty flowId (min 1)', () => {
    expect(
      SetProductMappingSchema.safeParse({ prod: 'milk', flowId: '' }).success,
    ).toBe(false);
  });

  it('BulkSetProductMappingsSchema applies the same rules per row', () => {
    expect(
      BulkSetProductMappingsSchema.safeParse({
        mappings: [
          { prod: 'milk', flowId: 'i1' },
          { prod: 'eggs', flowId: 'i2' },
        ],
      }).success,
    ).toBe(true);
    expect(
      BulkSetProductMappingsSchema.safeParse({
        mappings: [{ prod: 'milk', itemId: 'i2' }],
      }).success,
    ).toBe(false);
  });
});

describe('ProductFlowMappingSchema (flowId only, slice 5.1)', () => {
  const base = {
    id: 'm1',
    bgt: 'b1',
    prod: 'milk',
    taxonomyVer: 1,
    flowId: 'i1',
    src: 'M',
    cre: '2026-06-25T00:00:00Z',
    upd: '2026-06-25T00:00:00Z',
    ver: 1,
  };

  it('parses a flowId-keyed mapping', () => {
    const parsed = ProductFlowMappingSchema.safeParse(base);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.flowId).toBe('i1');
  });

  it('rejects a legacy payload carrying only the retired itemId key', () => {
    const { flowId: _flowId, ...legacy } = base;
    const parsed = ProductFlowMappingSchema.safeParse({
      ...legacy,
      itemId: 'i1',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('ProductMappingSuggestionSchema (flowId only, slice 5.1)', () => {
  it('parses a suggestion, including the null no-match shape', () => {
    const withMatch = ProductMappingSuggestionSchema.safeParse({
      prod: 'milk',
      flowId: 'i1',
      confidence: 0.9,
    });
    expect(withMatch.success).toBe(true);
    const noMatch = ProductMappingSuggestionSchema.safeParse({
      prod: 'milk',
      flowId: null,
      confidence: 0,
    });
    expect(noMatch.success).toBe(true);
  });

  it('rejects a suggestion missing flowId', () => {
    expect(
      ProductMappingSuggestionSchema.safeParse({
        prod: 'milk',
        itemId: 'i1',
        confidence: 0.9,
      }).success,
    ).toBe(false);
  });
});
