/**
 * Unit tests for the pure AI-suggestion logic (M4, Step 6): prompt building and,
 * most importantly, validating the model's output - the hallucinated-id guard,
 * confidence clamping, input-order alignment, and graceful degradation on
 * malformed JSON. No AI/DB: the orchestrator + premium gate are covered by the
 * integration + route tests.
 */

import { describe, test, expect } from 'bun:test';
import {
  buildSuggestMessages,
  parseAndValidateSuggestions,
} from '../shopping/product-mapping-suggest.core';

const items = [
  { id: 'it-groceries', nm: 'Weekly groceries', catNm: 'Food', typ: 'E' },
  { id: 'it-home', nm: 'Home supplies', catNm: 'Household', typ: 'E' },
];
const products = [
  { prod: 'milk', nm: 'Whole Milk' },
  { prod: 'dish-soap', nm: 'Dawn Dish Soap' },
];

describe('buildSuggestMessages', () => {
  test('lists the candidate Items (with ids) and the products to classify', () => {
    const [system, user] = buildSuggestMessages(items, products);
    expect(system.role).toBe('system');
    expect(system.content).toContain('it-groceries');
    expect(system.content).toContain('Weekly groceries');
    expect(system.content).toContain('it-home');
    expect(user.role).toBe('user');
    expect(user.content).toContain('milk');
    expect(user.content).toContain('Whole Milk');
    expect(user.content).toContain('dish-soap');
  });
});

describe('parseAndValidateSuggestions', () => {
  const validIds = new Set(['it-groceries', 'it-home']);

  test('maps a clean response to one suggestion per product, in input order', () => {
    const raw = JSON.stringify({
      suggestions: [
        { prod: 'milk', itemId: 'it-groceries', confidence: 0.9 },
        { prod: 'dish-soap', itemId: 'it-home', confidence: 0.8 },
      ],
    });
    const out = parseAndValidateSuggestions(raw, validIds, products);
    expect(out).toEqual([
      { prod: 'milk', itemId: 'it-groceries', confidence: 0.9 },
      { prod: 'dish-soap', itemId: 'it-home', confidence: 0.8 },
    ]);
  });

  test('drops a hallucinated Item id (not a real budget Item) to null', () => {
    const raw = JSON.stringify({
      suggestions: [{ prod: 'milk', itemId: 'it-ghost', confidence: 0.95 }],
    });
    const out = parseAndValidateSuggestions(raw, validIds, [products[0]]);
    expect(out[0]).toEqual({ prod: 'milk', itemId: null, confidence: 0.95 });
  });

  test('clamps confidence to 0..1 and coerces a non-finite value to 0', () => {
    const raw = JSON.stringify({
      suggestions: [
        { prod: 'milk', itemId: 'it-groceries', confidence: 1.7 },
        { prod: 'dish-soap', itemId: 'it-home', confidence: -0.5 },
      ],
    });
    const out = parseAndValidateSuggestions(raw, validIds, products);
    expect(out[0].confidence).toBe(1);
    expect(out[1].confidence).toBe(0);
  });

  test('aligns to input order and fills missing/extra products with null', () => {
    const raw = JSON.stringify({
      suggestions: [
        { prod: 'dish-soap', itemId: 'it-home', confidence: 0.7 }, // reordered
        { prod: 'mystery', itemId: 'it-groceries', confidence: 0.9 }, // not requested
        // 'milk' omitted by the model
      ],
    });
    const out = parseAndValidateSuggestions(raw, validIds, products);
    expect(out).toEqual([
      { prod: 'milk', itemId: null, confidence: 0 }, // omitted -> null
      { prod: 'dish-soap', itemId: 'it-home', confidence: 0.7 },
    ]);
  });

  test('a null itemId from the model stays null', () => {
    const raw = JSON.stringify({
      suggestions: [{ prod: 'milk', itemId: null, confidence: 0.2 }],
    });
    const out = parseAndValidateSuggestions(raw, validIds, [products[0]]);
    expect(out[0]).toEqual({ prod: 'milk', itemId: null, confidence: 0.2 });
  });

  test('malformed model output degrades to all-null (manual mapping)', () => {
    const out = parseAndValidateSuggestions('not json{', validIds, products);
    expect(out).toEqual([
      { prod: 'milk', itemId: null, confidence: 0 },
      { prod: 'dish-soap', itemId: null, confidence: 0 },
    ]);
  });

  test('a schema-invalid response also degrades to all-null', () => {
    const raw = JSON.stringify({ suggestions: [{ wrong: 'shape' }] });
    const out = parseAndValidateSuggestions(raw, validIds, [products[0]]);
    expect(out[0]).toEqual({ prod: 'milk', itemId: null, confidence: 0 });
  });
});
