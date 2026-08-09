/**
 * Receipt bulk-backfill batch integration tests (Plan 3, phases B-1/B-2).
 *
 * Exercises the excessive SSE tier and the batch repository surface against
 * a real database (migration 078 applied): batch-tagged rows emit ZERO
 * per-entity events (asserted on the publish queue), the layer-1 precheck
 * hash set, batch status counts, RLS scoping, and the coordinator's
 * throttled progress + exactly-once complete.
 *
 * SSE publishes are captured by spying on redisService.publish, exactly as
 * receipt-lifecycle.test.ts does; a captured event also proves it was
 * queued post-commit, not emitted mid-transaction.
 */

import { describe, test, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { redisService } from '../src/services/redis';
import {
  recordBatchProgress,
  emitBatchComplete,
  resetBatchCoordinatorState,
} from '../src/services/receipt-batch.coordinator';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

interface SeededBudget {
  userId: string;
  budgetId: string;
}

let publishSpy: ReturnType<typeof spyOn>;
let publishedEvents: Array<{
  eventType: string;
  operation?: string;
  data?: unknown;
}>;

function entityEvents() {
  return publishedEvents.filter(
    (e) => e.eventType === 'receipt' || e.eventType === 'receipt-bulk',
  );
}
function batchEvents() {
  return publishedEvents.filter((e) => e.eventType === 'receipt-batch');
}

async function seedBudget(suffix: string): Promise<SeededBudget> {
  const userId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${userId}, ${FIREBASE_UID(userId)}, ${`receipt-batch-${suffix}-${RUN_ID}@example.com`})
  `;
  const budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency)
    VALUES (${budgetId}, ${`Receipt Batch ${suffix}`}, 'USD')
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`receipt-batch-${suffix}-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
  return { userId, budgetId };
}

async function cleanupBudget(seed: SeededBudget) {
  await sql`DELETE FROM budgets WHERE id = ${seed.budgetId}`;
  await sql`DELETE FROM users WHERE id = ${seed.userId}`;
}

function repo(seed: SeededBudget) {
  return createReceiptRepository({ firebaseUid: FIREBASE_UID(seed.userId) });
}

/** A pending batch receipt with a given sha. */
async function seedBatchReceipt(
  seed: SeededBudget,
  batchId: string,
  overrides: {
    sha?: string;
    pst?: 'P' | 'C' | 'F' | 'H';
    dupeOf?: string;
  } = {},
) {
  const r = repo(seed);
  const pst = overrides.pst ?? 'P';
  // A 'C' row must satisfy receipts_parsed_fields_check (date+total+fp).
  const parsed =
    pst === 'C'
      ? {
          dt: '2026-06-08',
          tot: 1999,
          fp: 'fp-' + randomUUID().slice(0, 8),
          mer: 'Walmart',
          merN: 'WALMART',
        }
      : {};
  const receipt = await r.create(seed.userId, seed.budgetId, {
    pst,
    sha: overrides.sha,
    phash: overrides.sha ? overrides.sha.slice(0, 16) : undefined,
    createdBy: seed.userId,
    uploadBatchId: batchId,
    ...parsed,
    ...(overrides.dupeOf && { dupeOf: overrides.dupeOf }),
  });
  expect(receipt).not.toBeNull();
  return receipt!;
}

beforeEach(() => {
  resetBatchCoordinatorState();
  publishedEvents = [];
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    (_topic: string, event: unknown) => {
      publishedEvents.push(event as { eventType: string; operation?: string });
      return Promise.resolve() as Promise<never>;
    },
  );
});

afterEach(() => {
  publishSpy.mockRestore();
});

