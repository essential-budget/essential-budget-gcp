/**
 * Behavior coverage for ReceiptSyncJobRepository (migration 128, S7 review
 * fix): the durable, instance-independent sync job state. Pins the
 * load-bearing SQL shapes - the claim's atomic INSERT .. ON CONFLICT with
 * the embedded 'edit'/'owner' RLS and the "not currently running OR past
 * the stale horizon" guard, the read's budget_access join, the reaper's
 * aged-rows-only WHERE, and the job writes' token scoping - plus the
 * row -> state mapping. Same harness as the other repository behavior
 * tests: the real methods run over a dispatching `sql` stub bound through
 * `transactionClient`. Full SQL semantics against a real database
 * (concurrent claim contention, actual reap, RLS refusals) are in
 * integration-tests/receipt-sync-job.test.ts.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';

// Static imports are hoisted, so the db-config env defaults must be set before
// the repository module loads -> dynamic import (route-test pattern).
process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

const { createReceiptSyncJobRepository, RECEIPT_SYNC_JOB_STALE_MINUTES } =
  await import('../receipt-sync-job.repository');

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const JOB = '33333333-3333-4333-8333-333333333333';

interface Captured {
  query: string;
  values: unknown[];
}

interface StubConfig {
  claimRows?: Array<Record<string, unknown>>;
  jobRows?: Array<Record<string, unknown>>;
  reapedRows?: Array<Record<string, unknown>>;
}

function stubSql(captured: Captured[], cfg: StubConfig = {}) {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
    captured.push({ query: q, values });
    if (/INSERT INTO receipt_sync_jobs/.test(q))
      return Promise.resolve(cfg.claimRows ?? [{ job_id: JOB }]);
    if (/SELECT j\.job_id, j\.state/.test(q))
      return Promise.resolve(cfg.jobRows ?? []);
    if (/SET state = 'F', error = .*blocked = NULL/.test(q.replace(/\n/g, ' ')))
      return Promise.resolve(cfg.reapedRows ?? []);
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function makeRepo(captured: Captured[], cfg?: StubConfig) {
  return createReceiptSyncJobRepository({
    transactionClient: stubSql(captured, cfg),
    correlationId: 'cid-sync-job',
  });
}

describe('claim (the cross-instance single-flight gate)', () => {
  it('one atomic statement: RLS embedded, liveness + stale horizon guard the reclaim', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured);

    expect(await repo.claim(PG_USER, BUDGET)).toBe(JOB);

    expect(captured).toHaveLength(1);
    const q = captured[0].query;
    // The INSERT is guarded by the atomic edit/owner budget_access check.
    expect(q).toContain('INSERT INTO receipt_sync_jobs');
    expect(q).toContain("ba.permission IN ('edit', 'owner')");
    expect(q).toContain('ba.accepted_at IS NOT NULL');
    // The conflict path claims ONLY when no live running row exists: not
    // running, or running but started before the stale horizon.
    expect(q).toContain('ON CONFLICT (budget_id) DO UPDATE');
    expect(q.replace(/\s+/g, ' ')).toContain("receipt_sync_jobs.state <> 'R'");
    expect(q).toContain('make_interval');
    expect(captured[0].values).toContain(RECEIPT_SYNC_JOB_STALE_MINUTES);
    // A reclaim mints a fresh ownership token and resets the failure fields.
    expect(q).toContain('job_id = gen_random_uuid()');
    expect(q.replace(/\s+/g, ' ')).toContain('error = NULL');
  });

  it('returns null when no row comes back (a live job holds the slot)', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, { claimRows: [] });
    expect(await repo.claim(PG_USER, BUDGET)).toBeNull();
  });
});

describe('getJob (instance-independent status read)', () => {
  it('joins accepted budget_access and maps a running row', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, {
      jobRows: [
        { job_id: JOB, state: 'R', phase: 'model', error: null, blocked: null },
      ],
    });

    expect(await repo.getJob(PG_USER, BUDGET)).toEqual({
      state: 'running',
      phase: 'model',
      error: null,
      blocked: null,
    });
    const q = captured[0].query;
    expect(q).toContain('INNER JOIN budget_access ba');
    expect(q).toContain('ba.accepted_at IS NOT NULL');
  });

  it('maps a failed row with its error and blocked marker', async () => {
    const repo = makeRepo([], {
      jobRows: [
        {
          job_id: JOB,
          state: 'F',
          phase: 'model',
          error: 'Out of AI credits.',
          blocked: 'credits',
        },
      ],
    });
    expect(await repo.getJob(PG_USER, BUDGET)).toEqual({
      state: 'failed',
      phase: 'model',
      error: 'Out of AI credits.',
      blocked: 'credits',
    });
  });

  it('returns null when there is no visible row', async () => {
    const repo = makeRepo([], { jobRows: [] });
    expect(await repo.getJob(PG_USER, BUDGET)).toBeNull();
  });
});

describe('reapStale (the failStaleParses pattern)', () => {
  it('flips ONLY aged running rows to a retryable failure and reports the count', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, { reapedRows: [{ budget_id: BUDGET }] });

    expect(await repo.reapStale(BUDGET, 'Try again.')).toBe(1);

    const q = captured[0].query.replace(/\s+/g, ' ');
    expect(q).toContain("j.state = 'R'");
    expect(q).toContain('make_interval');
    expect(q).toContain("SET state = 'F'");
    expect(captured[0].values).toContain('Try again.');
    expect(captured[0].values).toContain(RECEIPT_SYNC_JOB_STALE_MINUTES);
  });

  it('reports 0 when nothing is stale', async () => {
    const repo = makeRepo([], { reapedRows: [] });
    expect(await repo.reapStale(BUDGET, 'Try again.')).toBe(0);
  });
});

describe('token-scoped job writes (a zombie job cannot stomp a reclaimed row)', () => {
  it('setPhase updates only the claim token holder while still running', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured);
    await repo.setPhase(JOB, 'finalize');
    const q = captured[0].query.replace(/\s+/g, ' ');
    expect(q).toContain('UPDATE receipt_sync_jobs');
    expect(q).toContain("AND state = 'R'");
    expect(captured[0].values).toContain(JOB);
    expect(captured[0].values).toContain('finalize');
  });

  it('completeJob deletes the claim row by token in ANY state', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured);
    await repo.completeJob(JOB);
    const q = captured[0].query.replace(/\s+/g, ' ');
    expect(q).toContain('DELETE FROM receipt_sync_jobs WHERE job_id =');
    expect(q).not.toContain("state = 'R'"); // a reaped-then-finished job clears too
    expect(captured[0].values).toContain(JOB);
  });

  it('failJob records the durable retryable failure by token', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured);
    await repo.failJob(JOB, 'Out of AI credits.', 'credits');
    const q = captured[0].query.replace(/\s+/g, ' ');
    expect(q).toContain("SET state = 'F'");
    expect(q).toContain('WHERE job_id =');
    expect(captured[0].values).toEqual(
      expect.arrayContaining([JOB, 'Out of AI credits.', 'credits']),
    );
  });
});
