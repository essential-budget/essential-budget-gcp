/**
 * The community price contribution drain (`receipt-price-contribution`).
 *
 * This is the job that moves a user's receipt lines into the shared price
 * pool, and the one that takes them back out again when a receipt is deleted.
 * Both directions are consent-critical:
 *
 *  - a receipt that should not contribute (unreviewed, corrected, duplicate,
 *    exempt, or belonging to a user who is not sharing) must never produce a
 *    fact;
 *  - a 'D' that removes the queue row without removing the facts leaves the
 *    user's data in the pool after they deleted the receipt, and nothing will
 *    ever look at it again.
 *
 * The per-line pricing maths lives in `priceReceiptLine` (shared package) and
 * the rollup statistics elsewhere. What is pinned here is the drain: what is
 * read, what runs atomically, and what happens when one receipt fails. Until
 * now this had only integration coverage, which the core gate skips.
 *
 * Collaborators are injected, never `mock.module` (process-global in Bun).
 */

import { describe, expect, it } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

import type { Sql } from 'postgres';

const {
  runReceiptContributionJob,
  normalizeCityForPool,
  CONTRIBUTABLE_SIZE_PROVENANCES,
} = await import('../receipt-contribution.job');

const SECRET = 'contribution-test-secret';
const NOW = new Date(2026, 7, 1, 4, 0, 0);

interface QueueRow {
  receipt_id: string;
  op: string;
}

interface ContributionSql {
  sql: Sql;
  /** Every statement, in execution order, across the outer client and every tx. */
  statements: Array<{
    text: string;
    values: unknown[];
    inTransaction: boolean;
  }>;
  /** Skip arrays bound into each queue read. */
  skipsSeen: unknown[];
  /** Number of transactions opened. */
  transactions: number;
}

/**
 * The job runs each receipt inside `sql.begin`, so the fake has to provide a
 * transaction client as well as the tagged template and the bulk-insert helper
 * used for the fact rows.
 */
function createContributionSql(options: {
  batches?: QueueRow[][];
  factsForReceipt?: Record<string, number>;
  existingFacts?: number;
  failOn?: string;
}): ContributionSql {
  const statements: ContributionSql['statements'] = [];
  const skipsSeen: unknown[] = [];
  let batchIndex = 0;
  let transactions = 0;
  let currentReceipt: string | null = null;

  const makeClient = (inTransaction: boolean) => {
    const client = (first: unknown, ...values: unknown[]) => {
      if (!(first as TemplateStringsArray)?.raw) {
        // Bulk-insert helper for the fact rows.
        return { __helper: true };
      }
      const strings = first as TemplateStringsArray;
      const text = strings.join('?').replace(/\s+/g, ' ').trim();
      statements.push({ text, values, inTransaction });

      // Must not also match the queue DELETE, which names the same table.
      if (text.startsWith('SELECT receipt_id, op')) {
        // Copied: the job mutates its skip array in place, so holding the
        // reference would make every recorded read look like the last one.
        skipsSeen.push([...((values[0] as string[]) ?? [])]);
        const batch = options.batches?.[batchIndex] ?? [];
        batchIndex += 1;
        return Promise.resolve(batch);
      }
      if (text.includes('FROM receipts r')) {
        currentReceipt = values[0] as string;
        if (options.failOn && currentReceipt === options.failOn) {
          return Promise.reject(new Error('receipt read failed'));
        }
        return Promise.resolve([
          {
            created_by_user_id: `user-of-${currentReceipt}`,
            currency: 'USD',
            week: '2026-07-27',
            country: 'US',
            state: 'CA',
            city: 'SACRAMENTO',
            postal: '95814',
          },
        ]);
      }
      if (text.startsWith('DELETE FROM shared_price_facts')) {
        return Promise.resolve(
          Array.from({ length: options.existingFacts ?? 0 }, (_, i) => ({
            id: `old-${i}`,
          })),
        );
      }
      if (text.includes('FROM receipt_line_items')) {
        currentReceipt = values[0] as string;
        const n = options.factsForReceipt?.[currentReceipt ?? ''] ?? 0;
        return Promise.resolve(
          Array.from({ length: n }, (_, i) => ({
            product_canonical: `p${i}`,
            taxonomy_version: 1,
            quantity: '2',
            unit: 'lb',
            unit_price: '250',
            total_price: '500',
          })),
        );
      }
      if (text.startsWith('INSERT INTO shared_price_facts')) {
        const n = options.factsForReceipt?.[currentReceipt ?? ''] ?? 0;
        return Promise.resolve(
          Array.from({ length: n }, (_, i) => ({ id: `new-${i}` })),
        );
      }
      return Promise.resolve([]);
    };
    return client;
  };

  const outer = makeClient(false);
  (outer as unknown as { begin: unknown }).begin = async (
    fn: (t: unknown) => Promise<unknown>,
  ) => {
    transactions += 1;
    return fn(makeClient(true));
  };

  return {
    sql: outer as unknown as Sql,
    statements,
    skipsSeen,
    get transactions() {
      return transactions;
    },
  };
}

