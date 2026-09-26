#!/usr/bin/env bun

/**
 * Compare Budget first occurrences (R004), against a real database.
 *
 * POST /api/budgets/:budgetId/analyze on the deterministic Plaid path, with
 * synced transactions stored the way the sync stores them since migration
 * 156 (identity columns, identity_captured). The Plaid refresh itself fails
 * on the fake access token and is non-fatal, so the analysis runs on exactly
 * the rows seeded here.
 *
 * Covers the exposure tripwire (another user's Plaid account linked to the
 * same budget, an account linked to another budget, a member without a bank
 * link), the envelopes that must carry no list (file path, hashOnly), the
 * hash moving when a payment lands inside the window, the prefill round trip
 * (a flow saved from a candidate covers it next time), the exclusions, and
 * the truncation flag.
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from 'bun:test';
import {
  createTestUser,
  cleanupTestUsers,
  type TestUser,
} from './utils/test-auth';
import { setUsernameForTestUser, db, redis } from './utils/test-helpers';
import postgres from 'postgres';
import { randomUUID } from 'node:crypto';

const BASE_URL =
  process.env.API_URL ||
  (process.env.TEST_PORT
    ? `http://localhost:${process.env.TEST_PORT}`
    : 'http://localhost:3456');

let sql: ReturnType<typeof postgres>;

function getTestDb(): ReturnType<typeof postgres> {
  if (!sql) {
    const databaseUrl =
      process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_test';
    sql = postgres(databaseUrl, {
      max: 3,
      idle_timeout: 10,
      connect_timeout: 10,
    });
  }
  return sql;
}

interface FirstOccurrence {
  txId: string;
  nm: string;
  bnk?: string;
  act: string;
  amt: number;
  typ: 'I' | 'E';
  date: string;
}

interface AnalyzeBody {
  firstOccurrences?: FirstOccurrence[];
  firstOccurrencesTruncated?: boolean;
  summary: string;
  dataHash?: string;
  analysisPath: string;
}

async function apiCall(options: {
  method: string;
  path: string;
  body?: unknown;
  token: string;
}): Promise<{ status: number; data: unknown }> {
  const response = await fetch(`${BASE_URL}${options.path}`, {
    method: options.method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${options.token}`,
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  return { status: response.status, data: await response.json() };
}

interface Member {
  user: TestUser;
  pgUserId: string;
}

async function createMember(label: string): Promise<Member> {
  const user = await createTestUser({
    email: `test-first-occ-${label}-${randomUUID().slice(0, 8)}@test.com`,
    displayName: `First Occurrence ${label}`,
  });
  await setUsernameForTestUser(user);
  await db.grantPremiumByFirebaseUid(user.uid);
  const pgUserId = await db.getPostgresUserId(user.uid);
  if (!pgUserId) throw new Error(`no Postgres user for ${label}`);
  return { user, pgUserId };
}

/**
 * Analyze as a member. The endpoint allows 5 calls a minute per user; the
 * limiter is not under test here, so each call starts from a clear window.
 */
async function analyze(
  member: Member,
  budgetId: string,
  options: { query?: string; body?: unknown } = {},
): Promise<AnalyzeBody> {
  await redis.clearRateLimits(`analyze:${member.pgUserId}`);
  const response = await apiCall({
    method: 'POST',
    path: `/api/budgets/${budgetId}/analyze${options.query ?? ''}`,
    token: member.user.token,
    body: options.body,
  });
  expect(response.status).toBe(200);
  return response.data as AnalyzeBody;
}

async function createBudget(owner: Member, name: string): Promise<string> {
  const response = await apiCall({
    method: 'POST',
    path: '/api/budgets',
    token: owner.user.token,
    body: { nm: name, cur: 'USD' },
  });
  expect(response.status).toBe(201);
  return (response.data as { id: string }).id;
}

async function createAccount(
  member: Member,
  budgetId: string,
  name: string,
): Promise<string> {
  const response = await apiCall({
    method: 'POST',
    path: `/api/budgets/${budgetId}/accounts`,
    token: member.user.token,
    body: { nm: name, bal: 0, sort: 100 },
  });
  expect(response.status).toBe(201);
  return (response.data as { id: string }).id;
}

