import { describe, it, expect } from 'vitest';
import { AddReceiptsToListSchema } from './shopping-list.schema';

/**
 * AddReceiptsToListSchema (D16): the add-receipts payload. Bounds matter because
 * the route fetches one receipt per id, so the 1..20 limit caps the fan-out.
 */
describe('AddReceiptsToListSchema', () => {
  it('accepts 1 to 20 receipt ids', () => {
    expect(
      AddReceiptsToListSchema.safeParse({ receiptIds: ['a', 'b'] }).success,
    ).toBe(true);
  });

  it('rejects an empty list (must add at least one)', () => {
    expect(AddReceiptsToListSchema.safeParse({ receiptIds: [] }).success).toBe(
      false,
    );
  });

  it('rejects more than 20 receipts', () => {
    expect(
      AddReceiptsToListSchema.safeParse({
        receiptIds: Array.from({ length: 21 }, (_, i) => `r${i}`),
      }).success,
    ).toBe(false);
  });
});
