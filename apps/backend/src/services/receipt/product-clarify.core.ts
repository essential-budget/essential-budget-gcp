/**
 * Pure logic for post-scan product clarification (the clarify-products
 * dialog): build the model prompt that matches user-typed product
 * descriptions onto the fixed taxonomy, and validate its output.
 * Dependency-light (type-only AI import + zod + the shared taxonomy) so it
 * unit-tests without the AI provider / DB graph; the service does the Gemini
 * call and the route does the RLS read + persistence.
 */

import { z } from 'zod';
import { PRODUCT_TAXONOMY } from '@my-eb-app/shared';
import type { AIMessage } from '../../lib/ai-providers';
import { taxonomyPromptBlock } from '../receipt-parse.schema';

export interface ClarifyInputProduct {
  /** receipt_line_items.id (echoed back by the model). */
  id: string;
  /** The user's clearer description of the product. */
  nm: string;
}

/** The model's output shape: one taxonomy pick (or null) per line id. */
export const ClarifyMatchesResponseSchema = z.object({
  matches: z.array(
    z.object({
      id: z.string(),
      canonical: z.string().nullable(),
    }),
  ),
});

/**
 * Valid AI matches are REAL taxonomy entries; `other` is never a match - it is
 * exactly the unclear state the user is trying to leave, and it must never
 * feed community pricing.
 */
const MATCHABLE = new Set(PRODUCT_TAXONOMY.filter((t) => t !== 'other'));

/**
 * Build the system+user messages: the taxonomy is the fixed candidate list,
 * the user's typed descriptions are the things to classify. Conservative by
 * instruction: an unsure guess comes back null rather than mis-classifying.
 */
export function buildClarifyMessages(
  products: ClarifyInputProduct[],
): AIMessage[] {
  const system = [
    'You classify household/retail products onto a fixed taxonomy.',
    'For each product description, choose the SINGLE best canonical from this',
    `taxonomy: ${taxonomyPromptBlock()}`,
    'Return null when no entry is a clear fit ("other" is never an answer -',
    'it means unclassifiable). Be conservative: prefer null over guessing.',
    'Respond as JSON: {"matches":[{"id":"<id>","canonical":"<taxonomy entry or null>"}]},',
    "exactly one entry per product, echoing each product's id.",
  ].join('\n');

  const productLines = products
    .map((p, i) => `${i + 1}. id: ${p.id} | description: "${p.nm}"`)
    .join('\n');
  const user = `Products to classify:\n${productLines}`;

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/**
 * Validate the model's raw output into one match per input line (in input
 * order; the model may drop, reorder, or duplicate). Guards against a
 * hallucinated canonical (only real taxonomy entries survive; `other` and
 * off-taxonomy inventions -> null). A malformed response degrades to all-null
 * (the typed names still save; the user can retype and retry) rather than
 * throwing.
 */
export function parseAndValidateClarifyMatches(
  rawContent: string,
  inputs: ClarifyInputProduct[],
): Array<{ id: string; prod: string | null }> {
  const byId = new Map<string, string | null>();
  try {
    const parsed = ClarifyMatchesResponseSchema.safeParse(
      JSON.parse(rawContent),
    );
    if (parsed.success) {
      for (const m of parsed.data.matches) {
        if (byId.has(m.id)) continue;
        const canonical = m.canonical?.toLowerCase().trim() ?? null;
        byId.set(
          m.id,
          canonical && MATCHABLE.has(canonical) ? canonical : null,
        );
      }
    }
  } catch {
    // Unparseable model output -> all-null below (graceful; retry is cheap).
  }

  return inputs.map((p) => ({ id: p.id, prod: byId.get(p.id) ?? null }));
}