const runWith = createContributionSql;

describe('normalizeCityForPool', () => {
  // The read side resolves city against `us_zip_codes` preferred casing, so a
  // parser-cased city that is not normalized never matches and the fact lands
  // in a city bucket nobody queries.
  it.each([
    ['SACRAMENTO', 'Sacramento'],
    ['elk grove', 'Elk Grove'],
    ['  san jose  ', 'San Jose'],
    ["o'fallon", "O'Fallon"],
    ['winston-salem', 'Winston-Salem'],
  ])('titlecases %s to %s', (input, expected) => {
    expect(normalizeCityForPool(input)).toBe(expected);
  });

  it.each([[null], [''], ['   ']])('maps %p to null', (input) => {
    expect(normalizeCityForPool(input as string | null)).toBeNull();
  });
});

describe('draining the queue', () => {
  it('does nothing on an empty queue', async () => {
    const c = runWith({ batches: [[]] });

    const result = await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    expect(result).toEqual({
      processed: 0,
      factsInserted: 0,
      factsDeleted: 0,
      failed: 0,
      hasMore: false,
    });
    expect(c.transactions).toBe(0);
  });

  it('reads the queue in FIFO order', async () => {
    const c = runWith({ batches: [[{ receipt_id: 'r1', op: 'U' }], []] });

    await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    const read = c.statements.find((s) =>
      s.text.includes('FROM shared_price_contribution_queue'),
    );
    expect(read?.text).toContain('ORDER BY enqueued_at');
  });

  it('keeps draining until a batch comes back empty', async () => {
    const c = runWith({
      batches: [
        [{ receipt_id: 'r1', op: 'U' }],
        [{ receipt_id: 'r2', op: 'U' }],
        [],
      ],
    });

    const result = await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    expect(result.processed).toBe(2);
  });
});

