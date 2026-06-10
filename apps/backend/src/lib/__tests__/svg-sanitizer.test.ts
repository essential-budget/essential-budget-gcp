import { describe, test, expect } from 'bun:test';
import { sanitizeSvg } from '../svg-sanitizer';

/**
 * M4 — server-side SVG sanitization on ingest. Also proves DOMPurify + JSDOM
 * run under Bun (the backend sanitizer builds its window lazily on first call).
 */
describe('backend sanitizeSvg (M4)', () => {
  const attacks: Array<[string, string]> = [
    ['onload handler', '<svg onload="alert(1)"><path d="M0 0"/></svg>'],
    ['script tag', '<svg><script>alert(1)</script><path d="M0 0"/></svg>'],
    [
      'foreignObject + onerror',
      '<svg><foreignObject><img src=x onerror="alert(1)"></foreignObject></svg>',
    ],
    [
      'animate onbegin',
      '<svg><animate onbegin="alert(1)" attributeName="x"/></svg>',
    ],
    ['javascript: href', '<svg><image href="javascript:alert(1)"/></svg>'],
    [
      'style @import',
      '<svg><style>@import "https://evil.example/x.css";</style><path d="M0 0"/></svg>',
    ],
  ];

  for (const [name, payload] of attacks) {
    test(`neutralizes ${name}`, () => {
      const clean = sanitizeSvg(payload).toLowerCase();
      expect(clean).not.toContain('onload');
      expect(clean).not.toContain('onerror');
      expect(clean).not.toContain('onbegin');
      expect(clean).not.toContain('<script');
      expect(clean).not.toContain('<foreignobject');
      expect(clean).not.toContain('<animate');
      expect(clean).not.toContain('javascript:');
      expect(clean).not.toContain('<style');
      expect(clean).not.toContain('@import');
    });
  }

  test('preserves a normal icon (path, currentColor, gradient, viewBox)', () => {
    const icon =
      '<svg viewBox="0 0 24 24" fill="currentColor">' +
      '<defs><linearGradient id="g"><stop offset="0%" stop-color="#fff"/></linearGradient></defs>' +
      '<path d="M3 3h18v18H3z" fill="url(#g)"/></svg>';
    const clean = sanitizeSvg(icon);
    expect(clean).toContain('viewBox="0 0 24 24"');
    expect(clean).toContain('fill="currentColor"');
    expect(clean).toContain('<path');
    expect(clean).toContain('linearGradient');
    expect(clean).toContain('url(#g)');
  });

  test('is idempotent', () => {
    const payload = '<svg onload="x"><path d="M0 0"/></svg>';
    const once = sanitizeSvg(payload);
    expect(sanitizeSvg(once)).toBe(once);
  });
});
