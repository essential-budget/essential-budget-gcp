/**
 * Unit tests: product-clarify core (post-scan clarify dialog). Covers the
 * prompt build (taxonomy block + one entry per product) and the output
 * validation: real taxonomy entries survive, `other` and off-taxonomy
 * inventions degrade to null, case/whitespace normalize, duplicates and
 * malformed output degrade gracefully to null in input order.
 */

import { describe, it, expect } from 'bun:test';
import {
  buildClarifyMessages,
  parseAndValidateClarifyMatches,
} from '../receipt/product-clarify.core';

const PRODUCTS = [
  { id: 'l1', nm: 'shower curtain rings' },
  { id: 'l2', nm: 'mystery item 12ct' },
];

describe('buildClarifyMessages', () => {
  it('lists every product with its id and embeds the taxonomy', () => {
    const messages = buildClarifyMessages(PRODUCTS);
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe('system');
    // The fixed taxonomy is the candidate list; `other` is banned as an answer.
    expect(messages[0].content).toContain('"other" is never an answer');
    expect(messages[1].content).toContain('id: l1');
    expect(messages[1].content).toContain('"shower curtain rings"');
    expect(messages[1].content).toContain('id: l2');
  });
});

describe('parseAndValidateClarifyMatches', () => {
  it('keeps real taxonomy entries and normalizes case/whitespace', () => {
    const out = parseAndValidateClarifyMatches(
      JSON.stringify({
        matches: [
          { id: 'l1', canonical: '  Facial Tissue ' },
          { id: 'l2', canonical: null },
        ],
      }),
      PRODUCTS,
    );
    expect(out).toEqual([
      { id: 'l1', prod: 'facial tissue' },
      { id: 'l2', prod: null },
    ]);
  });

  it('degrades `other` and off-taxonomy inventions to null', () => {
    const out = parseAndValidateClarifyMatches(
      JSON.stringify({
        matches: [
          { id: 'l1', canonical: 'other' },
          { id: 'l2', canonical: 'flux capacitors' },
        ],
      }),
      PRODUCTS,
    );
    expect(out).toEqual([
      { id: 'l1', prod: null },
      { id: 'l2', prod: null },
    ]);
  });

  it('keeps the first answer for a duplicated id and fills dropped ids with null', () => {
    const out = parseAndValidateClarifyMatches(
      JSON.stringify({
        matches: [
          { id: 'l1', canonical: 'facial tissue' },
          { id: 'l1', canonical: 'toilet paper' },
          // l2 dropped by the model entirely.
        ],
      }),
      PRODUCTS,
    );
    expect(out).toEqual([
      { id: 'l1', prod: 'facial tissue' },
      { id: 'l2', prod: null },
    ]);
  });

  it('degrades malformed model output to all-null in input order', () => {
    expect(parseAndValidateClarifyMatches('not json at all', PRODUCTS)).toEqual(
      [
        { id: 'l1', prod: null },
        { id: 'l2', prod: null },
      ],
    );
    expect(
      parseAndValidateClarifyMatches(JSON.stringify({ nope: true }), PRODUCTS),
    ).toEqual([
      { id: 'l1', prod: null },
      { id: 'l2', prod: null },
    ]);
  });
});
