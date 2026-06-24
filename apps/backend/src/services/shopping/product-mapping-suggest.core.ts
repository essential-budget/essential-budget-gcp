/**
 * Pure logic for AI product->Item placement (M4, Step 6): build the model prompt
 * and validate its output. Dependency-light (type-only AI import + the shared
 * schema + zod) so it unit-tests without the AI provider / DB graph; the service
 * does the RLS read + the Gemini call and hands the rows here.
 */

import type { AIMessage } from '../../lib/ai-providers';
import {
  SuggestProductMappingsResponseSchema,
  type ProductMappingSuggestion,
} from '@my-eb-app/shared/schemas/budget-tracker';

/** A budget Item as the model sees it (a candidate to map a product to). */
export interface SuggestCandidateItem {
  id: string;
  nm: string;
  catNm: string;
  typ: string; // category type: 'I' income | 'E' expense | 'T' transfer
}

export interface SuggestInputProduct {
  prod: string; // canonical key
  nm: string; // display name
}

/**
 * Build the system+user messages: the budget's Items are the fixed candidate
 * list (with ids), the products are the things to classify. The model returns
 * one Item id (or null) per product. We ask it to be conservative so an unsure
 * guess comes back null rather than mis-mapping spend.
 */
export function buildSuggestMessages(
  items: SuggestCandidateItem[],
  products: SuggestInputProduct[],
): AIMessage[] {
  const itemLines = items
    .map(
      (it) =>
        `- id: ${it.id} | name: "${it.nm}" | category: "${it.catNm}" (${it.typ})`,
    )
    .join('\n');

  const system = [
    "You map household shopping products to a budget's line items (Items).",
    'For each product, choose the SINGLE Item id whose spending the product best',
    'belongs to, or null if none is a clear fit. Prefer expense Items (type E);',
    'never map to a transfer Item (type T). Be conservative: if you are not',
    'confident, return null rather than guess. Use only the ids listed below.',
    '',
    'Budget Items:',
    itemLines,
    '',
    'Respond as JSON: {"suggestions":[{"prod":"<canonical>","itemId":"<id or null>",',
    '"confidence":<0..1>}]}, exactly one entry per product, echoing each product\'s',
    'canonical in "prod".',
  ].join('\n');

  const productLines = products
    .map((p, i) => `${i + 1}. ${p.prod} ("${p.nm}")`)
    .join('\n');
  const user = `Products to classify:\n${productLines}`;

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/**
 * Validate the model's raw output into one suggestion per input product (in
 * input order; the model may drop, reorder, or duplicate). Guards against a
 * hallucinated Item id (only ids that are real budget Items survive; others ->
 * null) and clamps confidence to 0..1. A malformed response degrades to all-null
 * (the user just maps manually) rather than throwing.
 */
export function parseAndValidateSuggestions(
  rawContent: string,
  validItemIds: Set<string>,
  inputProducts: SuggestInputProduct[],
): ProductMappingSuggestion[] {
  const byProd = new Map<
    string,
    { itemId: string | null; confidence: number }
  >();
  try {
    const parsed = SuggestProductMappingsResponseSchema.safeParse(
      JSON.parse(rawContent),
    );
    if (parsed.success) {
      for (const s of parsed.data.suggestions) {
        const itemId = s.itemId && validItemIds.has(s.itemId) ? s.itemId : null;
        const confidence = Number.isFinite(s.confidence)
          ? Math.min(1, Math.max(0, s.confidence))
          : 0;
        if (!byProd.has(s.prod)) byProd.set(s.prod, { itemId, confidence });
      }
    }
  } catch {
    // Unparseable model output -> all-null below (graceful, manual mapping).
  }

  return inputProducts.map((p) => {
    const m = byProd.get(p.prod);
    return {
      prod: p.prod,
      itemId: m?.itemId ?? null,
      confidence: m?.confidence ?? 0,
    };
  });
}
