import { describe, expect, it } from 'vitest';
import { duplicateWarning } from './duplicateWarning';

const format = (cents: number) => `$${(cents / 100).toFixed(2)}`;

describe('duplicateWarning', () => {
  it('names a typed transaction and stays quiet for a different amount', () => {
    const existing = [{ amount: 8412, date: '2026-05-02T12:00:00.000Z' }];
    expect(
      duplicateWarning(8412, '2026-05-03T12:00:00.000Z', existing, format),
    ).toBe(
      'You entered $84.12 on this event. Saving adds another transaction.',
    );
    expect(
      duplicateWarning(2000, '2026-05-03T12:00:00.000Z', existing, format),
    ).toBeNull();
  });

  it('names a receipt when the existing row has a receipt id', () => {
    expect(
      duplicateWarning(
        8412,
        '2026-05-02',
        [{ amount: 8412, date: '2026-05-02', rcptId: 'r1' }],
        format,
      ),
    ).toContain('A receipt for $84.12');
  });
});
