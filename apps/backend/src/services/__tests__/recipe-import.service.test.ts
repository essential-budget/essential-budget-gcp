/**
 * Unit tests for the deterministic recipe-import parser (no network, no DB,
 * no AI; shopping-list + recipes plan, section 8.5, D10). Covers the documented
 * JSON-LD shape variance, the ingredient-line parser, the legal guardrail
 * (functional content only), and the glue that builds the persistable payload.
 */

import { describe, it, expect } from 'bun:test';
import {
  extractRecipeJsonLd,
  normalizeJsonLdRecipe,
  parseIngredientLine,
  parseIsoDurationMinutes,
  buildImportedRecipe,
  parseAuthoredIngredients,
} from '../shopping/recipe-import.service';

const ldBlock = (obj: unknown) =>
  `<html><head><script type="application/ld+json">${JSON.stringify(obj)}</script></head><body></body></html>`;

describe('extractRecipeJsonLd', () => {
  it('finds a top-level Recipe object', () => {
    const node = extractRecipeJsonLd(
      ldBlock({ '@type': 'Recipe', name: 'Pancakes' }),
    );
    expect(node?.name).toBe('Pancakes');
  });

  it('finds a Recipe inside a top-level array', () => {
    const node = extractRecipeJsonLd(
      ldBlock([
        { '@type': 'WebSite', name: 'Site' },
        { '@type': 'Recipe', name: 'Stew' },
      ]),
    );
    expect(node?.name).toBe('Stew');
  });

  it('finds a Recipe inside an @graph wrapper', () => {
    const node = extractRecipeJsonLd(
      ldBlock({
        '@context': 'https://schema.org',
        '@graph': [
          { '@type': 'Organization', name: 'Org' },
          { '@type': 'Recipe', name: 'Soup' },
        ],
      }),
    );
    expect(node?.name).toBe('Soup');
  });

  it('matches when @type is an array containing Recipe', () => {
    const node = extractRecipeJsonLd(
      ldBlock({ '@type': ['Thing', 'Recipe'], name: 'Pie' }),
    );
    expect(node?.name).toBe('Pie');
  });

  it('skips a malformed block and keeps scanning later blocks', () => {
    const html =
      '<script type="application/ld+json">{ not json </script>' +
      ldBlock({ '@type': 'Recipe', name: 'Valid' });
    expect(extractRecipeJsonLd(html)?.name).toBe('Valid');
  });

  it('returns null when there is no Recipe node', () => {
    expect(
      extractRecipeJsonLd(ldBlock({ '@type': 'WebSite', name: 'x' })),
    ).toBeNull();
    expect(extractRecipeJsonLd('<html>no ld json here</html>')).toBeNull();
  });

  it('returns null after scanning an array / @graph that has no Recipe', () => {
    // The array recursion must exhaust and return null (not the first node).
    expect(
      extractRecipeJsonLd(
        ldBlock([
          { '@type': 'WebSite', name: 'Site' },
          { '@type': 'Organization', name: 'Org' },
        ]),
      ),
    ).toBeNull();
    expect(
      extractRecipeJsonLd(
        ldBlock({
          '@context': 'https://schema.org',
          '@graph': [
            { '@type': 'BreadcrumbList' },
            { '@type': 'Person', name: 'Author' },
          ],
        }),
      ),
    ).toBeNull();
  });
});

