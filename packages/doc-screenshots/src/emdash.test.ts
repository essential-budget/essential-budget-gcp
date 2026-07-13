import { describe, expect, it } from 'vitest';
import { assertNoEmDash } from './emdash';

describe('assertNoEmDash', () => {
  it('accepts plain hyphens', () => {
    expect(() => assertNoEmDash('Light - default')).not.toThrow();
  });

  it('rejects both forbidden Unicode dash characters', () => {
    expect(() =>
      assertNoEmDash(`Bad${String.fromCodePoint(0x2014)}text`),
    ).toThrow('forbidden Unicode dash');
    expect(() =>
      assertNoEmDash(`Bad${String.fromCodePoint(0x2013)}text`, 'Alt text'),
    ).toThrow('Alt text contains');
  });
});
