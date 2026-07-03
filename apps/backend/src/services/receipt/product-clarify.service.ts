/**
 * Post-scan product clarification (the clarify-products dialog): given
 * user-typed descriptions for lines the scan left unclear (canonical `other`
 * or none), ask Gemini which taxonomy canonical each description belongs to.
 * MATCH ONLY: persistence happens in the repository under the receipt version.
 *
 * Available to every tier - it exists to make an already-AI scan's output
 * correct. Free users get it bundled with the scanned receipt (no premium
 * gate; the route's daily rate limit bounds volume); premium draws the
 * unified AI budget. Both go through the tracked provider (dollar + token
 * caps, usage recorded under the endpoint label, SSE quota event). Gemini
 * only, same-model, no retry/escalation: a malformed response degrades to
 * all-null (the typed names still save; the user can retype and retry).
 */

import { z } from 'zod';
import { createTrackedAIProvider } from '../../lib/services/ai-provider-tracked.service';
import { stripBoundsForGemini } from '../receipt-parse.schema';
import { MONTHLY_AI_BUDGET_CENTS } from '../../lib/config/ai-pricing.config';
import type { RepositoryOptions } from '../../repositories/base.repository';
import {
  buildClarifyMessages,
  parseAndValidateClarifyMatches,
  ClarifyMatchesResponseSchema,
  type ClarifyInputProduct,
} from './product-clarify.core';

/** Usage label (analytics only; all metered AI draws the unified budget). */
export const RECEIPT_PRODUCT_CLARIFY_ENDPOINT = 'receipt-product-clarify';

/** The model's output shape, bounds stripped for Gemini structured output. */
const clarifyJsonSchema = stripBoundsForGemini(
  z.toJSONSchema(ClarifyMatchesResponseSchema),
) as Record<string, unknown>;

export async function clarifyReceiptProducts(opts: {
  pgUserId: string;
  firebaseUid: string;
  products: ClarifyInputProduct[];
  correlationId?: string;
  options?: RepositoryOptions;
}): Promise<Array<{ id: string; prod: string | null }>> {
  const { pgUserId, firebaseUid, products, correlationId, options } = opts;
  // Nothing unclear submitted -> no matches; skip the model (no spend).
  if (products.length === 0) return [];

  const tracked = createTrackedAIProvider(options);
  const response = await tracked.getCompletion(
    pgUserId,
    RECEIPT_PRODUCT_CLARIFY_ENDPOINT,
    buildClarifyMessages(products),
    'low', // a classification; low reasoning keeps the cost down
    0.2, // deterministic
    correlationId,
    clarifyJsonSchema,
    { firebaseUid, limitCents: MONTHLY_AI_BUDGET_CENTS },
  );

  return parseAndValidateClarifyMatches(response.content, products);
}
