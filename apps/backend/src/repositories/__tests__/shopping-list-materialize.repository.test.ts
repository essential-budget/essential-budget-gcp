/**
 * Unit test for ShoppingListRepository.materializeEntries (D16) via the injected
 * capturing sql client (BaseRepository uses `transactionClient` as its sqlClient;
 * executeInTransaction runs the callback inline when one is set). It proves the
 * method's own logic without a database: the shared primitive merges the groups
 * by canonical BEFORE inserting (two groups that both contain milk insert ONE
 * milk row with the summed quantity), the list is gated by the atomic
 * budget_access edit clause (no access -> null, no inserts), and an empty merge
 * inserts nothing. The real RLS + persistence is proven in
 * integration-tests/shopping-list-materialize.test.ts.
 */

import { describe, it, expect } from 'bun:test';
import { createShoppingListRepository } from '../shopping-list.repository';
import type { ItemSetGroup } from '../../services/shopping/item-set.service';

function rowFromInsert(values: unknown[], n: number) {
  // INSERT column order: list_id, budget_id, product_canonical, taxonomy_version,
  // name, raw_input, brand, quantity, unit, category_hint, note,
  // added_by_user_id, sort_order.
  return {
    id: `item-${n}`,
    list_id: values[0],
    budget_id: values[1],
    product_canonical: values[2],
    taxonomy_version: values[3],
    name: values[4],
    raw_input: values[5],
    brand: values[6],
    quantity: values[7],
    unit: values[8],
    category_hint: values[9],
    note: values[10],
    is_checked: false,
    checked_by_user_id: null,
    checked_at: null,
    added_by_user_id: values[11],
    assigned_to_user_id: null,
    manual_unit_price: null,
    sort_order: values[12],
    created_at: new Date('2026-06-22T00:00:00Z'),
    updated_at: new Date('2026-06-22T00:00:00Z'),
    version: 1,
    closed_out_receipt_id: null,
    actual_unit_price: null,
    planned_unit_price: null,
  };
}

function makeRepo(listFound: boolean) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const mockSql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join(' ? ');
    calls.push({ sql, values });
    if (/FROM shopping_lists sl/.test(sql) && /FOR UPDATE/.test(sql)) {
      return Promise.resolve(listFound ? [{ id: 'l1' }] : []);
    }
    if (/COALESCE\(max\(sort_order\)/.test(sql)) {
      return Promise.resolve([{ next_sort: 0 }]);
    }
    if (/INSERT INTO shopping_list_items/.test(sql)) {
      return Promise.resolve([rowFromInsert(values, calls.length)]);
    }
    return Promise.resolve([]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any;
  const repo = createShoppingListRepository({ transactionClient: mockSql });
  const inserts = () => calls.filter((c) => /INSERT INTO/.test(c.sql));
  return { repo, calls, inserts };
}

describe('ShoppingListRepository.materializeEntries', () => {
  it('merges groups by canonical, then inserts the merged entries with the RLS gate', async () => {
    const groups: ItemSetGroup[] = [
      {
        scale: 1,
        entries: [
          { prod: 'milk', nm: 'milk', qty: 2 },
          { prod: 'eggs', nm: 'eggs', qty: 3 },
        ],
      },
      { scale: 1, entries: [{ prod: 'milk', nm: 'milk', qty: 1 }] },
    ];
    const { repo, calls, inserts } = makeRepo(true);
    const result = await repo.materializeEntries('u1', 'b1', 'l1', groups);

    // Milk merged (2 + 1) -> one row; eggs its own -> 2 inserts, not 3.
    expect(inserts()).toHaveLength(2);
    expect(result).toHaveLength(2);
    const milk = result!.find((i) => i.nm === 'milk')!;
    const eggs = result!.find((i) => i.nm === 'eggs')!;
    expect(milk.qty).toBe(3); // summed by the merge primitive
    expect(eggs.qty).toBe(3);

    // The list was verified edit-accessible with the atomic budget_access clause.
    const verify = calls[0].sql;
    expect(verify).toContain('budget_access');
    expect(verify).toContain("permission IN ('edit', 'owner')");
    expect(verify).toContain('FOR UPDATE');
  });

  it('returns null and inserts nothing when the list is missing / not edit-accessible', async () => {
    const groups: ItemSetGroup[] = [
      { scale: 1, entries: [{ prod: 'milk', nm: 'milk', qty: 1 }] },
    ];
    const { repo, inserts } = makeRepo(false);
    const result = await repo.materializeEntries('u1', 'b1', 'l1', groups);
    expect(result).toBeNull();
    expect(inserts()).toHaveLength(0);
  });

  it('inserts nothing for empty groups but still returns an array', async () => {
    const { repo, inserts } = makeRepo(true);
    const result = await repo.materializeEntries('u1', 'b1', 'l1', []);
    expect(result).toEqual([]);
    expect(inserts()).toHaveLength(0);
  });
});
