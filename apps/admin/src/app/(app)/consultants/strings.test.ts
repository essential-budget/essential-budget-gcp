import { describe, expect, it } from 'vitest';
import { CONSULTANT_STRINGS } from './strings';

const FORBIDDEN_PATTERNS = [
  /\bhours?\b/i,
  /\bminutes?\b/i,
  /\bdays?\b/i,
  /\bwithin\b/i,
  /\bguarantee/i,
  /\bsoon\b/i,
];

function flatten(value: unknown, path: string): Array<[string, string]> {
  if (typeof value === 'string') return [[path, value]];
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) =>
      flatten(child, path ? `${path}.${key}` : key),
    );
  }
  throw new Error(`Unexpected entry at ${path}: ${typeof value}`);
}

const TABLE = flatten(CONSULTANT_STRINGS, '');

describe('CONSULTANT_STRINGS', () => {
  it('has entries, every one a non-empty string', () => {
    expect(TABLE.length).toBeGreaterThan(10);
    for (const [path, text] of TABLE) {
      expect(text.trim(), path).not.toBe('');
    }
  });

  it.each(FORBIDDEN_PATTERNS.map((pattern) => [pattern.source, pattern]))(
    'promises no response time (%s)',
    (_label, pattern) => {
      const offenders = TABLE.filter(([, text]) =>
        (pattern as RegExp).test(text),
      ).map(([path]) => path);
      expect(offenders).toEqual([]);
    },
  );
});
