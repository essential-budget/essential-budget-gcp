import { describe, it, expect } from 'bun:test';
import { escapeHtml } from '../html';

describe('escapeHtml', () => {
  it('escapes each of the five HTML metacharacters', () => {
    expect(escapeHtml('&')).toBe('&amp;');
    expect(escapeHtml('<')).toBe('&lt;');
    expect(escapeHtml('>')).toBe('&gt;');
    expect(escapeHtml('"')).toBe('&quot;');
    expect(escapeHtml("'")).toBe('&#039;');
  });

  it('escapes the ampersand first, so an already-escaped entity is not doubled back into markup', () => {
    // `&lt;` in the input must come out as text (`&amp;lt;`), not as `<`.
    expect(escapeHtml('&lt;')).toBe('&amp;lt;');
    expect(escapeHtml('a & b <c> "d" \'e\'')).toBe(
      'a &amp; b &lt;c&gt; &quot;d&quot; &#039;e&#039;',
    );
  });

  it('round-trips: no metacharacter survives in the output', () => {
    const escaped = escapeHtml('<script>alert("x") && \'y\'</script>');
    expect(escaped).not.toMatch(/[<>"']/);
    expect(escaped).not.toMatch(/&(?!amp;|lt;|gt;|quot;|#039;)/);
  });

  it('leaves ordinary text, digits and unicode untouched', () => {
    expect(escapeHtml('Hello, wörld 123')).toBe('Hello, wörld 123');
    expect(escapeHtml('')).toBe('');
  });
});
