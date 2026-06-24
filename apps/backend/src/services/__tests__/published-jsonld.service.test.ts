/**
 * Unit tests for the schema.org JSON-LD emitter (published-jsonld.service, D10).
 * Pure, DB-free: a recipe view serializes to a schema.org/Recipe (functional
 * content only), a list view to an ItemList, and ingredient lines render to the
 * free-text form our own URL importer parses back (round-trip fidelity).
 */

import { describe, it, expect } from 'bun:test';
import { snapshotToJsonLd } from '../shopping/published-jsonld.service';
import {
  normalizeJsonLdRecipe,
  parseIngredientLine,
} from '../shopping/recipe-import.service';
import type { PublicSnapshotView } from '@my-eb-app/shared/schemas/budget-tracker';

const recipeView: PublicSnapshotView = {
  slug: 'pancakes-abc123',
  kind: 'recipe',
  title: 'Pancakes',
  snapshot: {
    kind: 'recipe',
    title: 'Pancakes',
    items: [
      { nm: 'flour', qty: 2, unit: 'cup' },
      { nm: 'eggs', qty: 2 },
      { nm: 'milk', qty: 1, unit: 'cup' },
    ],
    instructions: 'Mix the dry.\nWhisk in the wet.\nCook on a griddle.',
    servings: 4,
    prepMinutes: 10,
    cookMinutes: 90,
  },
};

const listView: PublicSnapshotView = {
  slug: 'weekly-xyz789',
  kind: 'list',
  title: 'Weekly groceries',
  snapshot: {
    kind: 'list',
    title: 'Weekly groceries',
    items: [
      { nm: 'Milk', qty: 2, unit: 'gal' },
      { nm: 'Bananas', qty: 6 },
      { nm: 'Bread', qty: 1 },
    ],
  },
};

describe('snapshotToJsonLd - recipe', () => {
  it('emits a schema.org/Recipe with functional content only', () => {
    const doc = snapshotToJsonLd(recipeView);
    expect(doc['@context']).toBe('https://schema.org');
    expect(doc['@type']).toBe('Recipe');
    expect(doc.name).toBe('Pancakes');
    expect(doc.recipeIngredient).toEqual([
      '2 cup flour',
      '2 eggs',
      '1 cup milk',
    ]);
    expect(doc.recipeYield).toBe('4');
    // prepTime 10m -> PT10M; cookTime 90m -> PT1H30M.
    expect(doc.prepTime).toBe('PT10M');
    expect(doc.cookTime).toBe('PT1H30M');
  });

  it('emits recipeInstructions as ordered HowToStep nodes', () => {
    const doc = snapshotToJsonLd(recipeView);
    expect(doc.recipeInstructions).toEqual([
      { '@type': 'HowToStep', text: 'Mix the dry.' },
      { '@type': 'HowToStep', text: 'Whisk in the wet.' },
      { '@type': 'HowToStep', text: 'Cook on a griddle.' },
    ]);
  });

  it('omits metadata fields that are absent and never emits a price field', () => {
    const doc = snapshotToJsonLd({
      ...recipeView,
      snapshot: {
        kind: 'recipe',
        title: 'Bare',
        items: [{ nm: 'salt', qty: 1 }],
      },
    });
    expect(doc).not.toHaveProperty('recipeInstructions');
    expect(doc).not.toHaveProperty('recipeYield');
    expect(doc).not.toHaveProperty('prepTime');
    expect(doc).not.toHaveProperty('cookTime');
    expect(doc).not.toHaveProperty('isBasedOn');
    // A single bare ingredient (qty 1, no unit) renders as just its name.
    expect(doc.recipeIngredient).toEqual(['salt']);
    expect(JSON.stringify(doc)).not.toContain('Price');
  });

  it('carries source_url as isBasedOn for provenance/attribution', () => {
    const doc = snapshotToJsonLd({
      ...recipeView,
      snapshot: {
        ...recipeView.snapshot,
        sourceUrl: 'https://example.com/pancakes',
      },
    });
    expect(doc.isBasedOn).toBe('https://example.com/pancakes');
  });

  it('round-trips back through the URL importer parser', () => {
    const doc = snapshotToJsonLd(recipeView) as Record<string, unknown>;
    // The emitter output IS valid schema.org/Recipe JSON-LD, so our own importer
    // re-reads it: title, ingredient lines, instructions, yield, times all return.
    const reparsed = normalizeJsonLdRecipe(doc);
    expect(reparsed).not.toBeNull();
    expect(reparsed!.title).toBe('Pancakes');
    expect(reparsed!.ingredientLines).toEqual([
      '2 cup flour',
      '2 eggs',
      '1 cup milk',
    ]);
    expect(reparsed!.servings).toBe(4);
    expect(reparsed!.prepMinutes).toBe(10);
    expect(reparsed!.cookMinutes).toBe(90);
    expect(reparsed!.instructions).toBe(
      'Mix the dry.\nWhisk in the wet.\nCook on a griddle.',
    );
    // And an emitted line parses back to its quantity + unit + name.
    const line = parseIngredientLine((doc.recipeIngredient as string[])[0]);
    expect(line.qty).toBe(2);
    expect(line.unit).toBe('cup');
    expect(line.nm).toContain('flour');
  });
});

describe('snapshotToJsonLd - list', () => {
  it('emits a schema.org/ItemList with positioned ListItems', () => {
    const doc = snapshotToJsonLd(listView);
    expect(doc['@context']).toBe('https://schema.org');
    expect(doc['@type']).toBe('ItemList');
    expect(doc.name).toBe('Weekly groceries');
    expect(doc.numberOfItems).toBe(3);
    expect(doc.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: '2 gal Milk' },
      { '@type': 'ListItem', position: 2, name: '6 Bananas' },
      { '@type': 'ListItem', position: 3, name: 'Bread' },
    ]);
  });

  it('emits an empty ItemList (numberOfItems 0) for a list with no items', () => {
    const doc = snapshotToJsonLd({
      ...listView,
      snapshot: { kind: 'list', title: 'Empty', items: [] },
    });
    expect(doc['@type']).toBe('ItemList');
    expect(doc.numberOfItems).toBe(0);
    expect(doc.itemListElement).toEqual([]);
  });

  it('includes a brand in the rendered line when present', () => {
    const doc = snapshotToJsonLd({
      ...listView,
      snapshot: {
        kind: 'list',
        title: 'Branded',
        items: [{ nm: 'cereal', brand: 'Cheerios', qty: 1, unit: 'box' }],
      },
    });
    expect((doc.itemListElement as Array<{ name: string }>)[0].name).toBe(
      '1 box Cheerios cereal',
    );
  });

  it('renders a fractional quantity without forcing it to an integer', () => {
    const doc = snapshotToJsonLd({
      ...recipeView,
      snapshot: {
        kind: 'recipe',
        title: 'Frac',
        items: [{ nm: 'sugar', qty: 1.5, unit: 'cup' }],
      },
    });
    expect(doc.recipeIngredient).toEqual(['1.5 cup sugar']);
  });
});