describe('normalizeJsonLdRecipe', () => {
  it('flattens name, ingredients, string instructions, yield and times', () => {
    const r = normalizeJsonLdRecipe({
      '@type': 'Recipe',
      name: 'Banana   Pancakes',
      recipeIngredient: ['2 cups flour', '1 cup milk'],
      recipeInstructions: 'Mix. Cook.',
      recipeYield: '4 servings',
      prepTime: 'PT15M',
      cookTime: 'PT1H',
    });
    expect(r).toEqual({
      title: 'Banana Pancakes',
      ingredientLines: ['2 cups flour', '1 cup milk'],
      instructions: 'Mix. Cook.',
      servings: 4,
      prepMinutes: 15,
      cookMinutes: 60,
    });
  });

  it('flattens HowToStep[] instructions into ordered lines', () => {
    const r = normalizeJsonLdRecipe({
      '@type': 'Recipe',
      name: 'Steps',
      recipeIngredient: ['salt'],
      recipeInstructions: [
        { '@type': 'HowToStep', text: 'First' },
        { '@type': 'HowToStep', text: 'Second' },
      ],
    });
    expect(r?.instructions).toBe('First\nSecond');
  });

  it('flattens nested HowToSection > itemListElement instructions', () => {
    const r = normalizeJsonLdRecipe({
      '@type': 'Recipe',
      name: 'Sectioned',
      recipeIngredient: ['salt'],
      recipeInstructions: [
        {
          '@type': 'HowToSection',
          itemListElement: [
            { '@type': 'HowToStep', text: 'Prep' },
            { '@type': 'HowToStep', text: 'Bake' },
          ],
        },
      ],
    });
    expect(r?.instructions).toBe('Prep\nBake');
  });

  it('reads an integer recipeYield', () => {
    const r = normalizeJsonLdRecipe({
      '@type': 'Recipe',
      name: 'X',
      recipeIngredient: ['a'],
      recipeYield: 6,
    });
    expect(r?.servings).toBe(6);
  });

  it('returns null when title or ingredients are missing', () => {
    expect(
      normalizeJsonLdRecipe({ '@type': 'Recipe', recipeIngredient: ['a'] }),
    ).toBeNull();
    expect(
      normalizeJsonLdRecipe({ '@type': 'Recipe', name: 'No ingredients' }),
    ).toBeNull();
  });

  it('does NOT read the descriptive headnote or image (legal guardrail)', () => {
    const r = normalizeJsonLdRecipe({
      '@type': 'Recipe',
      name: 'Grandma Pie',
      description: 'A long copyrighted story about my grandmother...',
      image: 'https://example.com/photo.jpg',
      recipeIngredient: ['1 pie crust'],
      recipeInstructions: 'Bake it.',
    });
    // Functional content only: ingredients + steps, never the headnote/photo.
    expect(JSON.stringify(r)).not.toContain('grandmother');
    expect(JSON.stringify(r)).not.toContain('photo.jpg');
    expect(r?.instructions).toBe('Bake it.');
  });

  it('decodes HTML entities in text fields', () => {
    const r = normalizeJsonLdRecipe({
      '@type': 'Recipe',
      name: 'Mac &amp; Cheese',
      recipeIngredient: ['salt &amp; pepper'],
    });
    expect(r?.title).toBe('Mac & Cheese');
    expect(r?.ingredientLines[0]).toBe('salt & pepper');
  });

  it('reads schema.org { "@value": ... } wrapped text nodes', () => {
    // Some publishers wrap a text field as a typed value object; asString must
    // unwrap the @value rather than coerce the object to "[object Object]".
    const r = normalizeJsonLdRecipe({
      '@type': 'Recipe',
      name: { '@value': 'Wrapped Title' },
      recipeIngredient: ['1 cup flour'],
      recipeYield: { '@value': '8 servings' },
    });
    expect(r?.title).toBe('Wrapped Title');
    expect(r?.servings).toBe(8);
  });
});

describe('parseIsoDurationMinutes', () => {
  it('parses hours and minutes', () => {
    expect(parseIsoDurationMinutes('PT1H30M')).toBe(90);
    expect(parseIsoDurationMinutes('PT45M')).toBe(45);
    expect(parseIsoDurationMinutes('PT2H')).toBe(120);
  });

  it('returns undefined for a non-duration or zero', () => {
    expect(parseIsoDurationMinutes('15 minutes')).toBeUndefined();
    expect(parseIsoDurationMinutes('')).toBeUndefined();
    expect(parseIsoDurationMinutes('PT0M')).toBeUndefined();
  });
});

describe('parseIngredientLine', () => {
  it('parses "2 cups flour"', () => {
    expect(parseIngredientLine('2 cups flour')).toEqual({
      qty: 2,
      unit: 'cup',
      nm: 'flour',
    });
  });

  it('parses a mixed number "1 1/2 cups sugar"', () => {
    expect(parseIngredientLine('1 1/2 cups sugar')).toEqual({
      qty: 1.5,
      unit: 'cup',
      nm: 'sugar',
    });
  });

  it('parses a bare fraction "1/2 tsp salt"', () => {
    expect(parseIngredientLine('1/2 tsp salt')).toEqual({
      qty: 0.5,
      unit: 'tsp',
      nm: 'salt',
    });
  });

  it('parses a unicode fraction "¾ cup milk"', () => {
    expect(parseIngredientLine('¾ cup milk')).toEqual({
      qty: 0.75,
      unit: 'cup',
      nm: 'milk',
    });
  });

  it('parses a count with no unit "2 eggs"', () => {
    expect(parseIngredientLine('2 eggs')).toEqual({ qty: 2, nm: 'eggs' });
  });

  it('takes the low end of a range "2-3 tbsp olive oil"', () => {
    expect(parseIngredientLine('2-3 tbsp olive oil')).toEqual({
      qty: 2,
      unit: 'tbsp',
      nm: 'olive oil',
    });
  });

  it('strips a parenthetical note and a leading "of"', () => {
    expect(parseIngredientLine('1 cup (about 2 sticks) of butter')).toEqual({
      qty: 1,
      unit: 'cup',
      nm: 'butter',
    });
  });

  it('maps unit aliases (tablespoons -> tbsp, pounds -> lb)', () => {
    expect(parseIngredientLine('3 tablespoons honey').unit).toBe('tbsp');
    expect(parseIngredientLine('1.5 pounds beef').unit).toBe('lb');
  });

  it('keeps a non-unit token as part of the name (1 clove garlic)', () => {
    expect(parseIngredientLine('1 clove garlic')).toEqual({
      qty: 1,
      nm: 'clove garlic',
    });
  });

  it('falls back to the whole line when there is no quantity', () => {
    expect(parseIngredientLine('Salt to taste')).toEqual({
      nm: 'Salt to taste',
    });
  });

  it('handles an empty / whitespace line without throwing', () => {
    expect(parseIngredientLine('   ')).toEqual({ nm: '' });
  });
});

