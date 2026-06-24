import { describe, it, expect } from 'vitest';
import { RecapDelightSchema } from './receipt-recap.schema';

/** Every delight kind carries an unsigned integer (times / cents / receipts /
 * stores), so the value must be a non-negative integer. */
describe('RecapDelightSchema.value', () => {
  it('accepts a non-negative integer (cents)', () => {
    expect(
      RecapDelightSchema.safeParse({ kind: 'biggest-haul', value: 12345 })
        .success,
    ).toBe(true);
  });

  it('rejects a negative value', () => {
    expect(
      RecapDelightSchema.safeParse({ kind: 'biggest-haul', value: -1 }).success,
    ).toBe(false);
  });

  it('rejects a fractional value', () => {
    expect(
      RecapDelightSchema.safeParse({
        kind: 'most-bought',
        name: 'Milk',
        value: 1.5,
      }).success,
    ).toBe(false);
  });
});