describe('excessive tier: batch rows suppress per-entity SSE', () => {
  test('create() with uploadBatchId emits NO per-entity event; plain create does', async () => {
    const seed = await seedBudget('suppress');
    try {
      const batchId = randomUUID();

      // 5 batch-tagged creates -> zero receipt / receipt-bulk events.
      for (let i = 0; i < 5; i++) {
        await seedBatchReceipt(seed, batchId, { sha: 'a'.repeat(63) + i });
      }
      expect(entityEvents()).toHaveLength(0);

      // Control: a non-batch create publishes a single receipt.created.
      await repo(seed).create(seed.userId, seed.budgetId, {
        pst: 'P',
        createdBy: seed.userId,
      });
      const created = publishedEvents.filter(
        (e) => e.eventType === 'receipt' && e.operation === 'created',
      );
      expect(created).toHaveLength(1);
    } finally {
      await cleanupBudget(seed);
    }
  });

  test('completeParse on a batch row publishes no receipt.updated', async () => {
    const seed = await seedBudget('settle');
    try {
      const batchId = randomUUID();
      const batched = await seedBatchReceipt(seed, batchId, {
        sha: 'b'.repeat(64),
      });
      publishedEvents = [];

      await repo(seed).completeParse(
        seed.userId,
        seed.budgetId,
        batched.id,
        {
          dt: '2026-06-08',
          tot: 1999,
          fp: 'fp-' + randomUUID().slice(0, 8),
          model: 'stub',
          conf: 0.95,
          review: false,
        },
        [{ line: 1, raw: 'Milk', tot: 1999 }],
      );
      expect(entityEvents()).toHaveLength(0);

      // Control: a non-batch receipt's completion DOES publish an update.
      const plain = await repo(seed).create(seed.userId, seed.budgetId, {
        pst: 'P',
        createdBy: seed.userId,
      });
      publishedEvents = [];
      await repo(seed).completeParse(
        seed.userId,
        seed.budgetId,
        plain!.id,
        {
          dt: '2026-06-08',
          tot: 500,
          fp: 'fp-' + randomUUID().slice(0, 8),
          model: 'stub',
          conf: 0.95,
          review: false,
        },
        [],
      );
      expect(
        entityEvents().filter((e) => e.operation === 'updated'),
      ).toHaveLength(1);
    } finally {
      await cleanupBudget(seed);
    }
  });
});

describe('layer-1 precheck (findKnownSha256s)', () => {
  test('returns only shas already in the budget; unknowns excluded', async () => {
    const seed = await seedBudget('precheck');
    try {
      const batchId = randomUUID();
      const known1 = 'c'.repeat(64);
      const known2 = 'd'.repeat(64);
      await seedBatchReceipt(seed, batchId, { sha: known1 });
      await seedBatchReceipt(seed, batchId, { sha: known2 });

      const unknown = 'e'.repeat(64);
      const result = await repo(seed).findKnownSha256s(
        seed.userId,
        seed.budgetId,
        [known1, unknown, known2],
      );
      expect(result.sort()).toEqual([known1, known2].sort());
      expect(result).not.toContain(unknown);
    } finally {
      await cleanupBudget(seed);
    }
  });

  test('empty input short-circuits to []', async () => {
    const seed = await seedBudget('precheck-empty');
    try {
      expect(
        await repo(seed).findKnownSha256s(seed.userId, seed.budgetId, []),
      ).toEqual([]);
    } finally {
      await cleanupBudget(seed);
    }
  });

  test('RLS: a non-member sees none of the budget’s shas', async () => {
    const owner = await seedBudget('precheck-owner');
    const outsider = await seedBudget('precheck-outsider');
    try {
      const sha = 'f'.repeat(64);
      await seedBatchReceipt(owner, randomUUID(), { sha });
      // Outsider queries the owner's budget for the same sha.
      const result = await repo(outsider).findKnownSha256s(
        outsider.userId,
        owner.budgetId,
        [sha],
      );
      expect(result).toEqual([]);
    } finally {
      await cleanupBudget(owner);
      await cleanupBudget(outsider);
    }
  });
});

