/**
 * Sync proposal job integration tests (slice S4) - repo-direct against
 * my_eb_app_test with a REAL TrackedAIProvider (real ai_usage accounting,
 * real credit draw path) wrapping a fake base provider, so the suite proves
 * the real seams end to end:
 *
 * - job lifecycle: trigger -> running -> ready, with the validated result
 *   cached under the residue hash (migration 127) and the proposal's E6
 *   amounts hand-computed from the seeded receipts;
 * - credits drawn ONCE per residue hash (E8): the model is called and the
 *   ai_usage row written exactly once; a repeat sync is a cache hit with no
 *   new spend;
 * - residue-only invocation: a merchant covered by a stored routing rule
 *   never reaches the prompt and its spend never leaks into a proposed
 *   flow's amount;
 * - failure -> retryable (E1): a provider error lands in 'failed' with
 *   retryable true, DURABLY (the migration-128 row any instance can read),
 *   and a re-trigger succeeds;
 * - durable job state: the running/failed answer is instance-independent
 *   (the in-DB row, not process memory), concurrent triggers claim exactly
 *   ONE job (the atomic claim = the cross-instance double-spend guard), and
 *   a crashed instance's stale running row reaps to a retryable failure and
 *   is reclaimable;
 * - RLS: a stranger sees the empty-budget shape, never the cached build,
 *   cannot claim a job, and cannot read a job row.
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_test \
 *     bun test integration-tests/receipt-sync-job.test.ts
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { createReceiptSyncJobRepository } from '../src/repositories/receipt-sync-job.repository';
import { createReceiptSyncRuleRepository } from '../src/repositories/receipt-sync-rule.repository';
import { createAIUsageRepository } from '../src/repositories/ai-usage.repository';
import { TrackedAIProvider } from '../src/lib/services/ai-provider-tracked.service';
import type { AIProvider, AIMessage } from '../src/lib/ai-providers';
import {
  receiptBudgetSyncDeps,
  triggerReceiptSync,
  getReceiptSyncStatus,
} from '../src/services/receipt-budget-sync.service';
import { ReceiptSyncStatusSchema } from '@my-eb-app/shared/schemas/budget-tracker';

const RUN_ID = randomUUID().slice(0, 8);

let userId: string;
let strangerId: string;
let budgetId: string;
let failBudgetId: string;
let staleBudgetId: string;
let concurrentBudgetId: string;
let existingFlowId: string;

let fpN = 0;

/** What the fake base provider does on the next call. 'gate' holds the
 * response until `releaseGate()` so tests can observe the running state. */
const providerBehavior: { mode: 'ok' | 'throw' | 'gate' } = { mode: 'ok' };
let releaseGate: () => void = () => {};
let gate: Promise<void> = Promise.resolve();
function armGate(): void {
  providerBehavior.mode = 'gate';
  gate = new Promise((resolve) => {
    releaseGate = resolve;
  });
}
const providerCalls: AIMessage[][] = [];

const VALID_RESPONSE = JSON.stringify({
  newCategories: [{ name: 'Groceries', parentExisting: 0, parentNew: 0 }],
  flows: [
    {
      name: 'Fresh Mart',
      existingCategory: 0,
      newCategory: 1,
      cadence: 'monthly',
      amountBasis: 'variable',
    },
  ],
  merchantRules: [{ merchant: 1, existingFlow: 0, newFlow: 1 }],
  productRules: [],
});

const fakeBaseProvider = {
  getCompletion: async (messages: AIMessage[]) => {
    providerCalls.push(messages);
    if (providerBehavior.mode === 'throw') {
      throw new Error('simulated provider outage');
    }
    if (providerBehavior.mode === 'gate') {
      await gate;
    }
    return {
      content: VALID_RESPONSE,
      tokens: { prompt: 100000, completion: 2500, thinking: 0, total: 102500 },
      provider: 'fake',
      model: 'fake-pro',
    };
  },
} as unknown as AIProvider;

const originalCreateTracked = receiptBudgetSyncDeps.createTrackedAIProvider;