/**
 * Link a new Plaid item + account owned by `member` to a new budget account.
 * Returns the plaid_accounts id the transactions are stored under.
 */
async function linkBankAccount(
  member: Member,
  budgetId: string,
  accountName: string,
): Promise<{ plaidAccountId: string; budgetAccountId: string }> {
  const testDb = getTestDb();
  const suffix = randomUUID();
  const [item] = await testDb<Array<{ id: string }>>`
    INSERT INTO plaid_items (user_id, access_token, item_id, institution_id, institution_name, status)
    VALUES (${member.pgUserId}::uuid, 'encrypted-fake-token', ${`item-${suffix}`}, 'ins_test', 'Test Bank', 'active')
    RETURNING id
  `;
  const [plaidAccount] = await testDb<Array<{ id: string }>>`
    INSERT INTO plaid_accounts (plaid_item_id, account_id, name, official_name, type, subtype, mask)
    VALUES (${item.id}::uuid, ${`acct-${suffix}`}, ${accountName}, ${accountName}, 'depository', 'checking', '1234')
    RETURNING id
  `;
  const budgetAccountId = await createAccount(member, budgetId, accountName);
  await testDb`UPDATE accounts SET plaid_account_id = ${plaidAccount.id}::uuid WHERE id = ${budgetAccountId}::uuid`;
  await testDb`UPDATE plaid_accounts SET budget_account_id = ${budgetAccountId}::uuid WHERE id = ${plaidAccount.id}::uuid`;
  await testDb`UPDATE budgets SET plaid_data_present = true WHERE id = ${budgetId}::uuid`;
  return { plaidAccountId: plaidAccount.id, budgetAccountId };
}

async function share(
  budgetId: string,
  member: Member,
  permission: 'edit' | 'view',
): Promise<void> {
  await getTestDb()`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}::uuid, ${member.pgUserId}::uuid, ${member.user.email}, ${permission}, NOW())
  `;
}

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    .toISOString()
    .split('T')[0];
}

interface SeedRow {
  id: string;
  daysAgo: number;
  description: string;
  amount: number;
  merchantName?: string | null;
  counterparties?: Array<{ name: string; type: string }>;
  payee?: string | null;
  categoryPrimary?: string | null;
}

/** Store rows the way the sync writes them since migration 156. */
async function seedTransactions(
  plaidAccountId: string,
  rows: SeedRow[],
): Promise<void> {
  const testDb = getTestDb();
  for (const row of rows) {
    await testDb`
      INSERT INTO plaid_synced_transactions (
        plaid_account_id, plaid_transaction_id, date, description, amount, hash,
        merchant_name, counterparties, payment_payee, payment_payer,
        category_primary, identity_captured
      ) VALUES (
        ${plaidAccountId}::uuid, ${row.id}, ${daysAgo(row.daysAgo)},
        ${row.description}, ${row.amount}, ${`hash-${row.id}`},
        ${row.merchantName === undefined ? row.description : row.merchantName},
        ${testDb.json(row.counterparties ?? [])},
        ${row.payee ?? null}, NULL, ${row.categoryPrimary ?? 'GENERAL_SERVICES'},
        TRUE
      )
    `;
  }
}

function zelleRow(id: string, person: string, days: number): SeedRow {
  return {
    id,
    daysAgo: days,
    description: `Zelle payment to ${person} Conf# ${id}`,
    amount: -45000,
    merchantName: null,
    counterparties: [{ name: 'Zelle', type: 'payment_app' }],
    payee: person,
    categoryPrimary: 'TRANSFER_OUT',
  };
}

const txIds = (body: AnalyzeBody) =>
  (body.firstOccurrences ?? []).map((c) => c.txId).sort();

