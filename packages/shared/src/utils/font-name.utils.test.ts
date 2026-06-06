import { describe, it, expect } from 'vitest';
import { isSafeFontName } from './font-name.utils';

describe('isSafeFontName (M6 — CSS-injection-safe font names)', () => {
  it('accepts legitimate font names', () => {
    const valid = [
      'Open Sans',
      'Roboto',
      'Press Start 2P', // digits + spaces
      'Playfair Display',
      'IBM Plex Sans',
      'sans-serif', // hyphenated system keyword
      'system-ui',
      'Georgia',
      'A'.repeat(50), // max length
    ];
    for (const name of valid) {
      expect(isSafeFontName(name), name).toBe(true);
    }
  });

  it('rejects names that break out of the CSS string/declaration context', () => {
    const malicious = [
      'Arial"; }', // close string + declaration
      'Arial", system-ui; } body { display: none } .x{ content:"',
      'a;b',
      'a{b}',
      'a}b',
      'a(b)',
      '<script>',
      'url(x)',
      'a\\b',
      'line\nbreak',
      "single'quote",
      '', // empty
      'A'.repeat(51), // over max length
    ];
    for (const name of malicious) {
      expect(isSafeFontName(name), JSON.stringify(name)).toBe(false);
    }
  });

  it('rejects non-string values', () => {
    expect(isSafeFontName(undefined)).toBe(false);
    expect(isSafeFontName(null)).toBe(false);
    expect(isSafeFontName(123)).toBe(false);
    expect(isSafeFontName({})).toBe(false);
  });
});