async function seedReceipt(
  targetBudgetId: string,
  mer: string,
  merN: string,
  date: string,
  totalCents: number,
): Promise<void> {
  const repo = createReceiptRepository({ firebaseUid: `firebase_${userId}` });
  fpN += 1;
  await repo.create(userId, targetBudgetId, {
    createdBy: userId,
    pst: 'C',
    review: false,
    mer,
    merN,
    dt: date,
    tot: totalCents,
    fp: `fp${fpN}-${RUN_ID}`,
  });
}

async function waitForSettled(
  pgUserId: string,
  targetBudgetId: string,
): Promise<ReturnType<typeof ReceiptSyncStatusSchema.parse>> {
  const start = Date.now();
  for (;;) {
    const status = ReceiptSyncStatusSchema.parse(
      await getReceiptSyncStatus(pgUserId, targetBudgetId),
    );
    if (status.state !== 'running') return status;
    if (Date.now() - start > 10_000) throw new Error('sync never settled');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function aiUsageRows(): Promise<
  Array<{ error: string | null; total_cost_cents: number }>
> {
  return sql<Array<{ error: string | null; total_cost_cents: number }>>`
    SELECT error, total_cost_cents::float AS total_cost_cents
    FROM ai_usage
    WHERE user_id = ${userId}::uuid AND endpoint = 'receipt-budget-build'
  `;
}

beforeAll(async () => {
  // The REAL tracked provider (real budget gates, real ai_usage insert, real
  // purchased-credit draw path) over the fake base provider.
  receiptBudgetSyncDeps.createTrackedAIProvider = ((options) =>
    new TrackedAIProvider(
      createAIUsageRepository(options),
      fakeBaseProvider,
    )) as typeof receiptBudgetSyncDeps.createTrackedAIProvider;

  userId = randomUUID();
  strangerId = randomUUID();
  for (const id of [userId, strangerId]) {
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${id}, ${`firebase_${id}`}, ${`sync-job-${id}@example.com`})
    `;
  }
  // Premium: the sync call draws the premium AI allowance window.
  await sql`
    INSERT INTO subscriptions (user_id, tier, status)
    VALUES (${userId}, 'premium', 'active')
  `;

  budgetId = randomUUID();
  failBudgetId = randomUUID();
  staleBudgetId = randomUUID();
  concurrentBudgetId = randomUUID();
  for (const [id, name] of [
    [budgetId, 'Sync Job'],
    [failBudgetId, 'Sync Job Fail'],
    [staleBudgetId, 'Sync Job Stale'],
    [concurrentBudgetId, 'Sync Job Concurrent'],
  ] as const) {
    await sql`
      INSERT INTO budgets (id, name, currency, receipts_first)
      VALUES (${id}, ${name}, 'USD', true)
    `;
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${id}, ${userId}, ${`sync-job-${userId}@example.com`}, 'owner', NOW())
    `;
  }
  // strangerId deliberately has NO budget_access row anywhere.

  // Existing structure: KROGER routes to a real flow via a stored USER rule,
  // so it is covered (out of the residue and out of the prompt).
  const categoryId = randomUUID();
  await sql`
    INSERT INTO categories (id, budget_id, type, name)
    VALUES (${categoryId}, ${budgetId}, 'E', 'Household')
  `;
  const accountId = randomUUID();
  await sql`
    INSERT INTO accounts (id, budget_id, name)
    VALUES (${accountId}, ${budgetId}, 'Checking')
  `;
  existingFlowId = randomUUID();
  await sql`
    INSERT INTO flows (id, budget_id, account_id, category_id, name)
    VALUES (${existingFlowId}, ${budgetId}, ${accountId}, ${categoryId}, 'Household')
  `;
  const stored = await createReceiptSyncRuleRepository().upsertUserRule(
    userId,
    budgetId,
    { kind: 'M', key: 'KROGER', flowId: existingFlowId },
  );
  expect(stored).not.toBeNull();

  // Residue merchant FRESHMART, lineless receipts. Monthly periods from the
  // newest evidence (2026-08-01): P1 (07-01..08-01] = 1000 + 4000, P2
  // (06-01..07-01] = 2000, P3 starts 05-01 but the earliest receipt is
  // 05-05 -> P3 is partial, only 2 covered periods.
  await seedReceipt(budgetId, 'Fresh Mart', 'FRESHMART', '2026-05-05', 3000);
  await seedReceipt(budgetId, 'Fresh Mart', 'FRESHMART', '2026-06-20', 2000);
  await seedReceipt(budgetId, 'Fresh Mart', 'FRESHMART', '2026-07-10', 1000);
  await seedReceipt(budgetId, 'Fresh Mart', 'FRESHMART', '2026-08-01', 4000);
  // Covered merchant spend that must never leak into the proposed amount.
  await seedReceipt(budgetId, 'Kroger', 'KROGER', '2026-08-01', 99900);

  // The failure budget: one residue receipt of its own.
  await seedReceipt(
    failBudgetId,
    'Fresh Mart',
    'FRESHMART',
    '2026-08-01',
    4200,
  );
  // The stale-job budget: one residue receipt for the reap/reclaim tests.
  await seedReceipt(
    staleBudgetId,
    'Fresh Mart',
    'FRESHMART',
    '2026-08-01',
    5100,
  );
  // The concurrency budget: one residue receipt for the claim-race test.
  await seedReceipt(
    concurrentBudgetId,
    'Fresh Mart',
    'FRESHMART',
    '2026-08-01',
    6300,
  );
});

afterAll(async () => {
  receiptBudgetSyncDeps.createTrackedAIProvider = originalCreateTracked;
  // Job rows cascade with their budgets.
  for (const id of [
    budgetId,
    failBudgetId,
    staleBudgetId,
    concurrentBudgetId,
  ]) {
    await sql`DELETE FROM budgets WHERE id = ${id}::uuid`;
  }
  await sql`DELETE FROM ai_usage WHERE user_id = ${userId}::uuid`;
  await sql`DELETE FROM users WHERE id IN (${userId}::uuid, ${strangerId}::uuid)`;
});

describe('job lifecycle (trigger -> ready, hand-computed E6 amounts)', () => {
  test('builds, caches under the residue hash, and draws credits once', async () => {
    const { started } = await triggerReceiptSync(userId, budgetId, {});
    expect(started).toBe(true);

    const status = await waitForSettled(userId, budgetId);
    expect(status.state).toBe('ready');
    const proposal = status.proposal!;
    expect(proposal.model).toBe('fake-pro');
    expect(proposal.cur).toBe('USD');
    expect(proposal.newCategories).toEqual([
      { ref: 1, name: 'Groceries', parentCategoryId: null, parentRef: null },
    ]);
    expect(proposal.flows).toHaveLength(1);
    const flow = proposal.flows[0];
    expect(flow.name).toBe('Fresh Mart');
    expect(flow.cadence).toBe('monthly');
    expect(flow.amountBasis).toBe('variable');
    // avg(P1 = 5000, P2 = 2000) = 3500; KROGER's 99900 stays out.
    expect(flow.amountCents).toBe(3500);
    expect(flow.basis).toEqual({
      receipts: 4,
      firstDate: '2026-05-05',
      lastDate: '2026-08-01',
      coveredPeriods: 2,
      periodTotalsCents: [5000, 2000],
      observedTotalCents: 10000,
    });
    expect(proposal.rules).toEqual([
      {
        kind: 'merchant',
        key: 'FRESHMART',
        name: 'Fresh Mart',
        existingFlowId: null,
        newFlowRef: 1,
      },
    ]);

    // The validated result is cached under the residue hash (E8).
    const cacheRows = await sql<Array<{ model: string }>>`
      SELECT model FROM receipt_sync_build_cache
      WHERE budget_id = ${budgetId}::uuid
        AND residue_hash = ${proposal.residueHash}
    `;
    expect(cacheRows).toHaveLength(1);
    expect(cacheRows[0].model).toBe('fake-pro');

    // The pro call was billed through the REAL accounting: one ai_usage row
    // for the endpoint, with a real nonzero cost (credits drawn).
    const usage = await aiUsageRows();
    expect(usage).toHaveLength(1);
    expect(usage[0].error).toBeNull();
    expect(usage[0].total_cost_cents).toBeGreaterThan(0);
  });

  test('the prompt carried ONLY the residue (covered merchants excluded)', () => {
    expect(providerCalls).toHaveLength(1);
    const prompt = providerCalls[0]
      .map((message) => message.content)
      .join('\n');
    expect(prompt).toContain('Fresh Mart');
    expect(prompt).toContain('Household'); // the chart rides along (E2)
    expect(prompt).not.toContain('KROGER');
    expect(prompt).not.toContain('Kroger');
  });

  test('a repeat sync with nothing new is a cache hit: no new model call, no new spend (E8)', async () => {
    const before = (await aiUsageRows()).length;
    const callsBefore = providerCalls.length;

    const { started } = await triggerReceiptSync(userId, budgetId, {});
    expect(started).toBe(true);
    const status = await waitForSettled(userId, budgetId);
    expect(status.state).toBe('ready');
    expect(status.proposal?.flows[0]?.amountCents).toBe(3500);

    expect(providerCalls.length).toBe(callsBefore);
    expect((await aiUsageRows()).length).toBe(before);
  });
});

describe('failure -> retryable (E1)', () => {
  test('a provider outage fails retryably AND durably; the retry succeeds', async () => {
    providerBehavior.mode = 'throw';
    await triggerReceiptSync(userId, failBudgetId, {});
    const failed = await waitForSettled(userId, failBudgetId);
    expect(failed.state).toBe('failed');
    expect(failed.retryable).toBe(true);
    expect(failed.blocked).toBeNull();
    expect(failed.error).toContain('Try again');
    // The failure is a DURABLE row (state 'F'), so a status poll routed to
    // ANY instance reports it - not just the instance that ran the job.
    const jobRows = await sql<Array<{ state: string; error: string }>>`
      SELECT state, error FROM receipt_sync_jobs
      WHERE budget_id = ${failBudgetId}::uuid
    `;
    expect(jobRows).toHaveLength(1);
    expect(jobRows[0].state).toBe('F');
    expect(jobRows[0].error).toContain('Try again');
    // Nothing was cached for the failed run.
    const cacheRows = await sql<Array<{ id: string }>>`
      SELECT id FROM receipt_sync_build_cache
      WHERE budget_id = ${failBudgetId}::uuid
    `;
    expect(cacheRows).toHaveLength(0);

    providerBehavior.mode = 'ok';
    const { started } = await triggerReceiptSync(userId, failBudgetId, {});
    expect(started).toBe(true); // the failed row is reclaimable
    const retried = await waitForSettled(userId, failBudgetId);
    expect(retried.state).toBe('ready');
    expect(retried.proposal?.flows[0]?.amountCents).toBe(4200);
    // The finished job removed its row: ready is served from the cache.
    const afterRows = await sql<Array<{ state: string }>>`
      SELECT state FROM receipt_sync_jobs
      WHERE budget_id = ${failBudgetId}::uuid
    `;
    expect(afterRows).toHaveLength(0);
  });
});

describe('durable job state (instance-independent, cross-instance single-flight)', () => {
  test('concurrent triggers claim ONE job; status answers running from the DB row; one spend', async () => {
    const usageBefore = (await aiUsageRows()).length;
    const callsBefore = providerCalls.length;
    // The model call is held open by the gate so the running state is
    // observable while triggers race it.
    armGate();
    try {
      // The deploy-overlap scenario: two triggers race (different instances
      // in prod; the claim is the same atomic DB statement either way).
      const results = await Promise.all([
        triggerReceiptSync(userId, concurrentBudgetId, {}),
        triggerReceiptSync(userId, concurrentBudgetId, {}),
      ]);
      expect(results.filter((r) => r.started)).toHaveLength(1);

      // The running answer comes from the durable row, not process memory:
      // the row exists and the status GET reports running with its phase.
      const jobRows = await sql<Array<{ state: string; phase: string }>>`
        SELECT state, phase FROM receipt_sync_jobs
        WHERE budget_id = ${concurrentBudgetId}::uuid
      `;
      expect(jobRows).toHaveLength(1);
      expect(jobRows[0].state).toBe('R');
      const running = ReceiptSyncStatusSchema.parse(
        await getReceiptSyncStatus(userId, concurrentBudgetId),
      );
      expect(running.state).toBe('running');

      // A third trigger while running still joins (no reclaim of a live row).
      const third = await triggerReceiptSync(userId, concurrentBudgetId, {});
      expect(third.started).toBe(false);
    } finally {
      releaseGate();
    }
    const settled = await waitForSettled(userId, concurrentBudgetId);
    expect(settled.state).toBe('ready');
    expect(settled.proposal?.flows[0]?.amountCents).toBe(6300);
    // ONE model call and ONE billed usage row despite three triggers: the
    // atomic claim is the double-spend guard.
    expect(providerCalls.length).toBe(callsBefore + 1);
    expect((await aiUsageRows()).length).toBe(usageBefore + 1);
    providerBehavior.mode = 'ok';
  });

  test("a crashed instance's stale running row reaps to a retryable failure and is reclaimable", async () => {
    // A stranded claim: state 'R', started past the max-runtime horizon (the
    // instance that owned it is gone, so nothing will ever settle it).
    await sql`
      INSERT INTO receipt_sync_jobs (budget_id, state, phase, started_by_user_id, started_at)
      VALUES (${staleBudgetId}::uuid, 'R', 'model', ${userId}::uuid,
              NOW() - INTERVAL '11 minutes')
    `;
    const status = ReceiptSyncStatusSchema.parse(
      await getReceiptSyncStatus(userId, staleBudgetId),
    );
    expect(status.state).toBe('failed');
    expect(status.retryable).toBe(true);
    expect(status.error).toContain('Try again');
    const reaped = await sql<Array<{ state: string }>>`
      SELECT state FROM receipt_sync_jobs WHERE budget_id = ${staleBudgetId}::uuid
    `;
    expect(reaped[0].state).toBe('F');

    // The reaped slot is reclaimable: the retry starts a fresh job.
    const { started } = await triggerReceiptSync(userId, staleBudgetId, {});
    expect(started).toBe(true);
    const retried = await waitForSettled(userId, staleBudgetId);
    expect(retried.state).toBe('ready');
    expect(retried.proposal?.flows[0]?.amountCents).toBe(5100);
  });

  test('a FRESH running row is never reaped: status stays running with its phase', async () => {
    await sql`
      INSERT INTO receipt_sync_jobs (budget_id, state, phase, started_by_user_id)
      VALUES (${staleBudgetId}::uuid, 'R', 'finalize', ${userId}::uuid)
      ON CONFLICT (budget_id) DO UPDATE SET
        state = 'R', phase = 'finalize', started_at = now()
    `;
    const status = ReceiptSyncStatusSchema.parse(
      await getReceiptSyncStatus(userId, staleBudgetId),
    );
    expect(status.state).toBe('running');
    expect(status.phase).toBe('finalize');
    await sql`DELETE FROM receipt_sync_jobs WHERE budget_id = ${staleBudgetId}::uuid`;
  });
});

describe('RLS', () => {
  test('a stranger sees the empty-budget shape, never the cached build', async () => {
    const status = ReceiptSyncStatusSchema.parse(
      await getReceiptSyncStatus(strangerId, budgetId),
    );
    // Without budget_access nothing is visible: zero receipts, zero residue,
    // the caught-up empty proposal - indistinguishable from an empty budget.
    expect(status.state).toBe('ready');
    expect(status.evidence).toEqual({
      receipts: 0,
      residueMerchants: 0,
      residueProducts: 0,
    });
    expect(status.proposal?.flows).toEqual([]);
    expect(status.proposal?.model).toBeNull();
  });

  test('a stranger cannot claim a job and cannot read a job row', async () => {
    const jobRepo = createReceiptSyncJobRepository();
    // The claim's embedded 'edit'/'owner' check refuses: no token, no row.
    expect(await jobRepo.claim(strangerId, budgetId)).toBeNull();
    const rows = await sql<Array<{ budget_id: string }>>`
      SELECT budget_id FROM receipt_sync_jobs WHERE budget_id = ${budgetId}::uuid
    `;
    expect(rows).toHaveLength(0);

    // With a live row present, the read joins budget_access: member sees it,
    // stranger does not.
    await sql`
      INSERT INTO receipt_sync_jobs (budget_id, state, phase, started_by_user_id)
      VALUES (${budgetId}::uuid, 'R', 'model', ${userId}::uuid)
    `;
    try {
      expect(await jobRepo.getJob(strangerId, budgetId)).toBeNull();
      expect(await jobRepo.getJob(userId, budgetId)).toMatchObject({
        state: 'running',
        phase: 'model',
      });
    } finally {
      await sql`DELETE FROM receipt_sync_jobs WHERE budget_id = ${budgetId}::uuid`;
    }
  });
});
