/**
 * Unit test for ProductMappingRepository.upsertMany (+ the shared upsertMappingRow
 * it and the single upsertMapping both delegate to), via an injected capturing sql
 * client (BaseRepository uses `transactionClient` as its sqlClient;
 * executeInTransaction runs the callback inline). It proves the method's OWN logic
 * without a database: each input runs one INSERT ... ON CONFLICT upsert, a returned
 * row is collected into `mappings`, a no-row result (the atomic RLS / item-in-budget
 * guard rejected it) is reported as a SKIPPED canonical instead of failing the
 * batch, and a create vs update row maps through correctly. The real RLS,
 * persistence, idempotency, and per-row SSE are proven in
 * integration-tests/product-mapping-rls.test.ts (which runs against Postgres).
 *
 * No firebaseUid is set, so publishMappingEvent early-returns (no SSE DB call);
 * SSE fan-out is covered by the integration test.
 */

import { describe, it, expect } from 'bun:test';
import { createProductMappingRepository } from '../product-mapping.repository';

interface Call {
  sql: string;
  values: unknown[];
}

function mappingRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'm-' + (overrides.product_canonical ?? 'x'),
    budget_id: 'b1',
    product_canonical: 'milk',
    taxonomy_version: 1,
    flow_id: 'i1',
    created_by_user_id: 'owner',
    source: 'M',
    created_at: new Date('2026-06-25T00:00:00Z'),
    updated_at: new Date('2026-06-25T00:00:00Z'),
    version: 1,
    inserted: true,
    ...overrides,
  };
}

/**
 * @param rowFor  given the product canonical interpolated into the INSERT, return
 *                the row the upsert should yield, or null to simulate the guard
 *                rejecting it (no row -> skipped).
 */
function makeRepo(rowFor: (canonical: string) => object | null) {
  const calls: Call[] = [];
  const mockSql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join(' ? ');
    calls.push({ sql, values });
    if (/INSERT INTO product_budget_mappings/.test(sql)) {
      // The canonical is the 2nd interpolated SELECT value (budgetId, prod, ...).
      const canonical = values[1] as string;
      const row = rowFor(canonical);
      return Promise.resolve(row ? [row] : []);
    }
    return Promise.resolve([]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any;
  const repo = createProductMappingRepository({ transactionClient: mockSql });
  const upserts = () =>
    calls.filter((c) => /INSERT INTO product_budget_mappings/.test(c.sql));
  return { repo, calls, upserts };
}

describe('ProductMappingRepository.upsertMany', () => {
  it('upserts every input and collects the saved mappings', async () => {
    const { repo, upserts } = makeRepo((canonical) =>
      mappingRow({ product_canonical: canonical, flow_id: 'i1' }),
    );
    const result = await repo.upsertMany('owner', 'b1', [
      { prod: 'milk', flowId: 'i1', src: 'M' },
      { prod: 'eggs', flowId: 'i1', src: 'A' },
    ]);
    expect(result.skipped).toEqual([]);
    expect(result.mappings.map((m) => m.prod)).toEqual(['milk', 'eggs']);
    expect(result.mappings[0]!.flowId).toBe('i1');
    expect(upserts()).toHaveLength(2); // one INSERT per input row
  });

  it('reports a no-row (guard-rejected) input as skipped, keeps the rest', async () => {
    const { repo } = makeRepo((canonical) =>
      // 'caviar' yields no row (e.g. its target Item is not in this budget).
      canonical === 'caviar'
        ? null
        : mappingRow({ product_canonical: canonical }),
    );
    const result = await repo.upsertMany('owner', 'b1', [
      { prod: 'milk', flowId: 'i1', src: 'M' },
      { prod: 'caviar', flowId: 'other', src: 'M' },
      { prod: 'eggs', flowId: 'i1', src: 'M' },
    ]);
    expect(result.mappings.map((m) => m.prod)).toEqual(['milk', 'eggs']);
    expect(result.skipped).toEqual(['caviar']);
  });

  it('reports every input as skipped when access is denied (no rows at all)', async () => {
    const { repo } = makeRepo(() => null); // the WHERE EXISTS RLS guard rejects all
    const result = await repo.upsertMany('viewer', 'b1', [
      { prod: 'milk', flowId: 'i1', src: 'M' },
      { prod: 'eggs', flowId: 'i1', src: 'M' },
    ]);
    expect(result.mappings).toEqual([]);
    expect(result.skipped).toEqual(['milk', 'eggs']);
  });

  it('maps an update row (inserted=false) through correctly', async () => {
    const { repo } = makeRepo((canonical) =>
      mappingRow({ product_canonical: canonical, version: 2, inserted: false }),
    );
    const result = await repo.upsertMany('owner', 'b1', [
      { prod: 'milk', flowId: 'i2', src: 'M' },
    ]);
    expect(result.mappings[0]!.ver).toBe(2);
  });

  it('upsertMapping (single) returns the one saved mapping via the shared row upsert', async () => {
    const { repo, upserts } = makeRepo((canonical) =>
      mappingRow({ product_canonical: canonical }),
    );
    const mapping = await repo.upsertMapping('owner', 'b1', {
      prod: 'milk',
      flowId: 'i1',
      src: 'M',
    });
    expect(mapping?.prod).toBe('milk');
    expect(upserts()).toHaveLength(1);
  });

  it('upsertMapping (single) returns null when the guard rejects the row', async () => {
    const { repo } = makeRepo(() => null);
    const mapping = await repo.upsertMapping('viewer', 'b1', {
      prod: 'milk',
      flowId: 'i1',
      src: 'M',
    });
    expect(mapping).toBeNull();
  });
});
