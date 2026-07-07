/**
 * Pure logic for AI product->Item placement (M4, Step 6): build the model prompt
 * and map its output back to real Item ids. Dependency-light (type-only AI
 * import + zod) so it unit-tests without the AI provider / DB graph; the service
 * does the RLS read + the model call and hands the rows here.
 *
 * Items and products are referenced to the model by their 1-based POSITION in
 * the prompt, never by their opaque database id. An LLM reliably emits a small
 * integer but frequently garbles a 36-char UUID, and a single wrong character
 * used to fail the id-validity check and null the whole suggestion - which is
 * why "Suggest with AI" could never confidently map anything. The model returns
 * numbers; we resolve them to real Item ids here.
 */

import { z } from 'zod';
import type { AIMessage } from '../../lib/ai-providers';
import type { ProductMappingSuggestion } from '@my-eb-app/shared/schemas/budget-tracker';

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
 * The model's raw output shape, and the structured-output schema handed to
 * Gemini (so the two can never drift). Both references are 1-based indices into
 * the prompt's lists: `product` into the products list, `item` into the Items
 * list, with `item: 0` meaning "no confident match". Plain integers only - no
 * ids, no nullable union - so the model has nothing hard to transcribe.
 */
export const SuggestModelResponseSchema = z.object({
  suggestions: z.array(
    z.object({
      product: z.number().int(),
      item: z.number().int(),
      confidence: z.number(),
    }),
  ),
});

/**
 * Build the system+user messages: the budget's Items are the numbered candidate
 * list, the products the numbered things to classify. The model returns, per
 * product, the Item's NUMBER (or 0 for none). We ask it to be conservative so an
 * unsure guess comes back 0 rather than mis-mapping spend.
 */
export function buildSuggestMessages(
  items: SuggestCandidateItem[],
  products: SuggestInputProduct[],
): AIMessage[] {
  const itemLines = items
    .map((it, i) => `${i + 1}. "${it.nm}" - category "${it.catNm}" (${it.typ})`)
    .join('\n');

  const system = [
    "You map household shopping products to a budget's line items (Items).",
    'For each product, return the NUMBER of the SINGLE Item that purchase best',
    'belongs to. Map a product whenever a listed Item is a reasonable home for',
    'that kind of purchase - for example food, drink, and groceries to a',
    'food/groceries Item; cleaning, paper, and kitchen/home goods to a household',
    'Item; toiletries and grooming to a personal-care Item. Do NOT return 0 just',
    'because two Items could both fit - pick the better one. Return 0 ONLY when no',
    'listed Item is a plausible home for the product, or the product text is too',
    'unclear to place. Prefer expense Items (type E); never map to a transfer Item',
    '(type T). Use only the Item numbers shown.',
    '',
    'Budget Items:',
    itemLines,
    '',
    'Respond as JSON: {"suggestions":[{"product":<product number>,"item":<Item',
    'number, 0 for none>,"confidence":<0..1>}]}, exactly one entry per product.',
  ].join('\n');

  const productLines = products
    .map((p, i) => `${i + 1}. ${p.prod} ("${p.nm}")`)
    .join('\n');
  const user = `Products to classify (reference each by its number):\n${productLines}`;

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/**
 * Validate the model's raw output into one suggestion per input product (in
 * input order; the model may drop, reorder, or duplicate). The product/Item
 * numbers are resolved back to real rows: an out-of-range product number is
 * ignored, and an `item` of 0 or out of range resolves to null (no match) - so a
 * mis-numbered guess degrades to "unmapped" rather than mis-mapping spend.
 * Confidence is clamped to 0..1. A malformed response degrades to all-null (the
 * user just maps manually) rather than throwing.
 */
export function parseAndValidateSuggestions(
  rawContent: string,
  items: SuggestCandidateItem[],
  inputProducts: SuggestInputProduct[],
): ProductMappingSuggestion[] {
  // product number (1-based) -> resolved mapping; the first entry per product
  // wins if the model duplicates one.
  const byProduct = new Map<
    number,
    { itemId: string | null; confidence: number }
  >();
  try {
    const parsed = SuggestModelResponseSchema.safeParse(JSON.parse(rawContent));
    if (parsed.success) {
      for (const s of parsed.data.suggestions) {
        if (s.product < 1 || s.product > inputProducts.length) continue;
        if (byProduct.has(s.product)) continue;
        const itemId =
          s.item >= 1 && s.item <= items.length ? items[s.item - 1].id : null;
        const confidence = Number.isFinite(s.confidence)
          ? Math.min(1, Math.max(0, s.confidence))
          : 0;
        byProduct.set(s.product, { itemId, confidence });
      }
    }
  } catch {
    // Unparseable model output -> all-null below (graceful, manual mapping).
  }

  return inputProducts.map((p, i) => {
    const m = byProduct.get(i + 1);
    return {
      prod: p.prod,
      itemId: m?.itemId ?? null,
      confidence: m?.confidence ?? 0,
    };
  });
}