describe('Compare Budget first occurrences (R004)', () => {
  let owner: Member;
  let partner: Member;
  let viewer: Member;

  beforeAll(async () => {
    owner = await createMember('owner');
    partner = await createMember('partner');
    viewer = await createMember('viewer');
  });

  afterAll(async () => {
    const testDb = getTestDb();
    for (const m of [owner, partner, viewer]) {
      if (m)
        await testDb`DELETE FROM plaid_items WHERE user_id = ${m.pgUserId}::uuid`;
    }
    await redis.close();
    await db.close();
    await testDb.end();
    await cleanupTestUsers([owner?.user, partner?.user, viewer?.user]);
  });

  beforeEach(async () => {
    for (const m of [owner, partner, viewer]) {
      await db.clearBudgetCreationLog(m.user.uid);
    }
  });

  it("lists only the requesting user's own accounts linked to this budget", async () => {
    const budgetId = await createBudget(owner, 'Exposure');
    const otherBudgetId = await createBudget(owner, 'Exposure Other');
    await share(budgetId, partner, 'edit');
    await share(budgetId, viewer, 'edit');

    const own = await linkBankAccount(owner, budgetId, 'Everyday Checking');
    const otherBudget = await linkBankAccount(owner, otherBudgetId, 'Savings');
    const partners = await linkBankAccount(partner, budgetId, 'Partner Card');
    await seedTransactions(own.plaidAccountId, [
      {
        id: 'exp-own',
        daysAgo: 10,
        description: 'Bright Smiles Dental',
        amount: -18500,
      },
    ]);
    await seedTransactions(otherBudget.plaidAccountId, [
      {
        id: 'exp-other-budget',
        daysAgo: 11,
        description: 'Lakeside Marina',
        amount: -9900,
      },
    ]);
    await seedTransactions(partners.plaidAccountId, [
      {
        id: 'exp-partner',
        daysAgo: 12,
        description: 'Partner Pottery Class',
        amount: -6000,
      },
    ]);

    const ownerView = await analyze(owner, budgetId);
    expect(ownerView.analysisPath).toBe('plaid-deterministic');
    expect(txIds(ownerView)).toEqual(['exp-own']);
    expect(ownerView.firstOccurrences?.[0]).toMatchObject({
      nm: 'Bright Smiles Dental',
      act: 'Everyday Checking',
      amt: 18500,
      typ: 'E',
      date: daysAgo(10),
    });

    // The partner sees their own bank link's payment, never the owner's.
    const partnerView = await analyze(partner, budgetId);
    expect(txIds(partnerView)).toEqual(['exp-partner']);

    // A member with no bank link of their own gets no list at all.
    const viewerView = await analyze(viewer, budgetId);
    expect(viewerView).not.toHaveProperty('firstOccurrences');
  });

  it('file-path and hashOnly responses carry no first occurrences', async () => {
    const budgetId = await createBudget(owner, 'Envelopes');
    const own = await linkBankAccount(owner, budgetId, 'Everyday Checking');
    await seedTransactions(own.plaidAccountId, [
      {
        id: 'env-once',
        daysAgo: 8,
        description: 'Bright Smiles Dental',
        amount: -18500,
      },
    ]);

    const hashOnly = await analyze(owner, budgetId, {
      query: '?hashOnly=true',
    });
    expect(hashOnly.dataHash).toMatch(/^[0-9a-f]{16}$/);
    expect(hashOnly).not.toHaveProperty('firstOccurrences');

    // An upload always takes the file path, even on a linked budget.
    const upload = {
      transactions: [
        {
          accountName: 'Everyday Checking',
          date: daysAgo(8),
          description: 'Bright Smiles Dental',
          amount: -18500,
        },
      ],
    };
    const fileHash = await analyze(owner, budgetId, {
      query: '?hashOnly=true',
      body: upload,
    });
    expect(fileHash.analysisPath).toBe('file-hybrid');
    expect(fileHash).not.toHaveProperty('firstOccurrences');
  });

  it('the dataHash changes when a payment lands strictly inside the window (review F-3)', async () => {
    const budgetId = await createBudget(owner, 'Hash');
    const own = await linkBankAccount(owner, budgetId, 'Everyday Checking');
    await seedTransactions(own.plaidAccountId, [
      { id: 'hash-old', daysAgo: 60, description: 'Kroger', amount: -8400 },
      { id: 'hash-new', daysAgo: 5, description: 'Kroger', amount: -6100 },
    ]);
    const before = await analyze(owner, budgetId, { query: '?hashOnly=true' });

    // Between the oldest and newest dates: neither coverage end moves.
    await seedTransactions(own.plaidAccountId, [
      {
        id: 'hash-middle',
        daysAgo: 30,
        description: 'Bright Smiles Dental',
        amount: -18500,
      },
    ]);
    const after = await analyze(owner, budgetId, { query: '?hashOnly=true' });
    expect(after.dataHash).not.toBe(before.dataHash);

    const full = await analyze(owner, budgetId);
    expect(txIds(full)).toEqual(['hash-middle']);
  });

  it('a flow saved from a candidate prefill covers the payment on the next analysis (review F-5, F-12)', async () => {
    const budgetId = await createBudget(owner, 'Round Trip');
    const own = await linkBankAccount(owner, budgetId, 'Everyday Checking');
    await seedTransactions(own.plaidAccountId, [
      {
        id: 'rt-merchant',
        daysAgo: 9,
        description: 'Bright Smiles Dental',
        amount: -18500,
        counterparties: [{ name: 'Bright Smiles Dental', type: 'merchant' }],
      },
      zelleRow('rt-zelle', 'JOHN SMITH', 7),
    ]);

    const first = await analyze(owner, budgetId);
    expect(txIds(first)).toEqual(['rt-merchant', 'rt-zelle']);

    const category = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/categories`,
      token: owner.user.token,
      body: { nm: 'Expenses', typ: 'E', icn: 'Receipt' },
    });
    expect(category.status).toBe(201);
    const catId = (category.data as { id: string }).id;

    // Save each candidate the way the Add dialog prefills it: nm, bnk and
    // the account the candidate names.
    for (const candidate of first.firstOccurrences ?? []) {
      expect(candidate.act).toBe('Everyday Checking');
      const saved = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows`,
        token: owner.user.token,
        body: {
          nm: candidate.nm,
          bnk: candidate.bnk,
          act: own.budgetAccountId,
          cat: catId,
          sch: [
            {
              amt: candidate.amt,
              rep: true,
              weekly: false,
              dts: [15],
              beg: '2026-01-15',
            },
          ],
        },
      });
      expect(saved.status).toBe(201);
    }

    const second = await analyze(owner, budgetId);
    expect(txIds(second)).toEqual([]);
  });

  it('leaves out loan payments, own-account transfers and refunds, and keeps a Zelle transfer', async () => {
    const budgetId = await createBudget(owner, 'Exclusions');
    const own = await linkBankAccount(owner, budgetId, 'Everyday Checking');
    await seedTransactions(own.plaidAccountId, [
      {
        id: 'ex-loan',
        daysAgo: 20,
        description: 'Navient',
        amount: -31000,
        categoryPrimary: 'LOAN_PAYMENTS',
      },
      {
        id: 'ex-transfer',
        daysAgo: 21,
        description: 'Online Transfer to Savings',
        amount: -50000,
        categoryPrimary: 'TRANSFER_OUT',
      },
      {
        id: 'ex-refund',
        daysAgo: 22,
        description: 'Target',
        amount: 2599,
        categoryPrimary: 'GENERAL_MERCHANDISE',
      },
      zelleRow('ex-zelle', 'JOHN SMITH', 23),
    ]);

    const body = await analyze(owner, budgetId);
    expect(txIds(body)).toEqual(['ex-zelle']);
    expect(body.firstOccurrences?.[0]).toMatchObject({
      nm: 'JOHN SMITH',
      bnk: 'JOHN SMITH',
      amt: 45000,
    });
  });

  it('keeps the newest 100 and sets the truncation flag above that', async () => {
    const budgetId = await createBudget(owner, 'Truncation');
    const own = await linkBankAccount(owner, budgetId, 'Everyday Checking');
    const rows: SeedRow[] = Array.from({ length: 101 }, (_, i) => ({
      id: `tr-${String(i).padStart(3, '0')}`,
      daysAgo: 2 + Math.floor(i / 2),
      description: `Merchant Number ${i}`,
      amount: -1000 - i,
    }));
    await seedTransactions(own.plaidAccountId, rows);

    const body = await analyze(owner, budgetId);
    expect(body.firstOccurrences).toHaveLength(100);
    expect(body.firstOccurrencesTruncated).toBe(true);
    // The oldest payment (the largest daysAgo) is the one left out.
    expect(txIds(body)).not.toContain('tr-100');
    expect(body.summary).toContain('100 payments seen once');
  });
});
