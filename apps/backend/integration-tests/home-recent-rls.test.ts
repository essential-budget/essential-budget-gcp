/**
 * Cross-budget RLS for the home "Recent" aggregate endpoints -
 * listRecentAcrossBudgets() on the receipt / recipe / shopping-list repos.
 *
 * These endpoints have NO :budgetId to gate on (requireBudgetAccess cannot run):
 * the ONLY access control is the budget_access join inside each repository query.
 * A copy-paste slip would silently leak one user's receipts / recipes / lists to
 * another. So we prove, DB-direct against real Postgres, that a user sees items
 * ONLY from budgets they can access, aggregated across several of them, that a
 * 'view' share is enough to read, that a non-member is fully excluded, and that
 * archived (recipes / lists) and held (receipts) rows are filtered out.
 *
 * DB-direct (real Postgres, no HTTP/emulator), matching shopping-list-rls.
 */

import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  spyOn,
} from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { createRecipeRepository } from '../src/repositories/recipe.repository';
import { createShoppingListRepository } from '../src/repositories/shopping-list.repository';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);
const EMAIL = (label: string) => `home-rls-${label}-${RUN_ID}@example.com`;

let userA: string;
let userB: string;
let budgetA1: string; // userA owner
let budgetA2: string; // userA owner (aggregate: a second accessible budget)
let budgetV: string; // userB owner, shared to userA as 'view'
let budgetB: string; // userB owner, userA has NO access
let publishSpy: ReturnType<typeof spyOn>;

const receiptRepo = (uid: string) =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(uid) });
const recipeRepo = (uid: string) =>
  createRecipeRepository({ firebaseUid: FIREBASE_UID(uid) });
const listRepo = (uid: string) =>
  createShoppingListRepository({ firebaseUid: FIREBASE_UID(uid) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${EMAIL(label)})
  `;
  return id;
}

async function seedReceipt(
  budgetId: string,
  merchant: string,
  parseStatus = 'C',
): Promise<string> {
  const id = randomUUID();
  // A completed ('C') receipt must satisfy receipts_parsed_fields_check
  // (receipt_date + total_amount + fingerprint present); fingerprint is unique.
  const fingerprint = randomUUID().replace(/-/g, '');
  await sql`
    INSERT INTO receipts
      (id, budget_id, receipt_date, merchant_raw, merchant_normalized,
       subtotal_amount, total_amount, parse_status, fingerprint)
    VALUES
      (${id}, ${budgetId}, '2026-07-01', ${merchant}, ${merchant.toUpperCase()},
       1000, 1100, ${parseStatus}, ${fingerprint})
  `;
  return id;
}

beforeAll(async () => {
  userA = await makeUser('a');
  userB = await makeUser('b');
  budgetA1 = randomUUID();
  budgetA2 = randomUUID();
  budgetV = randomUUID();
  budgetB = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES
      (${budgetA1}, 'A-One', 'USD'),
      (${budgetA2}, 'A-Two', 'USD'),
      (${budgetV}, 'Shared-View', 'USD'),
      (${budgetB}, 'B-Only', 'USD')
  `;
  await sql`
    INSERT INTO budget_access
      (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${budgetA1}, ${userA}, ${EMAIL('a')}, 'owner', NOW()),
      (${budgetA2}, ${userA}, ${EMAIL('a')}, 'owner', NOW()),
      (${budgetV}, ${userB}, ${EMAIL('b')}, 'owner', NOW()),
      (${budgetV}, ${userA}, ${EMAIL('a')}, 'view', NOW()),
      (${budgetB}, ${userB}, ${EMAIL('b')}, 'owner', NOW())
  `;
});

afterAll(async () => {
  // Cascade deletes budget_access + receipts/recipes/lists in these budgets.
  await sql`DELETE FROM budgets WHERE id IN (${budgetA1}, ${budgetA2}, ${budgetV}, ${budgetB})`;
  await sql`DELETE FROM users WHERE id IN (${userA}, ${userB})`;
});

beforeEach(() => {
  // createRecipe / createList publish SSE events; keep Redis out of the test.
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
});
afterEach(() => {
  publishSpy.mockRestore();
});

