/**
 * Unit tests for the AI recipe-scan PURE core (recipe-scan.core) and the service
 * glue (recipe-scan.service via its injectable `callModel` seam). Dependency-
 * light: no AI provider, no DB. Covers the prompt build (image vs PDF, the legal
 * "functional content only" guardrail in the system prompt), the output contract
 * parsing (valid / malformed JSON / validation failure / no-usable-recipe), the
 * map into the persistable `{ create, ingredients }` (matching the URL-import
 * shape, caps, drops empty lines), and the service outcome mapping.
 */

import { describe, it, expect, afterEach } from 'bun:test';
import {
  buildRecipeScanMessages,
  parseRecipeScanResult,
  buildScannedRecipe,
  recipeScanResultSchema,
  type RecipeScanResult,
} from '../shopping/recipe-scan.core';
import {
  scanRecipe,
  recipeScanDeps,
  RECIPE_SCAN_AI_ENDPOINT,
} from '../shopping/recipe-scan.service';

const fullResult = (
  over: Partial<RecipeScanResult> = {},
): RecipeScanResult => ({
  title: 'Pancakes',
  instructions: 'Mix and cook.',
  servings: 4,
  prepMinutes: 5,
  cookMinutes: 10,
  ingredients: [
    { raw: '2 cups flour', name: 'flour', quantity: 2, unit: 'cup' },
    { raw: '2 eggs', name: 'eggs', quantity: 2, unit: null },
  ],
  confidence: 0.9,
  ...over,
});

describe('buildRecipeScanMessages', () => {
  it('attaches an image on the user message and keeps a recipe-specific system prompt', () => {
    const msgs = buildRecipeScanMessages({
      kind: 'image',
      imageBase64: 'abc',
    });
    expect(msgs[0].role).toBe('system');
    // Recipe prompt, NOT the receipt prompt (D14): never asks for stores/prices.
    expect(msgs[0].content).toContain('recipe');
    expect(msgs[0].content.toLowerCase()).not.toContain('receipt');
    // Legal guardrail: functional content only, no headnote/story/photo copy.
    expect(msgs[0].content).toContain('functional');
    expect(msgs[1].role).toBe('user');
    expect(msgs[1].imageBase64).toBe('abc');
    expect(msgs[1].imageMimeType).toBe('image/jpeg');
    expect(msgs[1].fileBase64).toBeUndefined();
  });

  it('attaches a PDF as a document on the user message', () => {
    const msgs = buildRecipeScanMessages({ kind: 'pdf', pdfBase64: 'pdf' });
    expect(msgs[1].fileBase64).toBe('pdf');
    expect(msgs[1].fileMimeType).toBe('application/pdf');
    expect(msgs[1].imageBase64).toBeUndefined();
  });
});

describe('parseRecipeScanResult', () => {
  it('accepts a well-formed result and keeps only usable ingredient lines', () => {
    const raw = JSON.stringify(
      fullResult({
        ingredients: [
          { raw: '2 cups flour', name: 'flour', quantity: 2, unit: 'cup' },
          { raw: '   ', name: '   ', quantity: null, unit: null }, // empty -> dropped
        ],
      }),
    );
    const out = parseRecipeScanResult(raw);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.result.ingredients).toHaveLength(1);
      expect(out.result.ingredients[0].name).toBe('flour');
    }
  });

  it('rejects malformed JSON', () => {
    const out = parseRecipeScanResult('not json');
    expect(out).toEqual({
      ok: false,
      error: 'Model output was not valid JSON',
    });
  });

  it('rejects output that fails the schema (missing confidence)', () => {
    const out = parseRecipeScanResult(JSON.stringify({ title: 'X' }));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toContain('failed validation');
  });

  it('returns no_recipe_found when there is no title AND no usable ingredient', () => {
    const out = parseRecipeScanResult(
      JSON.stringify(fullResult({ title: null, ingredients: [] })),
    );
    expect(out).toEqual({ ok: false, error: 'no_recipe_found' });
  });

  it('keeps a recipe that has a title but no ingredients', () => {
    const out = parseRecipeScanResult(
      JSON.stringify(fullResult({ title: 'Soup', ingredients: [] })),
    );
    expect(out.ok).toBe(true);
  });

  it('keeps a recipe that has ingredients but no title (title filled on map)', () => {
    const out = parseRecipeScanResult(
      JSON.stringify(
        fullResult({
          title: null,
          ingredients: [
            { raw: 'salt', name: 'salt', quantity: null, unit: null },
          ],
        }),
      ),
    );
    expect(out.ok).toBe(true);
  });

  it('clamps out-of-range confidence instead of failing the scan', () => {
    // Observed in the model benchmark: confidence 1.99 on an otherwise
    // perfect extraction failed the whole scan twice on the same fixture.
    const high = parseRecipeScanResult(
      JSON.stringify(fullResult({ confidence: 1.99 })),
    );
    expect(high.ok).toBe(true);
    if (high.ok) expect(high.result.confidence).toBe(1);

    const low = parseRecipeScanResult(
      JSON.stringify(fullResult({ confidence: -0.2 })),
    );
    expect(low.ok).toBe(true);
    if (low.ok) expect(low.result.confidence).toBe(0);

    // Non-numeric confidence still fails validation.
    const bad = parseRecipeScanResult(
      JSON.stringify({ ...fullResult(), confidence: 'high' }),
    );
    expect(bad.ok).toBe(false);
  });
});

