/**
 * Account/category cascade deletes (Item -> Flow rename, slice 2.1): both
 * repositories now cascade into the budget parents through the renamed
 * FlowRepository (constructed on the SAME transaction client, so the cascade
 * joins the delete's transaction). Drives both branches of the account delete
 * (replacement re-point vs bulk delete) and the category delete's re-point
 * over a dispatching sql stub and asserts the RLS-shaped flow statements are
 * issued. A category delete never bulk-deletes flows (bug batch R013); its
 * refusals are covered in category-delete-replacement.test.ts.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createAccountRepository } from '../account.repository';
import { createCategoryRepository } from '../category.repository';
import type { DataChangeEvent } from '../../types/events';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ACC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACC2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CAT = '44444444-4444-4444-8444-444444444444';
const CAT2 = '55555555-5555-4555-8555-555555555555';

/** The id-ordered lock over the account and its replacement. */
const lockedAccounts = [
  { id: ACC, plaid_account_id: null, permission: 'owner' },
  { id: ACC2, plaid_account_id: null, permission: 'owner' },
];

/** The id-ordered lock over the target and its (same-type) replacement. */
const lockedCategories = [
  { id: CAT, parent_id: null, type: 'E' },
  { id: CAT2, parent_id: null, type: 'E' },
];

interface Captured {
  query: string;
  values: unknown[];
}

/** postgres.js result arrays carry a `count`; the DELETE checks it. */
function rows(list: unknown[], count = list.length) {
  return Object.assign([...list], { count });
}

function stubSql(captured: Captured[]) {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
    captured.push({ query: q, values });
    if (/budget_row/.test(q))
      return Promise.resolve(
        rows([{ access_type: 1, firebase_uid: 'fb-uid' }]),
      );
    // The id-ordered lock over the account and its replacement carries
    // plaid_account_id and the caller's permission, for the owner-only guard
    // on bank-linked accounts.
    if (/SELECT a\.id, a\.plaid_account_id, ba\.permission/.test(q))
      return Promise.resolve(rows(lockedAccounts));
    if (/SELECT c\.id, c\.parent_id, c\.type FROM categories c/.test(q))
      return Promise.resolve(rows(lockedCategories));
    if (/AS children/.test(q))
      return Promise.resolve(rows([{ flows: 2, children: 0 }]));
    if (/DELETE FROM accounts a/.test(q)) return Promise.resolve(rows([], 1));
    if (/DELETE FROM categories c/.test(q))
      return Promise.resolve(rows([{ id: CAT }]));
    // The category move reports a valid destination with nothing moved (the
    // statement always returns its verdict row).
    if (/WITH destination AS/.test(q))
      return Promise.resolve(rows([{ destination_valid: true, id: null }]));
    // Flow cascade statements: nothing matched -> empty result, early return.
    return Promise.resolve(rows([]));
  };
  return fn as unknown as postgres.TransactionSql;
}

const options = (captured: Captured[], queue: DataChangeEvent[]) => ({
  transactionClient: stubSql(captured),
  firebaseUid: 'fb-uid',
  correlationId: 'cid-1',
  eventQueue: queue,
});

describe('account delete cascades into flows through FlowRepository', () => {
  it('re-points flows to the replacement account (UPDATE flows with RLS)', async () => {
    const captured: Captured[] = [];
    await createAccountRepository(options(captured, [])).delete(
      PG_USER,
      BUDGET,
      ACC,
      ACC2,
    );
    const upd = captured.find(
      (c) => /UPDATE flows i/.test(c.query) && /SET account_id/.test(c.query),
    );
    expect(upd).toBeDefined();
    expect(upd!.query).toContain('budget_access ba');
    expect(upd!.values).toContain(ACC2);
  });

  it('bulk-deletes the flows when no replacement is given (DELETE items with RLS)', async () => {
    const captured: Captured[] = [];
    await createAccountRepository(options(captured, [])).delete(
      PG_USER,
      BUDGET,
      ACC,
    );
    const del = captured.find(
      (c) =>
        /DELETE FROM flows i/.test(c.query) && /account_id = /.test(c.query),
    );
    expect(del).toBeDefined();
    expect(del!.query).toContain('budget_access ba');
  });
});

