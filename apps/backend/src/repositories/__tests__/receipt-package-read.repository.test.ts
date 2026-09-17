/**
 * Unit coverage for the held-read repository (photo-first product capture,
 * slice A.1; requirements P1 and P3, decisions D5 and D12).
 *
 * What a stub CAN prove is which statements the repository issues, in what
 * order, with what bound - and for this table that is most of what could go
 * wrong silently: the purge before the insert, the `budget_access` edit check
 * inside the insert and the lock, the photo hash and the usable window in the
 * lock's predicate, the caller's id on the consume, and the refusal to lock or
 * consume outside a transaction. Removing any one of those from the source
 * turns a test below red.
 *
 * What a stub CANNOT prove is anything Postgres decides: whether the EXISTS
 * check admits an editor and refuses a viewer, whether a backdated row is
 * refused, whether `FOR UPDATE` serialises two writes, whether the cascade
 * fires. Those are asserted against a real database in
 * `integration-tests/receipt-package-read.test.ts`, and nothing here claims
 * them.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import {
  createReceiptPackageReadRepository,
  PACKAGE_READ_KEPT_FOR,
  PACKAGE_READ_USABLE_FOR,
  type NewPackageRead,
} from '../receipt-package-read.repository';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const READ_ID = '33333333-3333-4333-8333-333333333333';
/** 64 lowercase hex characters, the shape the server computes. */
const SHA = 'a'.repeat(64);
const CREATED = new Date('2026-08-16T12:00:00Z');
const EXPIRES = new Date('2026-08-16T13:00:00Z');

interface Captured {
  text: string;
  values: unknown[];
}

interface StubConfig {
  /** What the INSERT's RETURNING hands back (none = the access check refused). */
  insert?: Array<Record<string, unknown>>;
  /** What the lock's SELECT ... FOR UPDATE finds. */
  lock?: Array<Record<string, unknown>>;
  /** What the consume's DELETE ... RETURNING hands back. */
  consume?: Array<Record<string, unknown>>;
}

/** A row as every statement selects or returns it. */
function readRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: READ_ID,
    photo_sha256: SHA,
    name: 'Coca-Cola Classic',
    // `numeric` arrives as a string, and becomes a number exactly once.
    size_quantity: '12.0000',
    size_unit: 'floz',
    pack_count: 12,
    model: 'gemini-3.8-flash',
    created_at: CREATED,
    expires_at: EXPIRES,
    ...over,
  };
}

function stubbedRepo(cfg: StubConfig = {}) {
  const statements: Captured[] = [];
  const collapse = (q: string) => q.replace(/\s+/g, ' ').trim();
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = collapse(strings.join(' '));
    statements.push({ text, values });
    if (/^INSERT INTO receipt_package_reads/.test(text)) {
      return Promise.resolve(cfg.insert ?? [readRow()]);
    }
    if (/^SELECT r\.id/.test(text)) {
      return Promise.resolve(cfg.lock ?? []);
    }
    if (/^DELETE FROM receipt_package_reads r/.test(text)) {
      return Promise.resolve(cfg.consume ?? []);
    }
    if (/^DELETE FROM receipt_package_reads WHERE user_id/.test(text)) {
      return Promise.resolve([]);
    }
    throw new Error(`unexpected statement: ${text}`);
  };
  return {
    statements,
    of: (pattern: RegExp) => statements.filter((s) => pattern.test(s.text)),
    repo: createReceiptPackageReadRepository({
      transactionClient: fn as unknown as postgres.TransactionSql,
      firebaseUid: 'fb-uid',
      eventQueue: [],
    }),
  };
}

const COKE_READ: NewPackageRead = {
  photoSha256: SHA,
  facts: {
    nm: 'Coca-Cola Classic',
    sizeQuantity: 12,
    sizeUnit: 'floz',
    packCount: 12,
  },
  model: 'gemini-3.8-flash',
};

/** What every method hands back for the stub's default row. */
const HELD = {
  id: READ_ID,
  photoSha256: SHA,
  facts: {
    nm: 'Coca-Cola Classic',
    sizeQuantity: 12,
    sizeUnit: 'floz',
    packCount: 12,
  },
  model: 'gemini-3.8-flash',
  createdAt: CREATED,
  expiresAt: EXPIRES,
};