describe('buildImportedRecipe', () => {
  it('builds the create payload + structured ingredient entries with source_url', () => {
    const out = buildImportedRecipe(
      {
        title: 'Pancakes',
        ingredientLines: ['2 cups flour', '2 eggs'],
        instructions: 'Mix and cook.',
        servings: 4,
        prepMinutes: 10,
        cookMinutes: 20,
      },
      'https://example.com/r',
    );
    expect(out.create).toEqual({
      title: 'Pancakes',
      instr: 'Mix and cook.',
      serv: 4,
      prep: 10,
      cook: 20,
      srcUrl: 'https://example.com/r',
    });
    expect(out.ingredients).toEqual([
      { nm: 'flour', raw: '2 cups flour', qty: 2, unit: 'cup' },
      { nm: 'eggs', raw: '2 eggs', qty: 2 },
    ]);
  });

  it('caps the ingredient list at 200 entries (replace-ingredients max)', () => {
    const lines = Array.from(
      { length: 250 },
      (_, i) => `${i + 1} cup item${i}`,
    );
    const out = buildImportedRecipe(
      { title: 'Big', ingredientLines: lines },
      'https://example.com/big',
    );
    expect(out.ingredients).toHaveLength(200);
  });

  it('keeps the raw line as the name when parsing yields an empty name', () => {
    const out = buildImportedRecipe(
      { title: 'X', ingredientLines: ['2 cups'] },
      'https://example.com/x',
    );
    // "2 cups" parses qty+unit but no name -> fall back to the raw line.
    expect(out.ingredients[0].nm).toBe('2 cups');
  });
});

describe('parseAuthoredIngredients', () => {
  // Hand-typed lines used to reach the repository unparsed, so they were stored
  // whole as the ingredient's name at quantity 1: no product to match against a
  // receipt and no amount to take a portion of. These pin the wiring.
  it('splits a typed line into product, amount and unit', () => {
    const [out] = parseAuthoredIngredients([
      { nm: '2 cups flour', raw: '2 cups flour' },
    ]);
    expect(out.nm).toBe('flour');
    expect(out.qty).toBe(2);
    expect(out.unit).toBe('cup');
  });

  it('keeps the line the user typed in raw, so the editor round-trips it', () => {
    const [out] = parseAuthoredIngredients([{ nm: '1 1/2 lbs ground beef' }]);
    expect(out.nm).toBe('ground beef');
    expect(out.qty).toBe(1.5);
    expect(out.unit).toBe('lb');
    expect(out.raw).toBe('1 1/2 lbs ground beef');
  });

  it('leaves a bare product name alone', () => {
    const [out] = parseAuthoredIngredients([{ nm: 'flour' }]);
    expect(out.nm).toBe('flour');
    expect(out.qty).toBeUndefined();
    expect(out.unit).toBeUndefined();
  });

  it('takes a count with no unit', () => {
    const [out] = parseAuthoredIngredients([{ nm: '3 eggs' }]);
    expect(out.nm).toBe('eggs');
    expect(out.qty).toBe(3);
    expect(out.unit).toBeUndefined();
  });

  it('keeps an unrecognized unit as part of the name', () => {
    const [out] = parseAuthoredIngredients([{ nm: '1 clove garlic' }]);
    expect(out.nm).toBe('clove garlic');
    expect(out.qty).toBe(1);
    expect(out.unit).toBeUndefined();
  });

  it('passes through an entry that already carries an amount', () => {
    const input = { nm: 'flour', raw: '2 cups flour', qty: 2, unit: 'cup' };
    expect(parseAuthoredIngredients([input])[0]).toBe(input);
  });

  it('passes through an entry that already carries a unit alone', () => {
    const input = { nm: 'olive oil', unit: 'floz' };
    expect(parseAuthoredIngredients([input])[0]).toBe(input);
  });

  it('handles an amount-only line exactly as the import path does', () => {
    // "2 cups" leaves no name behind, so the parser falls back to the whole
    // line. Authoring and import must agree; this is the D14 invariant.
    const [authored] = parseAuthoredIngredients([{ nm: '2 cups' }]);
    const imported = buildImportedRecipe(
      { title: 'X', ingredientLines: ['2 cups'] },
      'https://example.com/x',
    ).ingredients[0];
    expect(authored.nm).toBe(imported.nm);
    expect(authored.qty).toBe(imported.qty!);
    expect(authored.unit).toBe(imported.unit!);
  });
});
