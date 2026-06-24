/**
 * Unit tests for the source -> item-set-group mappers (materialize.service, D16).
 * Pure, DB-free: the recipe mapper carries the servings scale (clamped to a
 * positive number); the receipt mapper drops discount lines, never scales, and
 * falls back to the raw printed text when a line has no normalized name.
 */

import { describe, it, expect } from 'bun:test';
import type {
  RecipeIngredient,
  ReceiptLineItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  recipeIngredientsToGroup,
  receiptLinesToGroup,
} from '../shopping/materialize.service';

describe('recipeIngredientsToGroup', () => {
  const ings = [
    {
      nm: 'milk',
      prod: 'milk',
      qty: 2,
      unit: 'cup',
      brand: 'Kroger',
      catHint: 'Dairy',
      raw: 'MILK',
      note: 'cold',
    },
    { nm: 'eggs', qty: 3 },
  ] as RecipeIngredient[];

  it('maps ingredients to entries and carries the servings scale', () => {
    const group = recipeIngredientsToGroup(ings, 2);
    expect(group.scale).toBe(2);
    expect(group.entries).toEqual([
      {
        prod: 'milk',
        nm: 'milk',
        raw: 'MILK',
        brand: 'Kroger',
        qty: 2,
        unit: 'cup',
        catHint: 'Dairy',
        note: 'cold',
      },
      { nm: 'eggs', qty: 3 },
    ]);
  });

  it('clamps a non-positive scale to 1', () => {
    expect(recipeIngredientsToGroup(ings, 0).scale).toBe(1);
    expect(recipeIngredientsToGroup(ings, -3).scale).toBe(1);
  });
});

describe('receiptLinesToGroup', () => {
  const lines = [
    {
      line: 1,
      raw: 'MILK',
      nm: 'milk',
      prod: 'milk',
      qty: 2,
      unit: 'gal',
      tot: 700,
      disc: false,
      taxonomyVer: 1,
      catHint: 'Dairy',
    },
    { line: 2, raw: '$2 OFF', tot: -200, disc: true, taxonomyVer: 1 }, // discount
    { line: 3, raw: 'GENERIC ITEM', tot: 300, disc: false, taxonomyVer: 1 }, // no nm
  ] as ReceiptLineItem[];

  it('excludes discount lines, never scales, and falls back to raw for the name', () => {
    const group = receiptLinesToGroup(lines);
    expect(group.scale).toBe(1);
    expect(group.entries).toHaveLength(2); // discount line dropped
    expect(group.entries).toEqual([
      {
        prod: 'milk',
        nm: 'milk',
        raw: 'MILK',
        qty: 2,
        unit: 'gal',
        catHint: 'Dairy',
      },
      { nm: 'GENERIC ITEM', raw: 'GENERIC ITEM', qty: 1 }, // nm <- raw, qty default
    ]);
  });
});
