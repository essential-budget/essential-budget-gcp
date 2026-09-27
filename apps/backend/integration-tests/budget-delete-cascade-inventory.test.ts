/**
 * Bug batch R002 (D-114): the Delete Budget dialog says exactly what the
 * delete removes, and nothing it keeps.
 *
 * The dialog renders `BUDGET_DELETION_REMOVES` and `BUDGET_DELETION_KEEPS`
 * from `@my-eb-app/shared`. This file binds those lists to the database:
 *
 * - Every key has a probe (the two probe maps are checked with `satisfies`
 *   against the key unions, so a label added without a probe does not
 *   compile). Each probe seeds real rows in a target budget and an identical
 *   control budget; the owner's real `DELETE /api/budgets/:id` must take the
 *   target's REMOVES counts from above 0 to 0, leave the control's untouched,
 *   and leave bank connections in place with `budget_account_id` NULL.
 * - Every table with a foreign key to `budgets(id)` (read from `pg_constraint`)
 *   must be owned by exactly one probe or listed in `INTERNAL_NOT_SHOWN` with
 *   a reason, so a new referencing table fails here until someone decides
 *   whether the dialog should mention it.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import {
  BUDGET_DELETION_KEEPS,
  BUDGET_DELETION_REMOVES,
  type BudgetDeletionKeepsKey,
  type BudgetDeletionRemovesKey,
} from '@my-eb-app/shared';
import { sql } from '../src/db/config';
import {
  createTestUser,
  cleanupTestUsers,
  type TestUser,
} from './utils/test-auth';
import { apiRequest, acceptBudgetInvite, db } from './utils/test-helpers';

/** Ids one budget's seeds create; later probes build on earlier ones. */
interface Fixture {
  budgetId: string;
  accountId?: string;
  categoryId?: string;
  flowId?: string;
  scheduleId?: string;
  receiptId?: string;
  plaidItemId?: string;
  plaidAccountId?: string;
}

type Counts = Record<string, number>;

interface Probe {
  /** Tables with a foreign key to budgets(id) whose rows this group covers. */
  owns: readonly string[];
  seed: (f: Fixture) => Promise<void>;
  measure: (f: Fixture) => Promise<Counts>;
}

interface KeepsProbe extends Probe {
  assertKept: (f: Fixture, before: Counts, after: Counts) => Promise<void>;
}

/**
 * Tables that reference budgets(id) but are not user data the dialog should
 * name. Each carries the reason it stays out of the list.
 */
const INTERNAL_NOT_SHOWN: Record<string, string> = {
  user_settings:
    'ON DELETE SET NULL: only the "last selected budget" pointer clears; the settings row stays',
  published_item_sets:
    'ON DELETE SET NULL: a published set outlives its source budget; only the source pointer clears',
  budget_likes: 'community like counter on a public budget, not the owner data',
  user_budget_sort: "each member's position of the budget in their list",
  budget_update_notifications:
    'throttle bookkeeping for update notifications (last-sent time)',
  flagged_budgets: 'moderation reports about the budget for admin review',
  receipt_sync_build_cache:
    'derived cache rebuilt from receipts and receipt rules',
  receipt_sync_jobs: 'background job bookkeeping for receipt sync',
  receipt_package_reads:
    'one-hour scratch data held between two steps of a product capture',
};

function need(value: string | undefined, what: string): string {
  if (!value) throw new Error(`probe seed order: ${what} was not seeded yet`);
  return value;
}

async function count(query: Promise<Array<{ n: number }>>): Promise<number> {
  const [row] = await query;
  return row.n;
}