describe('applying a delete', () => {
  // The user deleted the receipt. Their lines must leave the pool, and the
  // queue row may only go once they have.
  it('removes the facts and the queue row in one transaction', async () => {
    const c = runWith({
      batches: [[{ receipt_id: 'r1', op: 'D' }], []],
      existingFacts: 3,
    });

    const result = await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    expect(result.factsDeleted).toBe(3);
    expect(c.transactions).toBe(1);

    const factDelete = c.statements.find((s) =>
      s.text.startsWith('DELETE FROM shared_price_facts'),
    );
    const queueDelete = c.statements.find((s) =>
      s.text.startsWith('DELETE FROM shared_price_contribution_queue'),
    );
    expect(factDelete?.inTransaction).toBe(true);
    expect(queueDelete?.inTransaction).toBe(true);
  });

  it('keys the delete on the one-way receipt key, not the receipt id', async () => {
    const c = runWith({
      batches: [[{ receipt_id: 'r1', op: 'D' }], []],
      existingFacts: 1,
    });

    await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    const factDelete = c.statements.find((s) =>
      s.text.startsWith('DELETE FROM shared_price_facts'),
    );
    // A raw receipt id in this column would tie a pooled price back to the
    // receipt, and through it to the person who scanned it.
    expect(factDelete?.values[0]).not.toBe('r1');
    expect(String(factDelete?.values[0])).toMatch(/^[0-9a-f]{16,}$/);
  });

  it('reports zero deleted when the receipt never contributed', async () => {
    const c = runWith({
      batches: [[{ receipt_id: 'r1', op: 'D' }], []],
      existingFacts: 0,
    });

    const result = await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    expect(result.factsDeleted).toBe(0);
    expect(result.processed).toBe(1);
  });
});

describe('applying an upsert', () => {
  it('gates the receipt on every eligibility and consent condition', async () => {
    const c = runWith({ batches: [[{ receipt_id: 'r1', op: 'U' }], []] });

    await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    const read = c.statements.find((s) => s.text.includes('FROM receipts r'));
    // Each of these is a separate promise to the user about what does and does
    // not reach the shared pool.
    for (const clause of [
      "r.parse_status = 'C'",
      'r.needs_review = false',
      'r.user_corrected = false',
      'r.duplicate_of_receipt_id IS NULL',
      'r.adjusts_receipt_id IS NULL',
      'r.contribution_exempt = false',
      'FROM receipt_share_settings s',
    ]) {
      expect(read?.text).toContain(clause);
    }
  });

  it('replaces this receipt facts rather than appending to them', async () => {
    const c = runWith({
      batches: [[{ receipt_id: 'r1', op: 'U' }], []],
      existingFacts: 2,
      factsForReceipt: { r1: 3 },
    });

    const result = await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    // A re-queued receipt (an edit) must not double-count in the pool, so the
    // old facts go before the new ones land, inside the same transaction.
    expect(result.factsDeleted).toBe(2);
    expect(result.factsInserted).toBe(3);
  });

  it('excludes discounts and unclassified lines from the pool', async () => {
    const c = runWith({
      batches: [[{ receipt_id: 'r1', op: 'U' }], []],
      factsForReceipt: { r1: 1 },
    });

    await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    const lines = c.statements.find((s) =>
      s.text.includes('FROM receipt_line_items'),
    );
    expect(lines?.text).toContain('product_canonical IS NOT NULL');
    expect(lines?.text).toContain("product_canonical <> 'other'");
    expect(lines?.text).toContain('is_discount = false');
  });

  it('inserts nothing when the receipt has no eligible lines', async () => {
    const c = runWith({
      batches: [[{ receipt_id: 'r1', op: 'U' }], []],
      factsForReceipt: { r1: 0 },
    });

    const result = await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    expect(result.factsInserted).toBe(0);
    expect(
      c.statements.some((s) =>
        s.text.startsWith('INSERT INTO shared_price_facts'),
      ),
    ).toBe(false);
  });

  it('clears the queue row so the receipt is not reprocessed forever', async () => {
    const c = runWith({
      batches: [[{ receipt_id: 'r1', op: 'U' }], []],
      factsForReceipt: { r1: 1 },
    });

    await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    const queueDelete = c.statements.find((s) =>
      s.text.startsWith('DELETE FROM shared_price_contribution_queue'),
    );
    expect(queueDelete).toBeDefined();
    expect(queueDelete?.inTransaction).toBe(true);
  });
});

