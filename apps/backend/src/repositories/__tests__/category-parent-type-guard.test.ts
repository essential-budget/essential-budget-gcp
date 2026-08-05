/**
 * A subcategory must share its parent's type.
 *
 * Outside search the categories tree renders one section per type, so a drag
 * cannot cross types. The search view flattens all three into a single tree,
 * where dropping an expense under an income parent is reachable, and nothing
 * downstream re-derived the type: the sign rule on every balance movement
 * reads `type` off the category, so a mismatched pair filed income under an
 * expense parent silently.
 *
 * The client refuses the drop (CategoriesView.crossTypeDrop.test.tsx); this
 * locks the server half, which is what a second client, a replay, or a direct
 * API call would hit.
 *
 * Drives the real `update` over a dispatching `sql` stub, in the style of the
 * other repository behavior suites here.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createCategoryRepository } from '../category.repository';
import type { DataChangeEvent } from '../../types/events';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const CHILD = '33333333-3333-4333-8333-333333333333';
const PARENT = '44444444-4444-4444-8444-444444444444';

const NOW = new Date('2026-07-01T12:00:00.000Z');

const dbCategoryRow = (over: Record<string, unknown> = {}) => ({
  id: CHILD,
  budget_id: BUDGET,
  parent_id: PARENT,
  type: 'E',
  name: 'Groceries',
  description: null,
  icon_name: null,
  sort_order: 100,
  version: 1,
  created_at: NOW,
  updated_at: NOW,
  ...over,
});

interface Captured {
  query: string;
  values: unknown[];
}

/**
 * @param parentType the type the stubbed parent row reports, or null to make
 *   the parent lookup come back empty.
 */
function stubSql(
  captured: Captured[],
  childType: string,
  parentType: string | null,
) {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
    captured.push({ query: q, values });

    // The locked child row fetched before the reparent checks.
    if (/SELECT c\.id, c\.budget_id, c\.type FROM categories c/.test(q)) {
      return Promise.resolve([
        { id: CHILD, budget_id: BUDGET, type: childType },
      ]);
    }
    // The parent's type lookup.
    if (/SELECT c\.type FROM categories c/.test(q)) {
      return Promise.resolve(parentType ? [{ type: parentType }] : []);
    }
    if (/has_children/.test(q)) {
      return Promise.resolve([{ has_children: false }]);
    }
    if (/UPDATE categories c/.test(q)) {
      return Promise.resolve([dbCategoryRow({ type: childType })]);
    }
    if (/budget_row/.test(q)) {
      return Promise.resolve([{ access_type: 1, firebase_uid: 'fb-uid' }]);
    }
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function makeRepo(
  captured: Captured[],
  childType: string,
  parentType: string | null,
  queue: DataChangeEvent[] = [],
) {
  return createCategoryRepository({
    transactionClient: stubSql(captured, childType, parentType),
    correlationId: 'cid-own',
    firebaseUid: 'fb-uid',
    eventQueue: queue,
  });
}

describe('CategoryRepository - parent type guard', () => {
  it('rejects filing an expense category under an income parent', async () => {
    const repo = makeRepo([], 'E', 'I');

    await expect(repo.update(PG_USER, CHILD, { par: PARENT })).rejects.toThrow(
      'A category can only sit under a parent of the same type.',
    );
  });

  it('rejects filing an income category under an expense parent', async () => {
    const repo = makeRepo([], 'I', 'E');

    await expect(repo.update(PG_USER, CHILD, { par: PARENT })).rejects.toThrow(
      'A category can only sit under a parent of the same type.',
    );
  });

  it('allows a parent of the same type', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, 'E', 'E');

    const updated = await repo.update(PG_USER, CHILD, { par: PARENT });

    expect(updated).not.toBeNull();
    expect(captured.some((c) => /UPDATE categories c/.test(c.query))).toBe(
      true,
    );
  });

  it('checks against the incoming type when the type changes in the same save', async () => {
    // The child is still Expense in the database, but this save turns it into
    // Income under an Income parent. Validating against the stored type would
    // reject a move that is correct once applied.
    const repo = makeRepo([], 'E', 'I');

    const updated = await repo.update(PG_USER, CHILD, {
      par: PARENT,
      typ: 'I',
    });

    expect(updated).not.toBeNull();
  });

  it('rejects a parent that is not in this budget', async () => {
    const repo = makeRepo([], 'E', null);

    await expect(repo.update(PG_USER, CHILD, { par: PARENT })).rejects.toThrow(
      'Parent category not found in this budget.',
    );
  });

  it('does not run the parent lookup when the parent is not changing', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, 'E', 'E');

    await repo.update(PG_USER, CHILD, { nm: 'Food' });

    expect(
      captured.some((c) => /SELECT c\.type FROM categories c/.test(c.query)),
    ).toBe(false);
  });
});