describe('budget deletion inventory matches the dialog (R002)', () => {
  let owner: TestUser;
  let editor: TestUser; // accepted editor
  let invitee: TestUser; // invited, never accepted
  let ownerPg: string;
  let editorPg: string;
  let inviteePg: string;
  const createdBudgets: string[] = [];
  const createdPlaidItems: string[] = [];
  const queuedImagePaths: string[] = [];

  function call<T>(
    user: TestUser,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ) {
    return apiRequest<T>({ method, path, user, body });
  }

  // Seeds run in declaration order (accounts first), so a later probe may
  // use ids an earlier one stored on the fixture; `need` fails loudly if not.
  const REMOVES_PROBES = {
    accounts: {
      owns: ['accounts'],
      seed: async (f) => {
        const [row] = await sql<[{ id: string }]>`
          INSERT INTO accounts (budget_id, name, balance, sort_order)
          VALUES (${f.budgetId}::uuid, 'Checking', 125000, 0)
          RETURNING id
        `;
        f.accountId = row.id;
      },
      measure: async (f) => ({
        accounts: await count(sql`
          SELECT count(*)::int AS n FROM accounts
          WHERE budget_id = ${f.budgetId}::uuid
        `),
      }),
    },
    categories: {
      owns: ['categories'],
      seed: async (f) => {
        const [row] = await sql<[{ id: string }]>`
          INSERT INTO categories (budget_id, name, type, sort_order)
          VALUES (${f.budgetId}::uuid, 'Groceries', 'E', 0)
          RETURNING id
        `;
        f.categoryId = row.id;
      },
      measure: async (f) => ({
        categories: await count(sql`
          SELECT count(*)::int AS n FROM categories
          WHERE budget_id = ${f.budgetId}::uuid
        `),
      }),
    },
    flows: {
      owns: ['flows', 'changes_active'],
      seed: async (f) => {
        const [flow] = await sql<[{ id: string }]>`
          INSERT INTO flows (budget_id, account_id, category_id, name, sort_order)
          VALUES (${f.budgetId}::uuid, ${need(f.accountId, 'account')}::uuid,
                  ${need(f.categoryId, 'category')}::uuid, 'Weekly shop', 0)
          RETURNING id
        `;
        f.flowId = flow.id;
        const [schedule] = await sql<[{ id: string }]>`
          INSERT INTO schedules (flow_id, amount, is_repeating, is_weekly, interval_every)
          VALUES (${flow.id}::uuid, 8000, true, false, 1)
          RETURNING id
        `;
        f.scheduleId = schedule.id;
        await sql`
          INSERT INTO flow_event_changes (budget_id, flow_id, position, in_history)
          VALUES (${f.budgetId}::uuid, ${flow.id}::uuid, 2, false)
        `;
      },
      measure: async (f) => ({
        flows: await count(sql`
          SELECT count(*)::int AS n FROM flows
          WHERE budget_id = ${f.budgetId}::uuid
        `),
        schedules: await count(sql`
          SELECT count(*)::int AS n FROM schedules
          WHERE id = ${need(f.scheduleId, 'schedule')}::uuid
        `),
        eventChanges: await count(sql`
          SELECT count(*)::int AS n FROM flow_event_changes
          WHERE budget_id = ${f.budgetId}::uuid
        `),
      }),
    },
    transactionHistory: {
      owns: ['transactions_active'],
      seed: async (f) => {
        const flowId = need(f.flowId, 'flow');
        const [history] = await sql<[{ id: string }]>`
          INSERT INTO history (budget_id, flow_id, position, status, due_date,
                               name, amount, account_id, category_id)
          VALUES (${f.budgetId}::uuid, ${flowId}::uuid, 1, 'R', '2026-09-01',
                  'Weekly shop', 8000, ${need(f.accountId, 'account')}::uuid,
                  ${need(f.categoryId, 'category')}::uuid)
          RETURNING id
        `;
        // One archived transaction (on the history row) and one still on
        // an open event: both partitions of `transactions`.
        await sql`
          INSERT INTO transactions (budget_id, flow_id, position, amount, date,
                                    history_id, in_history)
          VALUES (${f.budgetId}::uuid, ${flowId}::uuid, 1, 8000, '2026-09-01',
                  ${history.id}::uuid, true),
                 (${f.budgetId}::uuid, ${flowId}::uuid, 3, 4200, '2026-09-15',
                  NULL, false)
        `;
      },
      measure: async (f) => ({
        history: await count(sql`
          SELECT count(*)::int AS n FROM history
          WHERE budget_id = ${f.budgetId}::uuid
        `),
        archivedTransactions: await count(sql`
          SELECT count(*)::int AS n FROM transactions
          WHERE budget_id = ${f.budgetId}::uuid AND in_history
        `),
        openTransactions: await count(sql`
          SELECT count(*)::int AS n FROM transactions
          WHERE budget_id = ${f.budgetId}::uuid AND NOT in_history
        `),
      }),
    },
    receipts: {
      owns: [
        'receipts',
        'receipt_line_items',
        'receipt_transaction_lines',
        'merchant_aliases',
        'receipt_sync_rules',
        'product_budget_mappings',
        'receipt_product_names',
        'receipt_product_records',
      ],
      seed: async (f) => {
        const [receipt] = await sql<[{ id: string }]>`
          INSERT INTO receipts (budget_id, image_path, image_segment_count)
          VALUES (${f.budgetId}::uuid, ${`receipts/${randomUUID()}.jpg`}, 1)
          RETURNING id
        `;
        f.receiptId = receipt.id;
        await sql`
          INSERT INTO receipt_line_items (receipt_id, budget_id, line_no, raw_text, total_price)
          VALUES (${receipt.id}::uuid, ${f.budgetId}::uuid, 1, 'MILK 1GAL', 399)
        `;
        await sql`
          INSERT INTO receipt_sync_rules (budget_id, kind, rule_key)
          VALUES (${f.budgetId}::uuid, 'M', ${`merchant:${randomUUID()}`})
        `;
      },
      measure: async (f) => ({
        receipts: await count(sql`
          SELECT count(*)::int AS n FROM receipts
          WHERE budget_id = ${f.budgetId}::uuid
        `),
        lineItems: await count(sql`
          SELECT count(*)::int AS n FROM receipt_line_items
          WHERE budget_id = ${f.budgetId}::uuid
        `),
        receiptRules: await count(sql`
          SELECT count(*)::int AS n FROM receipt_sync_rules
          WHERE budget_id = ${f.budgetId}::uuid
        `),
      }),
    },
    shoppingLists: {
      owns: ['shopping_lists', 'shopping_list_items'],
      seed: async (f) => {
        const [list] = await sql<[{ id: string }]>`
          INSERT INTO shopping_lists (budget_id, name)
          VALUES (${f.budgetId}::uuid, 'Saturday')
          RETURNING id
        `;
        await sql`
          INSERT INTO shopping_list_items (list_id, budget_id, name)
          VALUES (${list.id}::uuid, ${f.budgetId}::uuid, 'Eggs')
        `;
      },
      measure: async (f) => ({
        lists: await count(sql`
          SELECT count(*)::int AS n FROM shopping_lists
          WHERE budget_id = ${f.budgetId}::uuid
        `),
        items: await count(sql`
          SELECT count(*)::int AS n FROM shopping_list_items
          WHERE budget_id = ${f.budgetId}::uuid
        `),
      }),
    },
    recipes: {
      owns: ['recipes', 'recipe_ingredients', 'recipe_images'],
      seed: async (f) => {
        const [recipe] = await sql<[{ id: string }]>`
          INSERT INTO recipes (budget_id, title)
          VALUES (${f.budgetId}::uuid, 'Pancakes')
          RETURNING id
        `;
        await sql`
          INSERT INTO recipe_ingredients (recipe_id, budget_id, name)
          VALUES (${recipe.id}::uuid, ${f.budgetId}::uuid, 'Flour')
        `;
      },
      measure: async (f) => ({
        recipes: await count(sql`
          SELECT count(*)::int AS n FROM recipes
          WHERE budget_id = ${f.budgetId}::uuid
        `),
        ingredients: await count(sql`
          SELECT count(*)::int AS n FROM recipe_ingredients
          WHERE budget_id = ${f.budgetId}::uuid
        `),
      }),
    },
    sharing: {
      owns: ['budget_access', 'public_budget_users'],
      seed: async (f) => {
        for (const [to, permission] of [
          [editor, 'edit'],
          [invitee, 'view'],
        ] as const) {
          const res = await call(
            owner,
            'POST',
            `/api/budgets/${f.budgetId}/share`,
            {
              email: to.email,
              permission,
            },
          );
          expect(res.status).toBe(201);
        }
        expect(await acceptBudgetInvite(editor, f.budgetId)).toBe(true);
        await sql`
          INSERT INTO public_budget_users (budget_id, user_id)
          VALUES (${f.budgetId}::uuid, ${inviteePg}::uuid)
        `;
      },
      measure: async (f) => ({
        sharedAccess: await count(sql`
          SELECT count(*)::int AS n FROM budget_access
          WHERE budget_id = ${f.budgetId}::uuid
            AND accepted_at IS NOT NULL AND permission <> 'owner'
        `),
        pendingInvitations: await count(sql`
          SELECT count(*)::int AS n FROM budget_access
          WHERE budget_id = ${f.budgetId}::uuid AND accepted_at IS NULL
        `),
        publicFollowers: await count(sql`
          SELECT count(*)::int AS n FROM public_budget_users
          WHERE budget_id = ${f.budgetId}::uuid
        `),
      }),
    },
    notifications: {
      // No foreign key: notifications name their budget inside `data`, and
      // migration 155's trigger removes them (R010).
      owns: [],
      seed: async (f) => {
        await sql`
          INSERT INTO notifications (user_id, type, data)
          VALUES (${editorPg}::uuid, 'user_left',
                  ${sql.json({ budgetId: f.budgetId, budgetName: 'Probe' })})
        `;
      },
      // Counts every user's rows, so the invitee's budget_invite from the
      // sharing seed is included.
      measure: async (f) => ({
        notifications: await count(sql`
          SELECT count(*)::int AS n FROM notifications
          WHERE user_id = ANY(${[ownerPg, editorPg, inviteePg]}::uuid[])
            AND fn_notification_references_budget(type, data, ${f.budgetId}::uuid)
        `),
      }),
    },
  } satisfies Record<BudgetDeletionRemovesKey, Probe>;

  const KEEPS_PROBES = {
    bankConnections: {
      // Reaches budgets only through accounts (plaid_accounts.budget_account_id
      // is ON DELETE SET NULL); no table of its own references budgets.
      owns: [],
      seed: async (f) => {
        const [item] = await sql<[{ id: string }]>`
          INSERT INTO plaid_items (user_id, access_token, item_id,
                                   institution_id, institution_name, status)
          VALUES (${ownerPg}::uuid, 'encrypted-fake-token',
                  ${`r002-item-${randomUUID()}`}, 'ins_test', 'Test Bank', 'active')
          RETURNING id
        `;
        createdPlaidItems.push(item.id);
        f.plaidItemId = item.id;
        const [account] = await sql<[{ id: string }]>`
          INSERT INTO plaid_accounts (plaid_item_id, account_id, name, type,
                                      subtype, budget_account_id)
          VALUES (${item.id}::uuid, ${`r002-acct-${randomUUID()}`},
                  'Test Checking', 'depository', 'checking',
                  ${need(f.accountId, 'account')}::uuid)
          RETURNING id
        `;
        f.plaidAccountId = account.id;
      },
      measure: async (f) => ({
        connections: await count(sql`
          SELECT count(*)::int AS n FROM plaid_items
          WHERE id = ${need(f.plaidItemId, 'plaid item')}::uuid
        `),
        bankAccounts: await count(sql`
          SELECT count(*)::int AS n FROM plaid_accounts
          WHERE id = ${need(f.plaidAccountId, 'plaid account')}::uuid
        `),
        linkedToThisBudget: await count(sql`
          SELECT count(*)::int AS n FROM plaid_accounts
          WHERE id = ${need(f.plaidAccountId, 'plaid account')}::uuid
            AND budget_account_id IS NOT NULL
        `),
      }),
      assertKept: async (f, before, after) => {
        expect(before).toEqual({
          connections: 1,
          bankAccounts: 1,
          linkedToThisBudget: 1,
        });
        expect(after).toEqual({
          connections: 1,
          bankAccounts: 1,
          linkedToThisBudget: 0,
        });
        const [row] = await sql<[{ budget_account_id: string | null }]>`
          SELECT budget_account_id FROM plaid_accounts
          WHERE id = ${need(f.plaidAccountId, 'plaid account')}::uuid
        `;
        expect(row.budget_account_id).toBeNull();
      },
    },
  } satisfies Record<BudgetDeletionKeepsKey, KeepsProbe>;

  const removesKeys = BUDGET_DELETION_REMOVES.map((g) => g.key);
  const keepsKeys = BUDGET_DELETION_KEEPS.map((g) => g.key);

  async function createSeededBudget(nm: string): Promise<Fixture> {
    const res = await call<{ id: string }>(owner, 'POST', '/api/budgets', {
      nm,
    });
    expect(res.status).toBe(201);
    createdBudgets.push(res.data.id);
    const fixture: Fixture = { budgetId: res.data.id };
    for (const key of removesKeys) await REMOVES_PROBES[key].seed(fixture);
    for (const key of keepsKeys) await KEEPS_PROBES[key].seed(fixture);
    return fixture;
  }

  async function measureAll(f: Fixture) {
    const removes: Record<string, Counts> = {};
    for (const key of removesKeys) {
      removes[key] = await REMOVES_PROBES[key].measure(f);
    }
    const keeps: Record<string, Counts> = {};
    for (const key of keepsKeys) {
      keeps[key] = await KEEPS_PROBES[key].measure(f);
    }
    return { removes, keeps };
  }

  beforeAll(async () => {
    const stamp = Date.now();
    [owner, editor, invitee] = await Promise.all(
      ['owner', 'editor', 'invitee'].map((role) =>
        createTestUser({
          email: `r002-${role}-${stamp}@test.com`,
          displayName: `R002 ${role}`,
        }),
      ),
    );
    // A first request creates each Postgres user row (sharing by email
    // resolves the recipient through it).
    for (const user of [owner, editor, invitee]) {
      expect((await call(user, 'GET', '/api/budgets')).status).toBe(200);
    }
    ownerPg = (await db.getUserRowByEmail(owner.email))!.id;
    editorPg = (await db.getUserRowByEmail(editor.email))!.id;
    inviteePg = (await db.getUserRowByEmail(invitee.email))!.id;
    await db.grantPremiumByFirebaseUid(owner.uid);
    await sql`DELETE FROM budget_creation_log WHERE user_id = ${ownerPg}::uuid`;
  });

  afterAll(async () => {
    await sql`DELETE FROM budgets WHERE id = ANY(${createdBudgets}::uuid[])`;
    await sql`DELETE FROM plaid_items WHERE id = ANY(${createdPlaidItems}::uuid[])`;
    if (queuedImagePaths.length > 0) {
      await sql`
        DELETE FROM pending_storage_deletions
        WHERE object_path = ANY(${queuedImagePaths})
      `;
    }
    await sql`
      DELETE FROM notifications
      WHERE user_id = ANY(${[ownerPg, editorPg, inviteePg]}::uuid[])
    `;
    await sql`DELETE FROM budget_creation_log WHERE user_id = ${ownerPg}::uuid`;
    await cleanupTestUsers([owner, editor, invitee]);
  });

  it('removes every listed group, keeps bank connections, and touches no other budget', async () => {
    const target = await createSeededBudget('R002 Target');
    const control = await createSeededBudget('R002 Control');

    const before = await measureAll(target);
    const controlBefore = await measureAll(control);
    // Every seeded part is present before the delete, or the probe proves
    // nothing when it later reads 0.
    for (const key of removesKeys) {
      for (const [part, n] of Object.entries(before.removes[key])) {
        expect({ key, part, n: n > 0 }).toEqual({ key, part, n: true });
      }
    }

    const res = await call(owner, 'DELETE', `/api/budgets/${target.budgetId}`);
    expect(res.status).toBe(200);
    const [budgetRow] = await sql`
      SELECT 1 FROM budgets WHERE id = ${target.budgetId}::uuid
    `;
    expect(budgetRow).toBeUndefined();

    const after = await measureAll(target);
    for (const key of removesKeys) {
      const zeroed = Object.fromEntries(
        Object.keys(before.removes[key]).map((part) => [part, 0]),
      );
      expect({ key, counts: after.removes[key] }).toEqual({
        key,
        counts: zeroed,
      });
    }
    for (const key of keepsKeys) {
      await KEEPS_PROBES[key].assertKept(
        target,
        before.keeps[key],
        after.keeps[key],
      );
    }

    // "Images": the receipt's stored image is queued for Storage deletion
    // in the same transaction (the rows above are only its metadata).
    const queued = await sql<Array<{ object_path: string }>>`
      SELECT object_path FROM pending_storage_deletions
      WHERE object_path LIKE ${`%${need(target.receiptId, 'receipt')}%`}
    `;
    queuedImagePaths.push(...queued.map((q) => q.object_path));
    expect(queued.length).toBeGreaterThan(0);

    // The control budget, seeded identically, is untouched.
    expect(await measureAll(control)).toEqual(controlBefore);
  });

  it('classifies every table that references budgets exactly once', async () => {
    const rows = await sql<Array<{ table_name: string }>>`
      SELECT DISTINCT c.conrelid::regclass::text AS table_name
      FROM pg_constraint c
      WHERE c.contype = 'f'
        AND c.confrelid = 'budgets'::regclass
        AND c.conparentid = 0
      ORDER BY 1
    `;
    const referencing = rows.map((r) => r.table_name);
    // A lookup that finds nothing must fail, not pass vacuously.
    expect(referencing).toContain('accounts');

    const owners = new Map<string, string[]>();
    const claim = (table: string, by: string) =>
      owners.set(table, [...(owners.get(table) ?? []), by]);
    for (const key of removesKeys) {
      for (const t of REMOVES_PROBES[key].owns) claim(t, `removes:${key}`);
    }
    for (const key of keepsKeys) {
      for (const t of KEEPS_PROBES[key].owns) claim(t, `keeps:${key}`);
    }
    for (const [t, reason] of Object.entries(INTERNAL_NOT_SHOWN)) {
      expect(reason.length).toBeGreaterThan(10);
      claim(t, 'internal');
    }

    const unclassified = referencing.filter((t) => !owners.has(t));
    expect({ unclassified }).toEqual({ unclassified: [] });
    const claimedTwice = [...owners].filter(([, by]) => by.length > 1);
    expect({ claimedTwice }).toEqual({ claimedTwice: [] });
    // A classification for a table that no longer references budgets is
    // stale and would hide a real gap.
    const stale = [...owners.keys()].filter((t) => !referencing.includes(t));
    expect({ stale }).toEqual({ stale: [] });
  });
});
