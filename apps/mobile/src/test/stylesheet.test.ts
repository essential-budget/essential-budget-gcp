/**
 * The stylesheet-test helpers themselves: a selector that is missing or a
 * rule that never closes must fail loudly, never pass on an empty body.
 */
import { describe, it, expect } from 'vitest';
import { readStylesheet, ruleBody } from './stylesheet';

const scss = `
.a {
  color: red;
  &__b {
    margin: 0;
  }
}
.c { padding: 0; }
`;

describe('ruleBody', () => {
  it('returns the braces-balanced body of the first matching rule, searching from an offset', () => {
    expect(ruleBody(scss, '.a {')).toContain('&__b {');
    expect(ruleBody(scss, '&__b {', scss.indexOf('.a {'))).toBe(
      '{\n    margin: 0;\n  }',
    );
    expect(ruleBody(scss, '.c {')).toBe('{ padding: 0; }');
  });

  it('throws when the selector is absent', () => {
    expect(() => ruleBody(scss, '.nope {')).toThrow('rule .nope { not found');
  });

  it('throws when the rule never closes', () => {
    expect(() => ruleBody('.open { color: red;', '.open {')).toThrow(
      'unterminated rule .open {',
    );
  });
});

describe('readStylesheet', () => {
  it('reads a file beside the caller', () => {
    expect(readStylesheet(__dirname, 'stylesheet.ts')).toContain(
      'export function ruleBody',
    );
  });
});
