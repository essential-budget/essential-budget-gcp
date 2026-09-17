/**
 * AI product->Flow placement (M4, Step 6, PREMIUM). Given unmapped products and
 * the budget's Flows, asks Gemini which Flow each product best maps to. SUGGEST
 * ONLY: nothing persists here - the user confirms via the normal upsert path.
 *
 * Premium gating + the daily rate limit live on the route; this service draws
 * the unified AI budget through the tracked provider (which checks the dollar +
 * token caps, records usage under the `product-mapping-suggest` endpoint label,
 * and publishes the SSE quota event). Gemini only, same-model (no retry/escalation
 * here - a malformed response degrades to all-null so the user maps manually).
 */

import { z } from 'zod';
import { createFlowRepository } from '../../repositories/flow.repository';
import { createTrackedAIProvider } from '../../lib/services/ai-provider-tracked.service';

/**
 * Injectable factories (P.6a/P.9b deps-holder pattern): read at CALL time so
 * the unit test stubs them here instead of mock.module-ing the modules,
 * which is load-order dependent under bun's process-global mocks (D-035).
 */
export const productMappingSuggestDeps = {
  createFlowRepository,
  createTrackedAIProvider,
};
import { stripBoundsForGemini } from '../receipt-parse.schema';
import { MONTHLY_AI_BUDGET_CENTS } from '../../lib/config/ai-pricing.config';
import type {
  ProductMappingSuggestion,
  SuggestProductMappings,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { Flow } from '@my-eb-app/shared/types/budget-tracker';
import type { RepositoryOptions } from '../../repositories/base.repository';
import {
  buildSuggestMessages,
  parseAndValidateSuggestions,
  SuggestModelResponseSchema,
} from './product-mapping-suggest.core';

/** Usage label (analytics only; all metered AI draws the unified budget). */
export const PRODUCT_MAPPING_SUGGEST_ENDPOINT = 'product-mapping-suggest';

/** The model's output shape (index-based), bounds stripped for Gemini
 * structured output. */
const suggestJsonSchema = stripBoundsForGemini(
  z.toJSONSchema(SuggestModelResponseSchema),
) as Record<string, unknown>;

export async function suggestProductMappings(opts: {
  pgUserId: string;
  budgetId: string;
  firebaseUid: string;
  products: SuggestProductMappings['products'];
  correlationId?: string;
  options?: RepositoryOptions;
}): Promise<ProductMappingSuggestion[]> {
  const { pgUserId, budgetId, firebaseUid, products, correlationId, options } =
    opts;

  // The budget's Flows are the candidate list (RLS via findByBudgetId).
  const flows = (
    await productMappingSuggestDeps
      .createFlowRepository()
      .findByBudgetId(pgUserId, budgetId)
  ).filter((f): f is Flow => f != null);
  // Nothing to map to -> no suggestions; skip the model (no spend).
  if (flows.length === 0) {
    return products.map((p) => ({
      prod: p.prod,
      flowId: null,
      confidence: 0,
    }));
  }

  const candidateFlows = flows.map((f) => ({
    id: f.id,
    nm: f.nm,
    catNm: f.category.nm,
    typ: f.category.typ,
  }));
  const messages = buildSuggestMessages(candidateFlows, products);

  const tracked = productMappingSuggestDeps.createTrackedAIProvider(options);
  const response = await tracked.getCompletion(
    pgUserId,
    PRODUCT_MAPPING_SUGGEST_ENDPOINT,
    messages,
    // A premium feature that must actually land its matches: a mid-tier model
    // classifies far better than the cheapest, and the request is small (a
    // numbered list in, a few integers out), so the cost stays low.
    // Owner direction 2026-09-17: every flash-tier feature runs at 'high' thinking on gemini-3.8-flash. Unmeasured; the cost and accuracy effect are open until a live run records them.
    'high',
    0.2, // deterministic
    correlationId,
    suggestJsonSchema,
    { firebaseUid, limitCents: MONTHLY_AI_BUDGET_CENTS },
  );

  return parseAndValidateSuggestions(
    response.content,
    candidateFlows,
    products,
  );
}
