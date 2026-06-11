/**
 * Migration 071 integration tests: budget-scoped integrity triggers,
 * hardened same-budget insert validation, and fn_search_history.
 *
 * The 010/045 trigger statements were rewritten with budget_id quals for
 * partition pruning (findings D-H1/D-H2/D-M4), which is only safe because
 * 071 also hardens the BEFORE INSERT validators to enforce same-budget
 * references (closing the POST /changes cross-budget hole). These tests
 * exercise the real triggers via direct SQL, including the cross-budget
 * isolation cases that would corrupt silently if the scoping were wrong.
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';

describe('Migration 071: scoped triggers + hardened validators', () => {
  let userId: string;
  // Two budgets owned by the same user: the cross-budget isolation cases
  // delete in A and assert B untouched.
  let budgetA: string;
  let budgetB: string;
  let accountA: string;
  let accountA2: string; // transfer target in A
  let accountB: string;
  let categoryA: string;
  let categoryB: string;
  let itemA: string;
  let itemB: string;

  async function insertBudgetGraph(suffix: string) {
    const budgetId = randomUUID();
    await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, ${'Trigger Test ' + suffix}, 'USD')`;
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${budgetId}, ${userId}, 'trigger-test@example.com', 'owner', NOW())
    `;
    const accountId = randomUUID();
    await sql`INSERT INTO accounts (id, budget_id, name, balance, sort_order) VALUES (${accountId}, ${budgetId}, ${'Checking ' + suffix}, 50000, 0)`;
    const categoryId = randomUUID();
    await sql`INSERT INTO categories (id, budget_id, name, type, sort_order) VALUES (${categoryId}, ${budgetId}, ${'Cat ' + suffix}, 'E', 0)`;
    const itemId = randomUUID();
    await sql`
      INSERT INTO items (id, budget_id, account_id, category_id, name, sort_order)
      VALUES (${itemId}, ${budgetId}, ${accountId}, ${categoryId}, ${'Item ' + suffix}, 0)
    `;
    return { budgetId, accountId, categoryId, itemId };
  }

  function insertChange(opts: {
    budgetId: string;
    itemId: string;
    accountId?: string | null;
    categoryId?: string | null;
    transferToAccountId?: string | null;
    inHistory?: boolean;
  }) {
    const id = randomUUID();
    return sql`
      INSERT INTO item_event_changes (id, budget_id, item_id, position, account_id, category_id, transfer_to_account_id, in_history)
      VALUES (${id}, ${opts.budgetId}, ${opts.itemId}, 0, ${opts.accountId ?? null}, ${opts.categoryId ?? null}, ${opts.transferToAccountId ?? null}, ${opts.inHistory ?? false})
    `.then(() => id);
  }

  function insertHistory(opts: {
    budgetId: string;
    itemId: string;
    accountId?: string | null;
    categoryId?: string | null;
    transferToAccountId?: string | null;
    changeId?: string | null;
    name?: string;
    amount?: number;
  }) {
    const id = randomUUID();
    const name = opts.name ?? 'Resolved entry';
    const amount = opts.amount ?? 1234;
    // search_text is app-maintained (createHistoryEntry); mirror its shape so
    // the fn_search_history assertions exercise both the tsvector and ILIKE arms.
    const searchText = `${name} $${(amount / 100).toFixed(2)}`;
    return sql`
      INSERT INTO history (id, budget_id, item_id, position, status, due_date, name, amount, account_id, category_id, transfer_to_account_id, change_id, search_text)
      VALUES (${id}, ${opts.budgetId}, ${opts.itemId}, 0, 'R', '2026-06-01', ${name}, ${amount}, ${opts.accountId ?? null}, ${opts.categoryId ?? null}, ${opts.transferToAccountId ?? null}, ${opts.changeId ?? null}, ${searchText})
    `.then(() => id);
  }

  beforeAll(async () => {
    userId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${userId}, ${`firebase_${userId}`}, 'trigger-test@example.com')
    `;
    const a = await insertBudgetGraph('A');
    budgetA = a.budgetId;
    accountA = a.accountId;
    categoryA = a.categoryId;
    itemA = a.itemId;
    accountA2 = randomUUID();
    await sql`INSERT INTO accounts (id, budget_id, name, balance, sort_order) VALUES (${accountA2}, ${budgetA}, 'Savings A', 0, 1)`;
    const b = await insertBudgetGraph('B');
    budgetB = b.budgetId;
    accountB = b.accountId;
    categoryB = b.categoryId;
    itemB = b.itemId;
  });

  afterAll(async () => {
    await sql`DELETE FROM budgets WHERE id IN (${budgetA}, ${budgetB})`;
    await sql`DELETE FROM users WHERE id = ${userId}`;
    await sql.end({ timeout: 5 });
  });

  describe('hardened insert validators (same-budget enforcement)', () => {
    test('rejects a change referencing an account in another budget', async () => {
      await expect(
        insertChange({ budgetId: budgetA, itemId: itemA, accountId: accountB }),
      ).rejects.toThrow(/does not exist in budget/);
    });

    test('rejects a change referencing a category in another budget', async () => {
      await expect(
        insertChange({
          budgetId: budgetA,
          itemId: itemA,
          categoryId: categoryB,
        }),
      ).rejects.toThrow(/does not exist in budget/);
    });

    test('rejects a change referencing an item in another budget', async () => {
      await expect(
        insertChange({ budgetId: budgetA, itemId: itemB }),
      ).rejects.toThrow(/does not exist in budget/);
    });

    test('rejects history whose change_id belongs to another budget', async () => {
      const changeB = await insertChange({ budgetId: budgetB, itemId: itemB });
      await expect(
        insertHistory({ budgetId: budgetA, itemId: itemA, changeId: changeB }),
      ).rejects.toThrow(/does not exist in budget/);
      await sql`DELETE FROM item_event_changes WHERE id = ${changeB} AND budget_id = ${budgetB}`;
    });

    test('rejects a transaction whose history_id belongs to another budget', async () => {
      const historyB = await insertHistory({
        budgetId: budgetB,
        itemId: itemB,
      });
      // postgres.js queries are lazy custom thenables; wrap in an async IIFE
      // so expect().rejects actually executes the statement.
      await expect(
        (async () => {
          await sql`
            INSERT INTO transactions (id, budget_id, item_id, position, amount, date, history_id, in_history)
            VALUES (${randomUUID()}, ${budgetA}, ${itemA}, 0, 100, '2026-06-01', ${historyB}, true)
          `;
        })(),
      ).rejects.toThrow(/does not exist in budget/);
      await sql`DELETE FROM history WHERE id = ${historyB} AND budget_id = ${budgetB}`;
    });

    test('accepts same-budget references (regression guard)', async () => {
      const changeA = await insertChange({
        budgetId: budgetA,
        itemId: itemA,
        accountId: accountA,
        categoryId: categoryA,
      });
      const historyA = await insertHistory({
        budgetId: budgetA,
        itemId: itemA,
        accountId: accountA,
        categoryId: categoryA,
        changeId: changeA,
      });
      const [row] = await sql`
        SELECT account_id FROM history WHERE id = ${historyA} AND budget_id = ${budgetA}
      `;
      expect(row.account_id).toBe(accountA);
      await sql`DELETE FROM history WHERE id = ${historyA} AND budget_id = ${budgetA}`;
      await sql`DELETE FROM item_event_changes WHERE id = ${changeA} AND budget_id = ${budgetA}`;
    });
  });

  describe('account delete trigger (scoped SET NULL, D-H2)', () => {
    test('nulls history and change references in the same budget; other budget untouched', async () => {
      const doomedAccount = randomUUID();
      await sql`INSERT INTO accounts (id, budget_id, name, balance, sort_order) VALUES (${doomedAccount}, ${budgetA}, 'Doomed A', 0, 2)`;

      const histA = await insertHistory({
        budgetId: budgetA,
        itemId: itemA,
        accountId: doomedAccount,
      });
      const histTransfer = await insertHistory({
        budgetId: budgetA,
        itemId: itemA,
        accountId: accountA,
        transferToAccountId: doomedAccount,
      });
      const changeActive = await insertChange({
        budgetId: budgetA,
        itemId: itemA,
        accountId: doomedAccount,
      });
      const changeArchived = await insertChange({
        budgetId: budgetA,
        itemId: itemA,
        accountId: doomedAccount,
        inHistory: true,
      });
      // Bystander rows in budget B referencing B's own account.
      const histB = await insertHistory({
        budgetId: budgetB,
        itemId: itemB,
        accountId: accountB,
      });

      await sql`DELETE FROM accounts WHERE id = ${doomedAccount}`;

      const [h1] =
        await sql`SELECT account_id FROM history WHERE id = ${histA} AND budget_id = ${budgetA}`;
      expect(h1.account_id).toBeNull();
      const [h2] =
        await sql`SELECT transfer_to_account_id FROM history WHERE id = ${histTransfer} AND budget_id = ${budgetA}`;
      expect(h2.transfer_to_account_id).toBeNull();
      const [c1] =
        await sql`SELECT account_id FROM item_event_changes WHERE id = ${changeActive} AND budget_id = ${budgetA}`;
      expect(c1.account_id).toBeNull();
      const [c2] =
        await sql`SELECT account_id FROM item_event_changes WHERE id = ${changeArchived} AND budget_id = ${budgetA}`;
      expect(c2.account_id).toBeNull();
      // Budget B untouched.
      const [hB] =
        await sql`SELECT account_id FROM history WHERE id = ${histB} AND budget_id = ${budgetB}`;
      expect(hB.account_id).toBe(accountB);

      await sql`DELETE FROM history WHERE id IN (${histA}, ${histTransfer}) AND budget_id = ${budgetA}`;
      await sql`DELETE FROM history WHERE id = ${histB} AND budget_id = ${budgetB}`;
      await sql`DELETE FROM item_event_changes WHERE id IN (${changeActive}, ${changeArchived}) AND budget_id = ${budgetA}`;
    });
  });

  describe('category delete trigger (scoped SET NULL, D-H2)', () => {
    test('nulls references in the same budget; other budget untouched', async () => {
      const doomedCategory = randomUUID();
      await sql`INSERT INTO categories (id, budget_id, name, type, sort_order) VALUES (${doomedCategory}, ${budgetA}, 'Doomed Cat', 'E', 1)`;

      const histA = await insertHistory({
        budgetId: budgetA,
        itemId: itemA,
        categoryId: doomedCategory,
      });
      const changeA = await insertChange({
        budgetId: budgetA,
        itemId: itemA,
        categoryId: doomedCategory,
      });
      const histB = await insertHistory({
        budgetId: budgetB,
        itemId: itemB,
        categoryId: categoryB,
      });

      await sql`DELETE FROM categories WHERE id = ${doomedCategory}`;

      const [h] =
        await sql`SELECT category_id FROM history WHERE id = ${histA} AND budget_id = ${budgetA}`;
      expect(h.category_id).toBeNull();
      const [c] =
        await sql`SELECT category_id FROM item_event_changes WHERE id = ${changeA} AND budget_id = ${budgetA}`;
      expect(c.category_id).toBeNull();
      const [hB] =
        await sql`SELECT category_id FROM history WHERE id = ${histB} AND budget_id = ${budgetB}`;
      expect(hB.category_id).toBe(categoryB);

      await sql`DELETE FROM history WHERE id = ${histA} AND budget_id = ${budgetA}`;
      await sql`DELETE FROM history WHERE id = ${histB} AND budget_id = ${budgetB}`;
      await sql`DELETE FROM item_event_changes WHERE id = ${changeA} AND budget_id = ${budgetA}`;
    });
  });

  describe('history delete trigger (scoped transaction cascade, D-H1)', () => {
    test("deletes the history row's transactions, same budget only", async () => {
      const hist = await insertHistory({ budgetId: budgetA, itemId: itemA });
      const txId = randomUUID();
      await sql`
        INSERT INTO transactions (id, budget_id, item_id, position, amount, date, history_id, in_history)
        VALUES (${txId}, ${budgetA}, ${itemA}, 0, 500, '2026-06-01', ${hist}, true)
      `;

      await sql`DELETE FROM history WHERE id = ${hist} AND budget_id = ${budgetA}`;

      const rows =
        await sql`SELECT id FROM transactions WHERE id = ${txId} AND budget_id = ${budgetA}`;
      expect(rows.length).toBe(0);
    });
  });

  describe('item delete (045 semantics preserved post-FK-drop)', () => {
    test('history preserved with null item_id, changes detached, transactions gone', async () => {
      const doomedItem = randomUUID();
      await sql`
        INSERT INTO items (id, budget_id, account_id, category_id, name, sort_order)
        VALUES (${doomedItem}, ${budgetA}, ${accountA}, ${categoryA}, 'Doomed Item', 1)
      `;
      const hist = await insertHistory({
        budgetId: budgetA,
        itemId: doomedItem,
      });
      const changeActive = await insertChange({
        budgetId: budgetA,
        itemId: doomedItem,
      });
      const changeArchived = await insertChange({
        budgetId: budgetA,
        itemId: doomedItem,
        inHistory: true,
      });
      const txId = randomUUID();
      await sql`
        INSERT INTO transactions (id, budget_id, item_id, position, amount, date, in_history)
        VALUES (${txId}, ${budgetA}, ${doomedItem}, 0, 100, '2026-06-01', false)
      `;

      await sql`DELETE FROM items WHERE id = ${doomedItem}`;

      const [h] =
        await sql`SELECT item_id FROM history WHERE id = ${hist} AND budget_id = ${budgetA}`;
      expect(h.item_id).toBeNull(); // preserved, detached (045 semantics)
      const [cA] =
        await sql`SELECT item_id FROM item_event_changes WHERE id = ${changeActive} AND budget_id = ${budgetA}`;
      expect(cA.item_id).toBeNull(); // NOT cascade-deleted (fk_changes_active_item dropped)
      const [cArch] =
        await sql`SELECT item_id FROM item_event_changes WHERE id = ${changeArchived} AND budget_id = ${budgetA}`;
      expect(cArch.item_id).toBeNull();
      const txs =
        await sql`SELECT id FROM transactions WHERE id = ${txId} AND budget_id = ${budgetA}`;
      expect(txs.length).toBe(0); // transactions ARE deleted

      await sql`DELETE FROM history WHERE id = ${hist} AND budget_id = ${budgetA}`;
      await sql`DELETE FROM item_event_changes WHERE id IN (${changeActive}, ${changeArchived}) AND budget_id = ${budgetA}`;
    });
  });

  describe('fn_search_history (pruned change join, D-M1/D-M3)', () => {
    test('returns chg_* fields for a history row with an archived change, identical semantics', async () => {
      const change = await insertChange({
        budgetId: budgetA,
        itemId: itemA,
        inHistory: true,
      });
      const hist = await insertHistory({
        budgetId: budgetA,
        itemId: itemA,
        changeId: change,
        name: 'Searchable Grocery Run',
        amount: 5000,
      });

      const byText = await sql`
        SELECT id, chg_id FROM fn_search_history(${userId}, ${budgetA}, 'Searchable Grocery')
      `;
      expect(byText.length).toBe(1);
      expect(byText[0].id).toBe(hist);
      expect(byText[0].chg_id).toBe(change);

      // The $-prefixed amount form exercises the ILIKE arm.
      const byAmount = await sql`
        SELECT id FROM fn_search_history(${userId}, ${budgetA}, '$50')
      `;
      expect(byAmount.map((r) => r.id)).toContain(hist);

      await sql`DELETE FROM history WHERE id = ${hist} AND budget_id = ${budgetA}`;
      await sql`DELETE FROM item_event_changes WHERE id = ${change} AND budget_id = ${budgetA}`;
    });
  });
});