describe('category delete re-points flows through FlowRepository', () => {
  it('re-points flows to the replacement category (UPDATE flows with RLS)', async () => {
    const captured: Captured[] = [];
    await createCategoryRepository(options(captured, [])).delete(
      PG_USER,
      BUDGET,
      CAT,
      CAT2,
    );
    const upd = captured.find(
      (c) => /UPDATE flows i/.test(c.query) && /SET category_id/.test(c.query),
    );
    expect(upd).toBeDefined();
    expect(upd!.query).toContain('budget_access ba');
    expect(upd!.values).toContain(CAT2);
  });

  it('never bulk-deletes flows when no replacement is given (R013: refused instead)', async () => {
    const captured: Captured[] = [];
    await expect(
      createCategoryRepository(options(captured, [])).delete(
        PG_USER,
        BUDGET,
        CAT,
      ),
    ).rejects.toThrow('Choose a replacement category');
    expect(captured.some((c) => /DELETE FROM flows/.test(c.query))).toBe(false);
  });
});

describe('category delete composite carries the re-pointed flows under the flows key (slice 5.2 wire)', () => {
  const FLOW = '99999999-9999-4999-8999-999999999999';
  const NOW = new Date('2026-07-01T12:00:00.000Z');

  /** Enriched stub: the re-point UPDATE returns a row, and the SSE payload
   * refetch (flow row + relations) resolves so transformToFrontend yields a
   * complete Flow and the composite publish path actually runs. */
  function richStubSql(captured: Captured[]) {
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
      captured.push({ query: q, values });
      if (/budget_row/.test(q))
        return Promise.resolve(
          rows([{ access_type: 1, firebase_uid: 'fb-uid' }]),
        );
      if (/SELECT c\.id, c\.parent_id, c\.type FROM categories c/.test(q))
        return Promise.resolve(rows(lockedCategories));
      if (/AS children/.test(q))
        return Promise.resolve(rows([{ flows: 1, children: 0 }]));
      if (/UPDATE flows i/.test(q) && /SET category_id/.test(q))
        return Promise.resolve(rows([{ destination_valid: true, id: FLOW }]));
      if (/SELECT i\.\* FROM flows i/.test(q))
        return Promise.resolve(
          rows([
            {
              id: FLOW,
              budget_id: BUDGET,
              account_id: ACC,
              category_id: CAT2,
              transfer_to_account_id: null,
              name: 'Groceries',
              description: null,
              bank_description: null,
              plaid_stream_id: null,
              track_actuals: false,
              auto_pay: false,
              sort_order: 100,
              version: 1,
              created_at: NOW,
              updated_at: NOW,
            },
          ]),
        );
      if (/FROM categories/.test(q))
        return Promise.resolve(
          rows([
            {
              id: CAT2,
              budget_id: BUDGET,
              type: 'E',
              name: 'Food',
              description: null,
              icon_name: null,
              sort_order: 1,
              parent_id: null,
              created_at: NOW,
              updated_at: NOW,
            },
          ]),
        );
      if (/FROM accounts/.test(q))
        return Promise.resolve(
          rows([
            {
              id: ACC,
              budget_id: BUDGET,
              name: 'Checking',
              description: null,
              balance: 100000,
              icon_name: null,
              sort_order: 1,
              created_at: NOW,
              updated_at: NOW,
            },
          ]),
        );
      if (/DELETE FROM categories c/.test(q))
        return Promise.resolve(rows([{ id: CAT }]));
      return Promise.resolve(rows([]));
    };
    return fn as unknown as postgres.TransactionSql;
  }

  it('publishes ONE composite: category delete + flows key + full flow payloads', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    await createCategoryRepository({
      transactionClient: richStubSql(captured),
      firebaseUid: 'fb-uid',
      correlationId: 'cid-1',
      eventQueue: queue,
    }).delete(PG_USER, BUDGET, CAT, CAT2);

    const composite = queue.find((e) => e.eventType === 'composite') as
      | (DataChangeEvent & {
          affectedEntities?: { categories?: string[]; flows?: string[] };
          data?: { flows?: Array<{ id: string }> };
        })
      | undefined;
    expect(composite).toBeDefined();
    expect(composite!.affectedEntities!.categories).toEqual([CAT]);
    expect(composite!.affectedEntities!.flows).toEqual([FLOW]);
    // Complete-object requirement: the re-pointed flows travel IN the event.
    expect(composite!.data!.flows).toHaveLength(1);
    expect(composite!.data!.flows![0].id).toBe(FLOW);
  });
});
