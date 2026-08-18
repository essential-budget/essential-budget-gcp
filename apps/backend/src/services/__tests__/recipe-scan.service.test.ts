/**
 * Unit test for the REAL recipe-scan model call (`recipeScanDeps.callModel`'s
 * default, `callRecipeScanModel`). The core/glue test (`recipe-scan.core.test.ts`)
 * injects a fake `callModel`, which leaves the real tracked-provider call
 * uncovered; this file covers it by mocking ONLY `createTrackedAIProvider` (the
 * one external dependency) so we assert the call is wired correctly WITHOUT a
 * real Gemini request: the right endpoint label, the unified AI budget cap, the
 * SSE firebaseUid, deterministic temperature, the thinking budget, the
 * structured-output schema, and that it returns `response.content`.
 *
 * The mock spreads the real module and overrides only the factory (the
 * rate-limiter precedent) so every other export survives for any sibling test in
 * the same `bun test` process. No sibling test invokes the real factory unmocked:
 * the route test injects `recipeScanDeps.callModel`, recipe-pricing uses its own
 * DI seam, and the product-mappings route mocks the whole suggest service.
 */

import { describe, it, expect, beforeEach, mock } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';

import * as realTracked from '../../lib/services/ai-provider-tracked.service';
import type { AIMessage } from '../../lib/ai-providers';

// The captured getCompletion call args + the canned response.
const getCompletion = mock(
  async (..._args: unknown[]) =>
    ({
      content: '{"ok":true}',
      requestId: 'req-1',
      tokens: { prompt: 1, completion: 1, thinking: 0, total: 2 },
      provider: 'gemini',
      model: 'gemini-3.5-flash',
    }) as unknown,
);

mock.module('../../lib/services/ai-provider-tracked.service', () => ({
  ...realTracked,
  createTrackedAIProvider: () => ({ getCompletion }),
}));

const { recipeScanDeps, RECIPE_SCAN_AI_ENDPOINT, RECIPE_SCAN_THINKING_BUDGET } =
  await import('../shopping/recipe-scan.service');
const { MONTHLY_AI_BUDGET_CENTS } = await import(
  '../../lib/config/ai-pricing.config'
);

beforeEach(() => {
  getCompletion.mockClear();
});

describe('callRecipeScanModel (the real default callModel)', () => {
  it('calls the tracked provider with the recipe-scan label, the unified budget, and returns content', async () => {
    const content = await recipeScanDeps.callModel({
      pgUserId: 'user-1',
      firebaseUid: 'fb-1',
      source: { kind: 'image', imageBase64: 'imgdata' },
      correlationId: 'corr-1',
    });
    expect(content).toBe('{"ok":true}');

    expect(getCompletion).toHaveBeenCalledTimes(1);
    const args = getCompletion.mock.calls[0] as unknown[];
    expect(args[0]).toBe('user-1'); // pgUserId
    expect(args[1]).toBe(RECIPE_SCAN_AI_ENDPOINT); // 'recipe-scan' label
    const messages = args[2] as AIMessage[];
    expect(messages[1].imageBase64).toBe('imgdata'); // the image flows through
    expect(args[3]).toBe('high'); // reasoning level (fleet-wide 'high' since 2026-08-18)
    expect(args[4]).toBe(0.2); // deterministic temperature
    expect(args[5]).toBe('corr-1'); // correlationId
    expect(typeof args[6]).toBe('object'); // the JSON output schema
    // The unified monthly AI budget + the SSE routing id (the meter event).
    expect(args[7]).toEqual({
      firebaseUid: 'fb-1',
      limitCents: MONTHLY_AI_BUDGET_CENTS,
    });
    expect(args[8]).toBe(RECIPE_SCAN_THINKING_BUDGET);
  });

  it('attaches a PDF as a document when the source is a pdf', async () => {
    await recipeScanDeps.callModel({
      pgUserId: 'u',
      firebaseUid: 'f',
      source: { kind: 'pdf', pdfBase64: 'pdfdata' },
    });
    const messages = getCompletion.mock.calls[0][2] as AIMessage[];
    expect(messages[1].fileBase64).toBe('pdfdata');
    expect(messages[1].fileMimeType).toBe('application/pdf');
  });

  it('propagates a provider throw (e.g. the AI-budget 429 HTTPException)', async () => {
    getCompletion.mockRejectedValueOnce(new Error('AI budget exceeded'));
    await expect(
      recipeScanDeps.callModel({
        pgUserId: 'u',
        firebaseUid: 'f',
        source: { kind: 'image', imageBase64: 'x' },
      }),
    ).rejects.toThrow('AI budget exceeded');
  });
});
