import { describe, it, expect } from 'bun:test';
import { secretEquals } from '../secret-equals';

describe('secretEquals', () => {
  it('is true only for a byte-identical secret', () => {
    expect(secretEquals('local-dev-admin-key', 'local-dev-admin-key')).toBe(
      true,
    );
    expect(secretEquals('local-dev-admin-key', 'local-dev-admin-kez')).toBe(
      false,
    );
  });

  it('is false on a length mismatch (prefix, suffix, empty)', () => {
    expect(secretEquals('abc', 'abcd')).toBe(false);
    expect(secretEquals('abcd', 'abc')).toBe(false);
    expect(secretEquals('', 'abc')).toBe(false);
    expect(secretEquals('abc', '')).toBe(false);
  });

  it('fails closed when either side is missing', () => {
    expect(secretEquals(undefined, 'abc')).toBe(false);
    expect(secretEquals('abc', undefined)).toBe(false);
    expect(secretEquals(undefined, undefined)).toBe(false);
    // Two empty strings are "equal" but there is no secret to match: closed.
    expect(secretEquals('', '')).toBe(false);
  });

  it('compares bytes, not code units (multi-byte characters)', () => {
    expect(secretEquals('clé', 'clé')).toBe(true);
    expect(secretEquals('clé', 'cle')).toBe(false);
  });
});
