/**
 * Free-scan quota atomicity under concurrency (the #1 TOCTOU fix), against a
 * real DB. The lifetime caps (v2 pricing D1/D3) are enforced by embedded
 * COUNT(*) < limit guards in the receipts INSERT, but the usage ledger row is
 * written by an AFTER INSERT trigger, so under READ COMMITTED a concurrent
 * scan cannot see the other's uncommitted row. The per-user
 * transaction-scoped advisory lock must serialize the count-and-insert so no
 * more than `scanLimit` receipts are ever inserted.
 *
 * Run with: DATABASE_URL=postgresql://localhost:5432/my_eb_app_test bun test \
 *   integration-tests/receipt-quota-concurrency.test.ts
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { randomUUID } from 'crypto';
import { sql } from '../src/db/config';
import { createReceiptRepository } from '../src/repositories/receipt.repository';

const allUserIds: string[] = [];
const allBudgetIds: string[] = [];
let userId: string;
let budgetId: string;

async function makeUser(): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${`fb_${id}`}, ${`quota-${id}@example.com`})
  `;
  allUserIds.push(id);
  return id;
}

async function makeBudget(): Promise<string> {
  const id = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${id}, 'Quota Test', 'USD')`;
  allBudgetIds.push(id);
  return id;
}

beforeEach(async () => {
  userId = await makeUser();
  budgetId = await makeBudget();
  await sql`
    INSERT INTO budget_access
      (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`quota-${userId}@example.com`}, 'owner', NOW())
  `;
});

afterEach(async () => {
  await sql`DELETE FROM receipts WHERE budget_id = ANY(${allBudgetIds}::uuid[])`;
  await sql`DELETE FROM receipt_scan_usage WHERE user_id = ANY(${allUserIds}::uuid[])`;
  await sql`DELETE FROM budget_access WHERE budget_id = ANY(${allBudgetIds}::uuid[])`;
  await sql`DELETE FROM budgets WHERE id = ANY(${allBudgetIds}::uuid[])`;
  await sql`DELETE FROM users WHERE id = ANY(${allUserIds}::uuid[])`;
  allUserIds.length = 0;
  allBudgetIds.length = 0;
});

function repo() {
  return createReceiptRepository({ firebaseUid: `fb_${userId}` });
}

describe('Free-scan quota is atomic under concurrency (TOCTOU)', () => {
  test('exactly `limit` of N concurrent creates succeed at the boundary', async () => {
    const LIMIT = 5;
    const N = 12;
    const quota = {
      scanLimit: LIMIT,
      attemptLimit: LIMIT * 2,
      grantAt: new Date('2026-06-01T00:00:00Z'),
    };

    // Fire N creates for the SAME user concurrently. Without the advisory lock,
    // several would read COUNT < limit before any committed its usage row and
    // over-insert; with it, the guard is serialized.
    const results = await Promise.all(
      Array.from({ length: N }, () =>
        repo().create(userId, budgetId, { createdBy: userId, pst: 'P' }, quota),
      ),
    );

    const succeeded = results.filter((r) => r !== null).length;
    expect(succeeded).toBe(LIMIT);

    const [{ count }] = await sql<{ count: string }[]>`
      SELECT count(*)::text AS count FROM receipt_scan_usage
      WHERE user_id = ${userId}::uuid AND status IN ('P', 'C')
    `;
    expect(Number(count)).toBe(LIMIT);
  });
});
