import { describe, it, expect } from 'vitest';
import {
  BulkSetProductMappingsSchema,
  BulkSetProductMappingsResultSchema,
} from './product-mapping.schema';

/**
 * Bulk product-mapping API boundary (receipt -> event association, slice 2): the
 * map-many request bounds the batch to 1..50 rows (each a SetProductMapping), and
 * the result reports the saved mappings plus the canonicals that were skipped
 * because their target Item was not in the budget.
 */

describe('BulkSetProductMappingsSchema', () => {
  it('accepts a batch of valid mappings (src defaults to manual)', () => {
    const parsed = BulkSetProductMappingsSchema.safeParse({
      mappings: [
        { prod: 'milk', itemId: 'i1' },
        { prod: 'eggs', itemId: 'i2', src: 'A' },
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
      itemId: 'i1',
    }));
    expect(
      BulkSetProductMappingsSchema.safeParse({ mappings: tooMany }).success,
    ).toBe(false);
  });

  it('rejects a row missing itemId', () => {
    expect(
      BulkSetProductMappingsSchema.safeParse({
        mappings: [{ prod: 'milk' }],
      }).success,
    ).toBe(false);
  });

  it('rejects a row with an empty product', () => {
    expect(
      BulkSetProductMappingsSchema.safeParse({
        mappings: [{ prod: '', itemId: 'i1' }],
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
          itemId: 'i1',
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