describe('when one receipt fails', () => {
  it('counts the failure and leaves its queue row in place', async () => {
    const c = runWith({
      batches: [[{ receipt_id: 'r1', op: 'U' }], []],
      failOn: 'r1',
    });

    const result = await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    expect(result.failed).toBe(1);
    expect(result.processed).toBe(0);
  });

  // Without the skip set the same poison receipt sits at the FIFO head and is
  // re-selected forever inside one run, and nothing behind it contributes.
  it('excludes the failed receipt from re-selection for the rest of the run', async () => {
    const c = runWith({
      batches: [
        [{ receipt_id: 'r1', op: 'U' }],
        [{ receipt_id: 'r2', op: 'U' }],
        [],
      ],
      failOn: 'r1',
    });

    await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    expect(c.skipsSeen[0]).toEqual([]);
    expect(c.skipsSeen[1]).toEqual(['r1']);
  });
});

describe('the time budget', () => {
  it('stops and reports hasMore when the budget is spent', async () => {
    let call = 0;
    const start = NOW.getTime();
    const c = runWith({
      batches: [
        [{ receipt_id: 'r1', op: 'D' }],
        [{ receipt_id: 'r2', op: 'D' }],
        [],
      ],
    });

    const result = await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => {
        const offset = call < 3 ? 0 : 400_000;
        call += 1;
        return new Date(start + offset);
      },
    });

    expect(result.hasMore).toBe(true);
  });
});

/**
 * Only a machine-read measure may normalize a shared fact (barcode identity
 * C.4, R14, decision B10).
 *
 * These pin the SHAPE of the rule: that the predicate is in the statement the
 * job actually issues, and that the allow list is total over the stored
 * vocabulary rather than a set somebody will forget to extend. Whether Postgres
 * then keeps a typed line out of `shared_price_facts` is proved against a real
 * database in `integration-tests/receipt-contribution-size-provenance.test.ts`,
 * because a fake cannot falsify a WHERE clause.
 */
describe('the size a fact is normalized by (R14 / B10)', () => {
  it('reads only lines whose measure a machine read', async () => {
    const c = runWith({
      batches: [[{ receipt_id: 'r1', op: 'U' }], []],
      factsForReceipt: { r1: 1 },
    });

    await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    const lines = c.statements.find((s) =>
      s.text.includes('FROM receipt_line_items'),
    );
    // Bound as an enum array, not interpolated: the allow list is data, and the
    // one definition of it is the module's own constant.
    expect(lines?.text).toContain('size_provenance = ANY(');
    expect(lines?.text).toContain('::receipt_fact_provenance[]');
    expect(
      lines?.values.some(
        (v) =>
          Array.isArray(v) &&
          JSON.stringify(v) ===
            JSON.stringify([...CONTRIBUTABLE_SIZE_PROVENANCES]),
      ),
    ).toBe(true);
  });

  // The list is asserted VALUE BY VALUE against the whole enum rather than by
  // length, so a sixth origin added to `receipt_fact_provenance` fails here
  // until someone decides which side of the boundary it belongs on.
  it.each([
    ['camera_read', true],
    ['model_guessed', true],
    ['typed', false],
    ['remembered', false],
    ['decoder_verified', false],
  ] as const)('%s may contribute: %p', (provenance, allowed) => {
    expect(
      (CONTRIBUTABLE_SIZE_PROVENANCES as readonly string[]).includes(
        provenance,
      ),
    ).toBe(allowed);
  });

  it('reads no column that could carry a photograph (B7)', async () => {
    const c = runWith({
      batches: [[{ receipt_id: 'r1', op: 'U' }], []],
      factsForReceipt: { r1: 1 },
    });

    await runReceiptContributionJob({
      sql: c.sql,
      secret: SECRET,
      now: () => new Date(NOW),
    });

    // Photos live on `receipt_product_records.photo_object_path` (migration
    // 136). The pool never learns the path exists: this job names neither the
    // table nor the column in any statement it issues.
    for (const statement of c.statements) {
      expect(statement.text).not.toContain('receipt_product_records');
      expect(statement.text).not.toContain('photo');
      expect(statement.text).not.toContain('object_path');
    }
  });
});
