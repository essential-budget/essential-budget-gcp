/**
 * RLS matrix for BudgetRepository.getAssignableMembers (plan slice 7.1b, D12
 * model C: anyone-assigns-anyone). The endpoint exposes a new collaborator
 * roster gated on budget EDIT access via an ATOMIC budget_access clause embedded
 * in the query (D12 guardrail 2). This test proves the boundary against real
 * Postgres: an outsider and a read-only viewer get an EMPTY roster (no leak),
 * while an editor and the owner get the full accepted-member list; the display
 * label is the public username when set, else the email (guardrail 3); and
 * pending/rejected invites are not assignable.
 *
 * DB-direct (real Postgres), matching the recipe-rls / shopping-list-rls tests.
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createBudgetRepository } from '../src/repositories/budget.repository';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let ownerId: string;
let editorId: string;
let viewerId: string;
let outsiderId: string;
let pendingId: string;
let budgetId: string;
let otherBudgetId: string;

const repo = (uid: string) =>
  createBudgetRepository({ firebaseUid: FIREBASE_UID(uid) });

const email = (label: string) => `assignable-${label}-${RUN_ID}@example.com`;

async function makeUser(label: string, username?: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email, username)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${email(label)}, ${username ?? null})
  `;
  return id;
}

beforeAll(async () => {
  // owner has a public username (label should prefer it); editor/viewer fall
  // back to email; pending is an unaccepted invite (must be excluded).
  // username constraint chk_users_username_format: alphanumeric + interior
  // hyphens, 3-30 chars (no underscores), so use a hyphen, not `_`.
  ownerId = await makeUser('owner', `chef-${RUN_ID}`);
  editorId = await makeUser('editor');
  viewerId = await makeUser('viewer');
  outsiderId = await makeUser('outsider');
  pendingId = await makeUser('pending');
  budgetId = randomUUID();
  otherBudgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Assign RLS', 'USD')`;
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${otherBudgetId}, 'Assign RLS Other', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${budgetId}, ${ownerId}, ${email('owner')}, 'owner', NOW()),
      (${budgetId}, ${editorId}, ${email('editor')}, 'edit', NOW()),
      (${budgetId}, ${viewerId}, ${email('viewer')}, 'view', NOW()),
      (${budgetId}, ${pendingId}, ${email('pending')}, 'edit', NULL),
      (${otherBudgetId}, ${outsiderId}, ${email('outsider')}, 'owner', NOW())
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id IN (${budgetId}, ${otherBudgetId})`;
  await sql`DELETE FROM users WHERE id IN (${ownerId}, ${editorId}, ${viewerId}, ${outsiderId}, ${pendingId})`;
});

describe('getAssignableMembers RLS (edit-gated, atomic budget_access)', () => {
  test('outsider (non-member) gets an empty roster', async () => {
    expect(
      await repo(outsiderId).getAssignableMembers(budgetId, outsiderId),
    ).toEqual([]);
  });

  test('read-only viewer gets an empty roster (assignment is an edit capability)', async () => {
    expect(
      await repo(viewerId).getAssignableMembers(budgetId, viewerId),
    ).toEqual([]);
  });

  test('an editor gets the full accepted-member roster', async () => {
    const members = await repo(editorId).getAssignableMembers(
      budgetId,
      editorId,
    );
    const ids = members.map((m) => m.pgUserId).sort();
    expect(ids).toEqual([editorId, ownerId, viewerId].sort());
    // The unaccepted invite is NOT assignable.
    expect(ids).not.toContain(pendingId);
  });

  test('the owner gets the full roster; label prefers username, else email', async () => {
    const members = await repo(ownerId).getAssignableMembers(budgetId, ownerId);
    const byId = new Map(members.map((m) => [m.pgUserId, m.label]));
    // owner has a public username -> label is the username
    expect(byId.get(ownerId)).toBe(`chef-${RUN_ID}`);
    // editor/viewer have no username -> label falls back to email
    expect(byId.get(editorId)).toBe(email('editor'));
    expect(byId.get(viewerId)).toBe(email('viewer'));
  });

  test('cross-budget: passing another budget id you do not edit yields an empty roster', async () => {
    // outsider owns otherBudgetId but has no access to budgetId: even though the
    // caller is a real editor elsewhere, the atomic clause is keyed to THIS
    // budget, so the roster for budgetId is empty for them.
    expect(
      await repo(outsiderId).getAssignableMembers(budgetId, outsiderId),
    ).toEqual([]);
    // ...and the editor cannot read the OTHER budget's roster.
    expect(
      await repo(editorId).getAssignableMembers(otherBudgetId, editorId),
    ).toEqual([]);
  });
});
