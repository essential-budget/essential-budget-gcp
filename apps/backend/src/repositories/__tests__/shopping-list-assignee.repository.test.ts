/**
 * Unit test for the assignee-membership guard on ShoppingListRepository
 * (`addItem` + `updateItem`, slice 7.1b, D12 model C: anyone-assigns-anyone),
 * via the injected capturing sql client (BaseRepository uses `transactionClient`
 * as its sqlClient; executeInTransaction runs the callback inline). It proves the
 * method's own logic without a database: a non-null `asgn` triggers an
 * `EXISTS (budget_access ... accepted AND NOT rejected)` membership probe BEFORE
 * the write, a non-member throws `AssigneeNotMemberError` (and never reaches the
 * INSERT/UPDATE), an accepted member succeeds, and clearing (`asgn: null`) or not
 * setting it (`undefined`) skips the probe entirely. The real RLS + persistence
 * (cross-budget denial, view-only members assignable, FK 500 avoided) is proven
 * in integration-tests/shopping-list-rls.test.ts.
 */

import { describe, it, expect } from 'bun:test';
import { createShoppingListRepository } from '../shopping-list.repository';
import { AssigneeNotMemberError } from '../../errors/shopping-list.errors';

interface Call {
  sql: string;
  values: unknown[];
}

function itemRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'i1',
    list_id: 'l1',
    budget_id: 'b1',
    product_canonical: 'milk',
    taxonomy_version: 1,
    name: 'milk',
    raw_input: null,
    brand: null,
    quantity: 1,
    unit: null,
    category_hint: null,
    note: null,
    is_checked: false,
    checked_by_user_id: null,
    checked_at: null,
    added_by_user_id: 'editor',
    assigned_to_user_id: null,
    manual_unit_price: null,
    sort_order: 0,
    created_at: new Date('2026-06-23T00:00:00Z'),
    updated_at: new Date('2026-06-23T00:00:00Z'),
    version: 1,
    closed_out_receipt_id: null,
    actual_unit_price: null,
    planned_unit_price: null,
    ...overrides,
  };
}

/**
 * @param isMember  what the membership EXISTS probe should return.
 * @param current   the current item row updateItem's FOR UPDATE select returns.
 */
function makeRepo(isMember: boolean, current = itemRow()) {
  const calls: Call[] = [];
  const mockSql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join(' ? ');
    calls.push({ sql, values });
    if (/SELECT EXISTS/.test(sql) && /budget_access/.test(sql)) {
      return Promise.resolve([{ exists: isMember }]);
    }
    if (/FROM shopping_list_items i/.test(sql) && /FOR UPDATE OF i/.test(sql)) {
      return Promise.resolve([current]);
    }
    if (/UPDATE shopping_list_items/.test(sql)) {
      // The SET map is interpolated as a `sql(f)` fragment, so it is not a plain
      // positional value here; the persisted assignee is asserted in the
      // integration test. We only need a non-null row back for the success path.
      return Promise.resolve([itemRow({ ...current, version: 2 })]);
    }
    if (/INSERT INTO shopping_list_items/.test(sql)) {
      // input.asgn is the 13th interpolated SELECT value (after pgUserId).
      return Promise.resolve([
        itemRow({ assigned_to_user_id: values[12] ?? null }),
      ]);
    }
    return Promise.resolve([]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any;
  const repo = createShoppingListRepository({ transactionClient: mockSql });
  const membershipProbes = () =>
    calls.filter(
      (c) => /SELECT EXISTS/.test(c.sql) && /budget_access/.test(c.sql),
    );
  const writes = () =>
    calls.filter((c) =>
      /(UPDATE shopping_list_items|INSERT INTO shopping_list_items)/.test(
        c.sql,
      ),
    );
  return { repo, calls, membershipProbes, writes };
}

describe('ShoppingListRepository assignee membership guard', () => {
  describe('updateItem', () => {
    it('probes membership for a non-null assignee, then assigns an accepted member', async () => {
      const { repo, membershipProbes, writes } = makeRepo(true);
      const result = await repo.updateItem('editor', 'b1', 'l1', 'i1', {
        asgn: 'viewer',
        ver: 1,
      });
      expect(result).not.toBeNull(); // the persisted value is asserted in the integration test
      // The probe ran with the assignee id and the accepted/not-rejected clause.
      expect(membershipProbes()).toHaveLength(1);
      const probe = membershipProbes()[0];
      expect(probe.values).toContain('viewer');
      expect(probe.sql).toContain('accepted_at IS NOT NULL');
      expect(probe.sql).toContain('rejected_at IS NULL');
      expect(writes()).toHaveLength(1); // the UPDATE ran
    });

    it('rejects a non-member assignee with AssigneeNotMemberError and never writes', async () => {
      const { repo, membershipProbes, writes } = makeRepo(false);
      await expect(
        repo.updateItem('editor', 'b1', 'l1', 'i1', {
          asgn: 'outsider',
          ver: 1,
        }),
      ).rejects.toBeInstanceOf(AssigneeNotMemberError);
      expect(membershipProbes()).toHaveLength(1);
      expect(writes()).toHaveLength(0); // guarded BEFORE the UPDATE
    });

    it('clearing the assignment (null) skips the membership probe', async () => {
      const { repo, membershipProbes, writes } = makeRepo(
        false, // probe would fail if it ran - it must not
        itemRow({ assigned_to_user_id: 'viewer' }),
      );
      const result = await repo.updateItem('editor', 'b1', 'l1', 'i1', {
        asgn: null,
        ver: 1,
      });
      expect(result).not.toBeNull();
      expect(membershipProbes()).toHaveLength(0);
      expect(writes()).toHaveLength(1);
    });

    it('re-assigning to the SAME current assignee skips the probe (no-op guard)', async () => {
      const { repo, membershipProbes } = makeRepo(
        false,
        itemRow({ assigned_to_user_id: 'viewer' }),
      );
      await repo.updateItem('editor', 'b1', 'l1', 'i1', {
        asgn: 'viewer', // unchanged
        ver: 1,
      });
      expect(membershipProbes()).toHaveLength(0);
    });
  });

  describe('addItem', () => {
    it('probes membership for a non-null assignee, then inserts for an accepted member', async () => {
      const { repo, membershipProbes, writes } = makeRepo(true);
      const result = await repo.addItem('editor', 'b1', 'l1', {
        nm: 'eggs',
        asgn: 'viewer',
      });
      expect(result?.asgn).toBe('viewer');
      expect(membershipProbes()).toHaveLength(1);
      expect(membershipProbes()[0].values).toContain('viewer');
      expect(writes()).toHaveLength(1);
    });

    it('rejects a non-member assignee with AssigneeNotMemberError and never inserts', async () => {
      const { repo, membershipProbes, writes } = makeRepo(false);
      await expect(
        repo.addItem('editor', 'b1', 'l1', { nm: 'eggs', asgn: 'outsider' }),
      ).rejects.toBeInstanceOf(AssigneeNotMemberError);
      expect(membershipProbes()).toHaveLength(1);
      expect(writes()).toHaveLength(0);
    });

    it('with no assignee, skips the membership probe entirely', async () => {
      const { repo, membershipProbes, writes } = makeRepo(false);
      const result = await repo.addItem('editor', 'b1', 'l1', { nm: 'eggs' });
      expect(result).not.toBeNull();
      expect(membershipProbes()).toHaveLength(0);
      expect(writes()).toHaveLength(1);
    });
  });
});
