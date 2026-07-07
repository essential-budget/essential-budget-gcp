/**
 * Unit tests for the pure AI-suggestion logic (M4, Step 6): prompt building and,
 * most importantly, resolving the model's INDEX output back to real Item ids -
 * the out-of-range guard, confidence clamping, input-order alignment, and
 * graceful degradation on malformed JSON. Item ids are real UUIDs here (the
 * production shape): the model only ever emits small integers, so it never has
 * to transcribe a UUID - the failure mode that made "Suggest with AI" map
 * nothing.
 */

import { describe, test, expect } from 'bun:test';
import {
  buildSuggestMessages,
  parseAndValidateSuggestions,
} from '../shopping/product-mapping-suggest.core';

const GROCERIES = '3f2b8c1a-9e4d-4a7b-8c2e-1d5f6a7b9c0e';
const HOME = '7a1c4d2e-5b6f-4c3a-9d8e-2f1a3b4c5d6e';
const items = [
  { id: GROCERIES, nm: 'Weekly groceries', catNm: 'Food', typ: 'E' },
  { id: HOME, nm: 'Home supplies', catNm: 'Household', typ: 'E' },
];
const products = [
  { prod: 'milk', nm: 'Whole Milk' },
  { prod: 'dish-soap', nm: 'Dawn Dish Soap' },
];

describe('buildSuggestMessages', () => {
  test('numbers the candidate Items and products, and never leaks a raw (UUID) id', () => {
    const [system, user] = buildSuggestMessages(items, products);
    expect(system.role).toBe('system');
    // Items are presented BY NUMBER, not by their UUID id - the whole point:
    // the model echoes a small integer, never a 36-char id it would garble.
    expect(system.content).toContain('1. "Weekly groceries"');
    expect(system.content).toContain('2. "Home supplies"');
    expect(system.content).not.toContain(GROCERIES);
    expect(system.content).not.toContain(HOME);
    expect(user.role).toBe('user');
    expect(user.content).toContain('1. milk');
    expect(user.content).toContain('Whole Milk');
    expect(user.content).toContain('2. dish-soap');
  });
});

describe('parseAndValidateSuggestions', () => {
  test('resolves item numbers to real Item ids, one per product in input order', () => {
    const raw = JSON.stringify({
      suggestions: [
        { product: 1, item: 1, confidence: 0.9 },
        { product: 2, item: 2, confidence: 0.8 },
      ],
    });
    const out = parseAndValidateSuggestions(raw, items, products);
    expect(out).toEqual([
      { prod: 'milk', itemId: GROCERIES, confidence: 0.9 },
      { prod: 'dish-soap', itemId: HOME, confidence: 0.8 },
    ]);
  });

  test('item 0 (no confident match) resolves to a null itemId', () => {
    const raw = JSON.stringify({
      suggestions: [{ product: 1, item: 0, confidence: 0.2 }],
    });
    const out = parseAndValidateSuggestions(raw, items, [products[0]]);
    expect(out[0]).toEqual({ prod: 'milk', itemId: null, confidence: 0.2 });
  });

  test('an out-of-range item number degrades to null (never mis-maps)', () => {
    const raw = JSON.stringify({
      suggestions: [{ product: 1, item: 99, confidence: 0.95 }],
    });
    const out = parseAndValidateSuggestions(raw, items, [products[0]]);
    expect(out[0]).toEqual({ prod: 'milk', itemId: null, confidence: 0.95 });
  });

  test('clamps confidence to 0..1 and coerces a non-finite value to 0', () => {
    const raw = JSON.stringify({
      suggestions: [
        { product: 1, item: 1, confidence: 1.7 },
        { product: 2, item: 2, confidence: -0.5 },
      ],
    });
    const out = parseAndValidateSuggestions(raw, items, products);
    expect(out[0].confidence).toBe(1);
    expect(out[1].confidence).toBe(0);
  });

  test('aligns to input order: a reordered row, an unknown product number, and an omission all resolve correctly', () => {
    const raw = JSON.stringify({
      suggestions: [
        { product: 2, item: 2, confidence: 0.7 }, // reordered
        { product: 9, item: 1, confidence: 0.9 }, // product out of range -> ignored
        // product 1 (milk) omitted by the model
      ],
    });
    const out = parseAndValidateSuggestions(raw, items, products);
    expect(out).toEqual([
      { prod: 'milk', itemId: null, confidence: 0 }, // omitted -> null
      { prod: 'dish-soap', itemId: HOME, confidence: 0.7 },
    ]);
  });

  test('the first suggestion for a product wins when the model duplicates one', () => {
    const raw = JSON.stringify({
      suggestions: [
        { product: 1, item: 1, confidence: 0.9 },
        { product: 1, item: 2, confidence: 0.5 }, // duplicate -> ignored
      ],
    });
    const out = parseAndValidateSuggestions(raw, items, [products[0]]);
    expect(out[0]).toEqual({
      prod: 'milk',
      itemId: GROCERIES,
      confidence: 0.9,
    });
  });

  test('malformed model output degrades to all-null (manual mapping)', () => {
    const out = parseAndValidateSuggestions('not json{', items, products);
    expect(out).toEqual([
      { prod: 'milk', itemId: null, confidence: 0 },
      { prod: 'dish-soap', itemId: null, confidence: 0 },
    ]);
  });

  test('a schema-invalid response also degrades to all-null', () => {
    const raw = JSON.stringify({ suggestions: [{ wrong: 'shape' }] });
    const out = parseAndValidateSuggestions(raw, items, [products[0]]);
    expect(out[0]).toEqual({ prod: 'milk', itemId: null, confidence: 0 });
  });
});