describe('countBatchStatuses + listBatchReceipts', () => {
  test('groups by parse_status and duplicate flag', async () => {
    const seed = await seedBudget('counts');
    try {
      const batchId = randomUUID();
      const original = await seedBatchReceipt(seed, batchId, {
        sha: 'g'.repeat(64),
        pst: 'P',
      });
      // parsed, failed, held(+dupe), pending(+dupe via fingerprint)
      await seedBatchReceipt(seed, batchId, { sha: '1'.repeat(64), pst: 'C' });
      await seedBatchReceipt(seed, batchId, { sha: '2'.repeat(64), pst: 'F' });
      await seedBatchReceipt(seed, batchId, {
        sha: '3'.repeat(64),
        pst: 'H',
        dupeOf: original.id,
      });

      const counts = await repo(seed).countBatchStatuses(
        seed.userId,
        seed.budgetId,
        batchId,
      );
      expect(counts.total).toBe(4);
      expect(counts.parsed).toBe(1);
      expect(counts.failed).toBe(1);
      expect(counts.held).toBe(1);
      expect(counts.pending).toBe(1);
      expect(counts.duplicates).toBe(1); // only the held row points at an original

      const list = await repo(seed).listBatchReceipts(
        seed.userId,
        seed.budgetId,
        batchId,
      );
      expect(list).toHaveLength(4);
      const held = list.find((r) => r.pst === 'H');
      expect(held?.dupeOf).toBe(original.id);
      expect(held?.batch).toBe(batchId);
    } finally {
      await cleanupBudget(seed);
    }
  });

  test('a different budget’s batch is not counted (RLS + budget scope)', async () => {
    const a = await seedBudget('counts-a');
    const b = await seedBudget('counts-b');
    try {
      const sharedBatchId = randomUUID();
      await seedBatchReceipt(a, sharedBatchId, { sha: 'h'.repeat(64) });
      // b asks for the same batchId in b's own budget -> sees nothing.
      const counts = await repo(b).countBatchStatuses(
        b.userId,
        b.budgetId,
        sharedBatchId,
      );
      expect(counts.total).toBe(0);
    } finally {
      await cleanupBudget(a);
      await cleanupBudget(b);
    }
  });
});

describe('batch coordinator over the real repository', () => {
  test('progress emits a receipt-batch progress with live counts', async () => {
    const seed = await seedBudget('coord-progress');
    try {
      const batchId = randomUUID();
      await seedBatchReceipt(seed, batchId, { sha: 'i'.repeat(64), pst: 'C' });
      await seedBatchReceipt(seed, batchId, { sha: 'j'.repeat(64), pst: 'P' });
      publishedEvents = [];

      const emitted = await recordBatchProgress(
        repo(seed),
        seed.userId,
        seed.budgetId,
        batchId,
      );
      expect(emitted).toBe(true);
      const progress = batchEvents();
      expect(progress).toHaveLength(1);
      expect(progress[0].operation).toBe('progress');
      expect(
        (progress[0].data as { counts: { total: number } }).counts.total,
      ).toBe(2);
      // The excessive tier never fans out per-entity events alongside.
      expect(entityEvents()).toHaveLength(0);
    } finally {
      await cleanupBudget(seed);
    }
  });

  test('complete fires exactly once and triggers a refetch signal', async () => {
    const seed = await seedBudget('coord-complete');
    try {
      const batchId = randomUUID();
      await seedBatchReceipt(seed, batchId, { sha: 'k'.repeat(64), pst: 'C' });
      publishedEvents = [];

      const first = await emitBatchComplete(
        repo(seed),
        seed.userId,
        seed.budgetId,
        batchId,
      );
      const second = await emitBatchComplete(
        repo(seed),
        seed.userId,
        seed.budgetId,
        batchId,
      );
      expect(first.emitted).toBe(true);
      expect(second.emitted).toBe(false);
      const completes = batchEvents().filter((e) => e.operation === 'complete');
      expect(completes).toHaveLength(1);
    } finally {
      await cleanupBudget(seed);
    }
  });
});

