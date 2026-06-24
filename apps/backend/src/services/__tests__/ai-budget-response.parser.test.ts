import { describe, test, expect } from 'bun:test';
import {
  parseAiBudgetResponse,
  aiResponseSeemsTruncated,
} from '../ai-budget-response.parser';

describe('parseAiBudgetResponse', () => {
  test('parses plain JSON', () => {
    const r = parseAiBudgetResponse('{"name":"Groceries"}', {
      exposeRaw: false,
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data).toEqual({ name: 'Groceries' });
  });

  test('strips a markdown code fence', () => {
    const r = parseAiBudgetResponse('```json\n{"a":1}\n```', {
      exposeRaw: false,
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data).toEqual({ a: 1 });
  });

  test('tolerates a truncated closing fence', () => {
    const r = parseAiBudgetResponse('```json\n{"a":1}', { exposeRaw: false });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data).toEqual({ a: 1 });
  });

  test('falls back to the first {...} block in surrounding prose', () => {
    const r = parseAiBudgetResponse('Here you go: {"a":1} hope that helps', {
      exposeRaw: false,
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data).toEqual({ a: 1 });
  });

  test('422 + no-JSON message when there is no object at all', () => {
    const r = parseAiBudgetResponse('sorry, I cannot help', {
      exposeRaw: false,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(422);
      expect(r.body.details).toBe('No JSON structure found in AI response');
    }
  });

  test('422 + invalid-format message when the {...} block is unparseable', () => {
    const r = parseAiBudgetResponse('text {not: valid, json} more', {
      exposeRaw: false,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(422);
      expect(r.body.details).toBe(
        'The AI generated an invalid response format',
      );
    }
  });

  test('echoes rawResponse only when exposeRaw is true', () => {
    const dev = parseAiBudgetResponse('garbage', { exposeRaw: true });
    const prod = parseAiBudgetResponse('garbage', { exposeRaw: false });
    if (!dev.ok) expect(dev.body.rawResponse).toBe('garbage');
    if (!prod.ok) expect(prod.body.rawResponse).toBeUndefined();
  });

  test('rawResponse echoes at most 500 chars of the original content', () => {
    const r = parseAiBudgetResponse('x'.repeat(1000), { exposeRaw: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.body.rawResponse).toHaveLength(500);
  });
});

describe('aiResponseSeemsTruncated', () => {
  test('true when the text does not end in a brace or fence', () => {
    expect(aiResponseSeemsTruncated('{"a":1')).toBe(true);
  });
  test('false for a well-formed object or a closed fence', () => {
    expect(aiResponseSeemsTruncated('{"a":1}')).toBe(false);
    expect(aiResponseSeemsTruncated('```json\n{"a":1}\n```')).toBe(false);
  });
});
