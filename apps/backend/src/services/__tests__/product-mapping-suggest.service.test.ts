/**
 * Unit coverage for the suggest SERVICE orchestration (slice 3.2): the budget's
 * Flows load through the Flow repository (RLS read), become the numbered
 * candidate list for the tracked Gemini call (under the
 * `product-mapping-suggest` usage label), and the model's index output resolves
 * back to real Flow ids carrying BOTH wire keys (`flowId` twins the legacy
 * `flowId`). The pure prompt/parse logic is covered in
 * product-mapping-suggest.core.test.ts; the DB + quota path in
 * integration-tests/product-mapping-suggest.test.ts.
 */

import { describe, it, expect, mock, afterAll, spyOn } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.PORT ||= '3457';
process.env.NODE_ENV ||= 'test';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const GROCERIES = '3f2b8c1a-9e4d-4a7b-8c2e-1d5f6a7b9c0e';

// Capture-then-delegate (see changes-route.test.ts): bun's mock.module is
// process-global, so a bare permanent mock would starve later test files of
// the real tracked provider. The flag flips off in afterAll.
const realTrackedModule = await import(
  '../../lib/services/ai-provider-tracked.service'
);
const realCreateTracked = realTrackedModule.createTrackedAIProvider;
let trackedMockActive = true;
afterAll(() => {
  trackedMockActive = false;
});
const getCompletionMock = mock(async () => ({
  content: JSON.stringify({
    suggestions: [{ product: 1, flow: 1, confidence: 0.9 }],
  }),
}));
mock.module('../../lib/services/ai-provider-tracked.service', () => ({
  ...realTrackedModule,
  createTrackedAIProvider: (
    ...args: Parameters<typeof realCreateTracked>
  ): ReturnType<typeof realCreateTracked> =>
    trackedMockActive
      ? ({
          getCompletion: getCompletionMock,
        } as unknown as ReturnType<typeof realCreateTracked>)
      : realCreateTracked(...args),
}));

const { suggestProductMappings, PRODUCT_MAPPING_SUGGEST_ENDPOINT } =
  await import('../shopping/product-mapping-suggest.service');
const { FlowRepository } = await import('../../repositories/flow.repository');

describe('suggestProductMappings service orchestration (slice 3.2)', () => {
  it('loads Flows via the Flow repository, prompts the tracked model in Flow language, and emits flowId', async () => {
    const flowSpy = spyOn(
      FlowRepository.prototype,
      'findByBudgetId',
    ).mockResolvedValue([
      {
        id: GROCERIES,
        nm: 'Weekly groceries',
        category: { nm: 'Food', typ: 'E' },
      },
    ] as never);

    try {
      const out = await suggestProductMappings({
        pgUserId: PG_USER,
        budgetId: BUDGET,
        firebaseUid: 'fb-uid',
        products: [{ prod: 'milk', nm: 'Whole Milk' }],
        correlationId: 'cid-suggest',
      });

      // The RLS read is the candidate source.
      expect(flowSpy.mock.calls).toEqual([[PG_USER, BUDGET]]);

      // One tracked model call under the analytics label, with the Flow-worded
      // prompt (candidates by NUMBER, never by UUID).
      expect(getCompletionMock).toHaveBeenCalledTimes(1);
      const args = getCompletionMock.mock.calls[0] as unknown[];
      expect(args[0]).toBe(PG_USER);
      expect(args[1]).toBe(PRODUCT_MAPPING_SUGGEST_ENDPOINT);
      const messages = args[2] as Array<{ role: string; content: string }>;
      expect(messages[0].content).toContain('Budget Flows:');
      expect(messages[0].content).toContain('1. "Weekly groceries"');
      expect(messages[0].content).not.toContain(GROCERIES);

      // Index output resolved to the real Flow id.
      expect(out).toEqual([
        { prod: 'milk', flowId: GROCERIES, confidence: 0.9 },
      ]);
    } finally {
      flowSpy.mockRestore();
    }
  });
});