describe('holding a read (P1, D5)', () => {
  it("purges the caller's stale rows, then inserts under the access check", async () => {
    const { repo, statements } = stubbedRepo();

    const held = await repo.create(PG_USER, BUDGET, COKE_READ);

    expect(statements.map((s) => s.text.split(' ')[0])).toEqual([
      'DELETE',
      'INSERT',
    ]);
    // The purge is the caller's own rows, older than the kept window, and
    // nothing else: no budget term, no other user's rows.
    const [purge, insert] = statements;
    expect(purge!.text).toBe(
      'DELETE FROM receipt_package_reads WHERE user_id = ::uuid AND created_at < now() - ::interval',
    );
    expect(purge!.values).toEqual([PG_USER, PACKAGE_READ_KEPT_FOR]);
    // The insert embeds the edit check in the statement that writes.
    expect(insert!.text).toContain('EXISTS ( SELECT 1 FROM budget_access ba');
    expect(insert!.text).toContain("ba.permission IN ('edit', 'owner')");
    expect(insert!.text).toContain('ba.accepted_at IS NOT NULL');
    expect(insert!.text).toContain('RETURNING');
    expect(insert!.values).toEqual([
      PG_USER,
      BUDGET,
      SHA,
      'Coca-Cola Classic',
      12,
      'floz',
      12,
      'gemini-3.8-flash',
      // The access check's own two ids, then the usable window that
      // `expires_at` is computed from.
      BUDGET,
      PG_USER,
      PACKAGE_READ_USABLE_FOR,
    ]);
    expect(held).toEqual(HELD);
  });

  it('holds a read that found nothing, as nulls, not as an absent row', async () => {
    // A read that saw no name is still a read: it is what lets the write tell
    // "the person typed a name the model did not see" (typed) from "the
    // person kept what the model read" (camera_read).
    const { repo, of } = stubbedRepo({
      insert: [
        readRow({
          name: null,
          size_quantity: null,
          size_unit: null,
          pack_count: null,
          model: 'stub',
        }),
      ],
    });

    const held = await repo.create(PG_USER, BUDGET, {
      photoSha256: SHA,
      facts: { nm: null, sizeQuantity: null, sizeUnit: null, packCount: null },
      model: 'stub',
    });

    const [insert] = of(/^INSERT/);
    expect(insert!.values.slice(3, 8)).toEqual([
      null,
      null,
      null,
      null,
      'stub',
    ]);
    expect(held?.facts).toEqual({
      nm: null,
      sizeQuantity: null,
      sizeUnit: null,
      packCount: null,
    });
    expect(held?.model).toBe('stub');
  });

  it('returns null, and throws nothing, when the access check refused the row', async () => {
    const { repo } = stubbedRepo({ insert: [] });

    expect(await repo.create(PG_USER, BUDGET, COKE_READ)).toBeNull();
  });
});

describe('locking the read a write may consume (P3, D5)', () => {
  it('asks every usability condition in the one statement that locks', async () => {
    const { repo, statements } = stubbedRepo({ lock: [readRow()] });

    const held = await repo.lockUsable(PG_USER, BUDGET, READ_ID, SHA);

    expect(statements).toHaveLength(1);
    const [lock] = statements;
    // The caller's own row, in this budget, still an editor of it, the same
    // photograph, under an hour old - and the read row alone is locked.
    expect(lock!.text).toContain('INNER JOIN budget_access ba');
    expect(lock!.text).toContain("ba.permission IN ('edit', 'owner')");
    expect(lock!.text).toContain('ba.accepted_at IS NOT NULL');
    expect(lock!.text).toContain('r.user_id = ::uuid');
    expect(lock!.text).toContain('r.budget_id = ::uuid');
    expect(lock!.text).toContain('r.photo_sha256 =');
    expect(lock!.text).toContain('r.created_at > now() - ::interval');
    expect(lock!.text).toMatch(/FOR UPDATE OF r$/);
    expect(lock!.values).toEqual([
      PACKAGE_READ_USABLE_FOR,
      READ_ID,
      PG_USER,
      BUDGET,
      SHA,
      PACKAGE_READ_USABLE_FOR,
      PG_USER,
    ]);
    expect(held).toEqual(HELD);
  });

  it('answers null when nothing usable matched, without saying why', async () => {
    const { repo } = stubbedRepo({ lock: [] });

    expect(await repo.lockUsable(PG_USER, BUDGET, READ_ID, SHA)).toBeNull();
  });

  it('refuses to lock outside a transaction, before issuing anything', async () => {
    // A FOR UPDATE outside a transaction releases when its statement ends,
    // which would make the read reusable by a racing write. No stub client
    // here: the repository must throw before it reaches one.
    const repo = createReceiptPackageReadRepository({ firebaseUid: 'fb-uid' });

    await expect(
      repo.lockUsable(PG_USER, BUDGET, READ_ID, SHA),
    ).rejects.toThrow(/lockUsable must run inside the write's transaction/);
  });
});

describe('consuming the read (P3, D5)', () => {
  it("deletes the caller's row and hands back what it held", async () => {
    const { repo, statements } = stubbedRepo({ consume: [readRow()] });

    const held = await repo.consume(PG_USER, READ_ID);

    expect(statements).toHaveLength(1);
    const [consume] = statements;
    expect(consume!.text).toMatch(
      /^DELETE FROM receipt_package_reads r WHERE r\.id = ::uuid AND r\.user_id = ::uuid RETURNING /,
    );
    expect(consume!.values).toEqual([
      READ_ID,
      PG_USER,
      PACKAGE_READ_USABLE_FOR,
    ]);
    expect(held).toEqual(HELD);
  });

  it('answers null when there was nothing to consume', async () => {
    const { repo } = stubbedRepo({ consume: [] });

    expect(await repo.consume(PG_USER, READ_ID)).toBeNull();
  });

  it('refuses to consume outside a transaction', async () => {
    const repo = createReceiptPackageReadRepository({ firebaseUid: 'fb-uid' });

    await expect(repo.consume(PG_USER, READ_ID)).rejects.toThrow(
      /consume must run inside the write's transaction/,
    );
  });
});