describe('listRecentAcrossBudgets - cross-budget RLS', () => {
  test('receipts: aggregate across accessible budgets; exclude inaccessible + held', async () => {
    const rA1 = await seedReceipt(budgetA1, 'Walmart');
    const rA2 = await seedReceipt(budgetA2, 'Costco');
    const rV = await seedReceipt(budgetV, 'Target');
    const rHeld = await seedReceipt(budgetA1, 'HeldDupe', 'H');
    const rB = await seedReceipt(budgetB, 'SecretShop');

    const items = await receiptRepo(userA).listRecentAcrossBudgets(userA, 50);
    const ids = items.map((i) => i.id);

    expect(ids).toContain(rA1);
    expect(ids).toContain(rA2); // aggregated from a second budget
    expect(ids).toContain(rV); // a 'view' share is enough to read
    expect(ids).not.toContain(rHeld); // parse_status 'H' filtered out
    expect(ids).not.toContain(rB); // no access to budgetB

    expect(items.find((i) => i.id === rA1)?.budgetName).toBe('A-One');
    expect(items.find((i) => i.id === rV)?.budgetName).toBe('Shared-View');
    expect(items.find((i) => i.id === rA1)?.label).toBe('Walmart');

    // userB must never see userA's private budgets.
    const bIds = (
      await receiptRepo(userB).listRecentAcrossBudgets(userB, 50)
    ).map((i) => i.id);
    expect(bIds).toContain(rB);
    expect(bIds).not.toContain(rA1); // a userA-only budget, never visible to userB
    expect(bIds).toContain(rV); // userB owns budgetV, so it DOES see rV
  });

  test('recipes: aggregate across accessible budgets; exclude inaccessible + archived', async () => {
    const recA1 = await recipeRepo(userA).createRecipe(userA, budgetA1, {
      title: 'Soup',
    });
    const recA2 = await recipeRepo(userA).createRecipe(userA, budgetA2, {
      title: 'Stew',
    });
    const recV = await recipeRepo(userB).createRecipe(userB, budgetV, {
      title: 'Salad',
    });
    const recB = await recipeRepo(userB).createRecipe(userB, budgetB, {
      title: 'SecretSauce',
    });
    const recArchived = await recipeRepo(userA).createRecipe(userA, budgetA1, {
      title: 'OldRecipe',
    });
    await sql`UPDATE recipes SET archived = true WHERE id = ${recArchived!.id}`;

    const ids = (
      await recipeRepo(userA).listRecentAcrossBudgets(userA, 50)
    ).map((i) => i.id);
    expect(ids).toContain(recA1!.id);
    expect(ids).toContain(recA2!.id);
    expect(ids).toContain(recV!.id);
    expect(ids).not.toContain(recArchived!.id); // archived filtered out
    expect(ids).not.toContain(recB!.id); // no access

    const items = await recipeRepo(userA).listRecentAcrossBudgets(userA, 50);
    expect(items.find((i) => i.id === recA1!.id)?.label).toBe('Soup');
    expect(items.find((i) => i.id === recV!.id)?.budgetName).toBe(
      'Shared-View',
    );
  });

  test('shopping lists: aggregate across accessible budgets; exclude inaccessible + archived', async () => {
    const lA1 = await listRepo(userA).createList(userA, budgetA1, {
      nm: 'Groceries',
    });
    const lA2 = await listRepo(userA).createList(userA, budgetA2, {
      nm: 'Hardware',
    });
    const lV = await listRepo(userB).createList(userB, budgetV, {
      nm: 'Party',
    });
    const lB = await listRepo(userB).createList(userB, budgetB, {
      nm: 'SecretList',
    });
    const lArchived = await listRepo(userA).createList(userA, budgetA1, {
      nm: 'Done',
    });
    await sql`UPDATE shopping_lists SET archived = true WHERE id = ${lArchived!.id}`;

    const ids = (await listRepo(userA).listRecentAcrossBudgets(userA, 50)).map(
      (i) => i.id,
    );
    expect(ids).toContain(lA1!.id);
    expect(ids).toContain(lA2!.id);
    expect(ids).toContain(lV!.id);
    expect(ids).not.toContain(lArchived!.id); // archived filtered out
    expect(ids).not.toContain(lB!.id); // no access

    const items = await listRepo(userA).listRecentAcrossBudgets(userA, 50);
    expect(items.find((i) => i.id === lA1!.id)?.label).toBe('Groceries');
  });

  test('limit is respected (and clamped)', async () => {
    await seedReceipt(budgetA1, 'One');
    await seedReceipt(budgetA1, 'Two');
    await seedReceipt(budgetA1, 'Three');
    const two = await receiptRepo(userA).listRecentAcrossBudgets(userA, 2);
    expect(two.length).toBe(2);
    // Clamp: a limit below 1 is raised to 1, never 0/negative.
    const one = await receiptRepo(userA).listRecentAcrossBudgets(userA, 0);
    expect(one.length).toBe(1);
  });
});
