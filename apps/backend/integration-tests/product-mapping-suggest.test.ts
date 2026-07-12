/**
 * AI product->Item placement service (M4, Step 6). DB-direct against
 * my_eb_app_dev. The Gemini call is stubbed (spyOn the base provider, which is
 * the MockAIProvider singleton in test env) so we exercise the REAL path:
 * load the budget's Items (RLS), build the candidate list, run the tracked
 * provider (its dollar/token budget checks + ai_usage recording against the real
 * DB), and validate the model output against the REAL Item ids (the
 * hallucinated-id guard). Premium gating + the rate limit are route concerns,
 * covered by the route test.
 *
 *   DATABASE_URL=postgresql://j@localhost:5432/my_eb_app_dev \
 *     bun test --preload ./test-preload.ts integration-tests/product-mapping-suggest.test.ts
 */

import { describe, test, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { suggestProductMappings } from '../src/services/shopping/product-mapping-suggest.service';
import { createFlowRepository } from '../src/repositories/flow.repository';
import { aiProvider } from '../src/lib/ai-providers';
import { redisService } from '../src/services/redis';
import type { AIResponse } from '../src/lib/ai-providers';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let userId: string;
let budgetId: string;
let groceriesItem: string;
const userIds: string[] = [];
const budgetIds: string[] = [];
let aiSpy: ReturnType<typeof spyOn>;
let publishSpy: ReturnType<typeof spyOn>;

/** A canned model reply; `model` must be priced so recordUsage can cost it. */
function aiReply(suggestions: unknown): AIResponse {
  return {
    content: JSON.stringify({ suggestions }),
    tokens: { prompt: 40, completion: 12, thinking: 0, total: 52 },
    provider: 'mock',
    model: 'gemini-3.5-flash',
    temperature: 0.2,
  } as AIResponse;
}

async function makeItem(name: string): Promise<string> {
  const accountId = randomUUID();
  const categoryId = randomUUID();
  const itemId = randomUUID();
  await sql`INSERT INTO accounts (id, budget_id, name, balance, sort_order) VALUES (${accountId}, ${budgetId}, ${`Checking ${name}`}, 0, 0)`;
  await sql`INSERT INTO categories (id, budget_id, name, type, sort_order) VALUES (${categoryId}, ${budgetId}, ${name}, 'E', 0)`;
  await sql`
    INSERT INTO flows (id, budget_id, account_id, category_id, name, track_actuals, sort_order)
    VALUES (${itemId}, ${budgetId}, ${accountId}, ${categoryId}, ${name}, true, 0)
  `;
  await sql`
    INSERT INTO schedules (flow_id, amount, is_repeating, is_weekly, interval_every, start_date)
    VALUES (${itemId}, 2000, true, true, 1, CURRENT_DATE)
  `;
  return itemId;
}

beforeEach(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  aiSpy = spyOn(aiProvider, 'getCompletion');
  userId = randomUUID();
  budgetId = randomUUID();
  userIds.push(userId);
  budgetIds.push(budgetId);
  await sql`INSERT INTO users (id, firebase_uid, email) VALUES (${userId}, ${FIREBASE_UID(userId)}, ${`suggest-${RUN_ID}-${userId.slice(0, 8)}@example.com`})`;
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Suggest Test', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`suggest-${userId}@example.com`}, 'owner', NOW())
  `;
  groceriesItem = await makeItem('Groceries');
  await makeItem('Home supplies');
});

afterEach(async () => {
  aiSpy.mockRestore();
  publishSpy.mockRestore();
  if (budgetIds.length)
    await sql`DELETE FROM budgets WHERE id = ANY(${budgetIds}::uuid[])`;
  if (userIds.length)
    await sql`DELETE FROM ai_usage WHERE user_id = ANY(${userIds}::uuid[])`;
  if (userIds.length)
    await sql`DELETE FROM users WHERE id = ANY(${userIds}::uuid[])`;
  userIds.length = 0;
  budgetIds.length = 0;
});

describe('suggestProductMappings (M4, Step 6)', () => {
  test('returns the model suggestion, keeping only real Flow ids (hallucination guard)', async () => {
    // The model references Flows by their 1-based POSITION in the prompt, not by
    // id (an LLM garbles UUIDs). Resolve groceries' position the same way the
    // service builds the candidate list, so the mock is order-independent.
    const candidates = (
      await createFlowRepository().findByBudgetId(userId, budgetId)
    ).filter((i): i is NonNullable<typeof i> => i != null);
    const groceriesPos =
      candidates.findIndex((i) => i.id === groceriesItem) + 1;

    aiSpy.mockResolvedValueOnce(
      aiReply([
        { product: 1, flow: groceriesPos, confidence: 0.9 }, // milk -> groceries (real)
        { product: 2, flow: 99, confidence: 0.8 }, // nails -> out of range -> null (guard)
      ]),
    );

    const out = await suggestProductMappings({
      pgUserId: userId,
      budgetId,
      firebaseUid: FIREBASE_UID(userId),
      products: [
        { prod: 'milk', nm: 'Whole Milk' },
        { prod: 'nails', nm: 'Framing Nails' },
      ],
    });

    expect(out).toEqual([
      // The flowId wire key rides each suggestion (slice 5.1).
      {
        prod: 'milk',
        flowId: groceriesItem,
        confidence: 0.9,
      },
      { prod: 'nails', flowId: null, confidence: 0.8 },
    ]);

    // The model is given the candidate Flows by NAME + position, never their
    // opaque ids (see product-mapping-suggest.core).
    expect(aiSpy).toHaveBeenCalledTimes(1);
    const messages = aiSpy.mock.calls[0]![0] as Array<{ content: string }>;
    const systemContent = messages[0]!.content;
    expect(systemContent).toContain('Groceries');
    expect(systemContent).toContain('Home supplies');

    // Usage was recorded against the unified budget under our endpoint label.
    const [usage] = await sql<Array<{ endpoint: string }>>`
      SELECT endpoint FROM ai_usage WHERE user_id = ${userId}::uuid
    `;
    expect(usage?.endpoint).toBe('product-mapping-suggest');
  });

  test('an empty budget short-circuits to all-null without calling the model', async () => {
    // Remove the seeded items so the budget has none.
    await sql`DELETE FROM flows WHERE budget_id = ${budgetId}::uuid`;

    const out = await suggestProductMappings({
      pgUserId: userId,
      budgetId,
      firebaseUid: FIREBASE_UID(userId),
      products: [{ prod: 'milk', nm: 'Whole Milk' }],
    });

    expect(out).toEqual([{ prod: 'milk', flowId: null, confidence: 0 }]);
    expect(aiSpy).not.toHaveBeenCalled(); // no flows -> no model spend
  });

  test('a non-member cannot read this budget (RLS) -> no candidate Flows -> all-null', async () => {
    const intruder = randomUUID();
    userIds.push(intruder);
    await sql`INSERT INTO users (id, firebase_uid, email) VALUES (${intruder}, ${FIREBASE_UID(intruder)}, ${`suggest-intruder-${RUN_ID}@example.com`})`;

    const out = await suggestProductMappings({
      pgUserId: intruder, // not granted access to budgetId
      budgetId,
      firebaseUid: FIREBASE_UID(intruder),
      products: [{ prod: 'milk', nm: 'Whole Milk' }],
    });

    expect(out).toEqual([{ prod: 'milk', flowId: null, confidence: 0 }]);
    expect(aiSpy).not.toHaveBeenCalled(); // RLS hid the Flows -> nothing to map
  });
});