describe('B-2 dedup layers + triage bulk actions', () => {
  test('a held row (layer 2) consumes no quota until kept', async () => {
    const seed = await seedBudget('held-quota');
    try {
      const r = repo(seed);
      const batchId = randomUUID();
      const original = await seedBatchReceipt(seed, batchId, {
        sha: 'q'.repeat(64),
        pst: 'C',
      });
      // The 'C' original is the only quota-consuming row so far.
      expect(await r.countQuotaUsage(seed.userId, null)).toBe(1);

      // Held near-duplicate: created with NO quota guard, pst 'H'.
      const held = await r.create(seed.userId, seed.budgetId, {
        pst: 'H',
        sha: 'r'.repeat(64),
        createdBy: seed.userId,
        uploadBatchId: batchId,
        dupeOf: original.id,
      });
      expect(held!.pst).toBe('H');
      expect(held!.dupeOf).toBe(original.id);
      // Held consumes nothing (ledger row is 'H', not counted).
      expect(await r.countQuotaUsage(seed.userId, null)).toBe(1);

      // Keep: H -> P clears the flag and the ledger flips to 'P' (counts).
      const kept = await r.keepHeldReceipt(
        seed.userId,
        seed.budgetId,
        held!.id,
      );
      expect(kept!.pst).toBe('P');
      expect(kept!.dupeOf).toBeUndefined();
      expect(await r.countQuotaUsage(seed.userId, null)).toBe(2);
    } finally {
      await cleanupBudget(seed);
    }
  });

  test('keepHeldReceipt only acts on a held row', async () => {
    const seed = await seedBudget('keep-guard');
    try {
      const r = repo(seed);
      const parsed = await seedBatchReceipt(seed, randomUUID(), {
        sha: 's'.repeat(64),
        pst: 'C',
      });
      // A 'C' row is not held -> keep is a no-op (null).
      expect(
        await r.keepHeldReceipt(seed.userId, seed.budgetId, parsed.id),
      ).toBeNull();
    } finally {
      await cleanupBudget(seed);
    }
  });

  test('deleteBatchDuplicates removes only flagged rows + returns image paths', async () => {
    const seed = await seedBudget('discard');
    try {
      const r = repo(seed);
      const batchId = randomUUID();
      const original = await seedBatchReceipt(seed, batchId, {
        sha: '1'.repeat(64),
        pst: 'C',
      });
      const keeper = await seedBatchReceipt(seed, batchId, {
        sha: '2'.repeat(64),
        pst: 'C',
      });
      const held = await r.create(seed.userId, seed.budgetId, {
        pst: 'H',
        sha: '3'.repeat(64),
        createdBy: seed.userId,
        uploadBatchId: batchId,
        dupeOf: original.id,
        img: `receipts/${seed.budgetId}/held.jpg`,
        thumb: `receipts/${seed.budgetId}/held_thumb.jpg`,
      });

      const { deletedCount, imagePaths } = await r.deleteBatchDuplicates(
        seed.userId,
        seed.budgetId,
        batchId,
      );
      expect(deletedCount).toBe(1);
      // Paths derive from the row's own (budget, id), not the stored image_path
      // (Fix D).
      expect(imagePaths).toContain(`receipts/${seed.budgetId}/${held!.id}.jpg`);
      expect(imagePaths).toContain(
        `receipts/${seed.budgetId}/${held!.id}_thumb.jpg`,
      );

      // The original and the distinct keeper survive; only the dupe is gone.
      const remaining = await r.listBatchReceipts(
        seed.userId,
        seed.budgetId,
        batchId,
      );
      expect(remaining.map((x) => x.id).sort()).toEqual(
        [original.id, keeper.id].sort(),
      );
      expect(remaining.some((x) => x.id === held!.id)).toBe(false);
    } finally {
      await cleanupBudget(seed);
    }
  });

  test('resetBatchFailedForRetry flips only failed rows to pending', async () => {
    const seed = await seedBudget('retry-failed');
    try {
      const r = repo(seed);
      const batchId = randomUUID();
      const failed = await seedBatchReceipt(seed, batchId, {
        sha: '4'.repeat(64),
        pst: 'F',
      });
      await seedBatchReceipt(seed, batchId, { sha: '5'.repeat(64), pst: 'C' });

      const reset = await r.resetBatchFailedForRetry(
        seed.userId,
        seed.budgetId,
        batchId,
      );
      expect(reset).toHaveLength(1);
      expect(reset[0].id).toBe(failed.id);
      expect(reset[0].pst).toBe('P');
    } finally {
      await cleanupBudget(seed);
    }
  });

  test('guarded keep (H->P) refuses at the scan cap: a held stockpile cannot bypass the lifetime grant', async () => {
    const seed = await seedBudget('keep-cap');
    try {
      const r = repo(seed);
      const batchId = randomUUID();
      // The one completed scan fills a scanLimit-1 allowance.
      const original = await seedBatchReceipt(seed, batchId, {
        sha: 'v'.repeat(64),
        pst: 'C',
      });
      const held = await r.create(seed.userId, seed.budgetId, {
        pst: 'H',
        sha: 'w'.repeat(64),
        createdBy: seed.userId,
        uploadBatchId: batchId,
        dupeOf: original.id,
      });
      expect(await r.countQuotaUsage(seed.userId, null)).toBe(1);

      // At the scan cap the guarded keep refuses atomically; the row STAYS
      // held and the ledger stays uncharged.
      const atCap = {
        scanLimit: 1,
        attemptLimit: 10,
        grantAt: null,
        scannerPgUserId: seed.userId,
      };
      expect(
        await r.keepHeldReceipt(seed.userId, seed.budgetId, held!.id, atCap),
      ).toBeNull();
      const stillHeld = await r.findById(seed.userId, seed.budgetId, held!.id);
      expect(stillHeld!.pst).toBe('H');
      expect(await r.countQuotaUsage(seed.userId, null)).toBe(1);

      // With headroom the same guarded keep passes and consumes the slot.
      const withRoom = { ...atCap, scanLimit: 2 };
      const kept = await r.keepHeldReceipt(
        seed.userId,
        seed.budgetId,
        held!.id,
        withRoom,
      );
      expect(kept!.pst).toBe('P');
      expect(await r.countQuotaUsage(seed.userId, null)).toBe(2);
    } finally {
      await cleanupBudget(seed);
    }
  });

  test('guarded batch retry admits only as many rows as the scan cap leaves (incremental, no overshoot)', async () => {
    const seed = await seedBudget('retry-cap');
    try {
      const r = repo(seed);
      const batchId = randomUUID();
      // Three failed rows: 0 scans held, 3 attempts burned.
      for (const sha of ['x', 'y', 'z']) {
        await seedBatchReceipt(seed, batchId, {
          sha: sha.repeat(64),
          pst: 'F',
        });
      }
      expect(await r.countQuotaUsage(seed.userId, null)).toBe(0);

      // Two scan slots remain -> exactly two rows may re-enter parsing. A
      // single multi-row UPDATE would flip all three through the remaining
      // headroom (its AFTER triggers all fire at statement end); the per-row
      // guarded flips must stop at the boundary instead.
      const guard = { scanLimit: 2, attemptLimit: 10, grantAt: null };
      const reset = await r.resetBatchFailedForRetry(
        seed.userId,
        seed.budgetId,
        batchId,
        [{ scannerPgUserId: seed.userId, quota: guard }],
      );
      expect(reset).toHaveLength(2);
      expect(await r.countQuotaUsage(seed.userId, null)).toBe(2);

      // The third row stays failed for a later retry (or the paywall 429).
      const counts = await r.countBatchStatuses(
        seed.userId,
        seed.budgetId,
        batchId,
      );
      expect(counts.failed).toBe(1);

      // At the cap a follow-up retry-all flips nothing.
      const again = await r.resetBatchFailedForRetry(
        seed.userId,
        seed.budgetId,
        batchId,
        [{ scannerPgUserId: seed.userId, quota: guard }],
      );
      expect(again).toHaveLength(0);
    } finally {
      await cleanupBudget(seed);
    }
  });

  test('guarded batch retry with a premium scanner (quota null) flips every failed row', async () => {
    const seed = await seedBudget('retry-premium');
    try {
      const r = repo(seed);
      const batchId = randomUUID();
      for (const sha of ['7', '8']) {
        await seedBatchReceipt(seed, batchId, {
          sha: sha.repeat(64),
          pst: 'F',
        });
      }
      const reset = await r.resetBatchFailedForRetry(
        seed.userId,
        seed.budgetId,
        batchId,
        [{ scannerPgUserId: seed.userId, quota: null }],
      );
      expect(reset).toHaveLength(2);
      expect(reset.every((x) => x.pst === 'P')).toBe(true);
    } finally {
      await cleanupBudget(seed);
    }
  });

  test('completeParse persists a layer-3 fingerprint pairing', async () => {
    const seed = await seedBudget('layer3');
    try {
      const r = repo(seed);
      const original = await seedBatchReceipt(seed, randomUUID(), {
        sha: '6'.repeat(64),
        pst: 'C',
      });
      const pending = await r.create(seed.userId, seed.budgetId, {
        pst: 'P',
        createdBy: seed.userId,
      });
      const done = await r.completeParse(
        seed.userId,
        seed.budgetId,
        pending!.id,
        {
          dt: '2026-06-08',
          tot: 1999,
          fp: 'fp-' + randomUUID().slice(0, 8),
          model: 'stub',
          conf: 0.9,
          review: true,
          dupeOf: original.id,
        },
        [],
      );
      expect(done!.dupeOf).toBe(original.id);
    } finally {
      await cleanupBudget(seed);
    }
  });
});