describe('recipeScanResultSchema', () => {
  it('is the contract that drives the strip-bounds JSON schema (sanity: validates fullResult)', () => {
    expect(recipeScanResultSchema.safeParse(fullResult()).success).toBe(true);
  });
});

describe('buildScannedRecipe', () => {
  it('maps a result into the same { create, ingredients } shape as URL import', () => {
    const { create, ingredients } = buildScannedRecipe(fullResult());
    expect(create.title).toBe('Pancakes');
    expect(create.instr).toBe('Mix and cook.');
    expect(create.serv).toBe(4);
    expect(create.prep).toBe(5);
    expect(create.cook).toBe(10);
    // A scan has no source URL (it came from an upload, not a page).
    expect('srcUrl' in create).toBe(false);
    expect(ingredients).toHaveLength(2);
    expect(ingredients[0]).toEqual({
      nm: 'flour',
      raw: '2 cups flour',
      qty: 2,
      unit: 'cup',
    });
    // Null unit/qty are omitted, not passed as null.
    expect(ingredients[1]).toEqual({ nm: 'eggs', raw: '2 eggs', qty: 2 });
  });

  it('falls back to the raw line when name is empty, and to a default title', () => {
    const { create, ingredients } = buildScannedRecipe(
      fullResult({
        title: '   ',
        instructions: null,
        servings: null,
        prepMinutes: null,
        cookMinutes: null,
        ingredients: [
          { raw: '1 pinch salt', name: null, quantity: null, unit: null },
        ],
      }),
    );
    expect(create.title).toBe('Scanned recipe');
    expect(create.instr).toBeUndefined();
    expect(ingredients[0].nm).toBe('1 pinch salt'); // name<-raw fallback
  });

  it('drops ingredient lines that have neither name nor raw and caps to 200', () => {
    const many = Array.from({ length: 250 }, (_, i) => ({
      raw: `line ${i}`,
      name: `n${i}`,
      quantity: null,
      unit: null,
    }));
    many.push({ raw: '', name: '', quantity: null, unit: null }); // dropped
    const { ingredients } = buildScannedRecipe(
      fullResult({ ingredients: many }),
    );
    expect(ingredients).toHaveLength(200);
  });

  it('caps title and instructions to the schema bounds', () => {
    const { create } = buildScannedRecipe(
      fullResult({
        title: 'T'.repeat(400),
        instructions: 'I'.repeat(30000),
      }),
    );
    expect(create.title.length).toBe(300);
    expect(create.instr!.length).toBe(20000);
  });
});

describe('scanRecipe (service glue via the injectable callModel seam)', () => {
  const realCallModel = recipeScanDeps.callModel;
  afterEach(() => {
    recipeScanDeps.callModel = realCallModel;
  });

  const args = {
    pgUserId: 'u1',
    budgetId: 'b1',
    firebaseUid: 'fb1',
  };

  it('returns ok with the mapped recipe on a good model read', async () => {
    recipeScanDeps.callModel = async () => JSON.stringify(fullResult());
    const out = await scanRecipe({
      ...args,
      source: { kind: 'image', imageBase64: 'x' },
    });
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.create.title).toBe('Pancakes');
      expect(out.ingredients).toHaveLength(2);
    }
  });

  it('passes the source + the SSE firebaseUid through to the model call', async () => {
    let seen: unknown;
    recipeScanDeps.callModel = async (a) => {
      seen = a;
      return JSON.stringify(fullResult());
    };
    await scanRecipe({ ...args, source: { kind: 'pdf', pdfBase64: 'p' } });
    expect(seen).toMatchObject({
      pgUserId: 'u1',
      firebaseUid: 'fb1',
      source: { kind: 'pdf', pdfBase64: 'p' },
    });
  });

  it('returns a clean no_recipe_found failure (not a throw) for an empty read', async () => {
    recipeScanDeps.callModel = async () =>
      JSON.stringify(fullResult({ title: null, ingredients: [] }));
    const out = await scanRecipe({
      ...args,
      source: { kind: 'image', imageBase64: 'x' },
    });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe('no_recipe_found');
  });

  it('returns a clean parse_failed failure for unparseable output', async () => {
    recipeScanDeps.callModel = async () => 'garbage';
    const out = await scanRecipe({
      ...args,
      source: { kind: 'image', imageBase64: 'x' },
    });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe('parse_failed');
  });

  it('lets a model-call throw (e.g. an AI budget 429) propagate', async () => {
    recipeScanDeps.callModel = async () => {
      throw new Error('budget exceeded');
    };
    await expect(
      scanRecipe({ ...args, source: { kind: 'image', imageBase64: 'x' } }),
    ).rejects.toThrow('budget exceeded');
  });

  it('labels the AI usage as recipe-scan (analytics)', () => {
    expect(RECIPE_SCAN_AI_ENDPOINT).toBe('recipe-scan');
  });
});
