/**
 * Unit coverage for the consultant repository: which statements it issues
 * and what they bind. `consultants` has no `user_id`, so the
 * staff gate is the `fn_staff_*` functions' `is_staff` check; this file
 * asserts every statement names those functions and binds the caller's id
 * first. Postgres RAISE mapping is asserted without a live database.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

import {
  ConsultantRepositoryError,
  createConsultantRepository,
} from '../consultant.repository';

const STAFF = '33333333-3333-4333-8333-333333333333';
const CONSULTANT = '77777777-7777-4777-8777-777777777777';
const CREATED = new Date('2026-09-20T10:00:00.000Z');
const UPDATED = new Date('2026-09-20T11:30:00.000Z');

interface Captured {
  text: string;
  values: unknown[];
}

function consultantRow(overrides: Record<string, unknown> = {}) {
  return {
    id: CONSULTANT,
    name: 'Jordan Lee',
    consultant_type: 'social_media',
    starts_on: '2026-09-20',
    ends_on: null,
    equity_percent: '5.0000',
    notes: 'YouTube + social',
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

function equityRow(overrides: Record<string, unknown> = {}) {
  return {
    consultant_id: CONSULTANT,
    consultant_name: 'Jordan Lee',
    consultant_type: 'social_media',
    contract_starts_on: '2026-09-20',
    contract_ends_on: null,
    equity_percent: '5.0000',
    range_from: '2026-09-01',
    range_to: '2026-09-30',
    book_subscriptions: 3n,
    revenue_cents: 3597n,
    ai_cost_cents: 120n,
    plaid_cost_cents: 90n,
    paddle_fee_cents: 297n,
    hosting_cost_cents: 0n,
    total_cost_cents: 507n,
    profit_cents: 3090n,
    equity_owed_cents: 155n,
    ...overrides,
  };
}

function stubbedRepo(rows: Record<string, unknown[]> = {}, throws?: Error) {
  const statements: Captured[] = [];
  const collapse = (q: string) => q.replace(/\s+/g, ' ').trim();
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = collapse(strings.join(' '));
    statements.push({ text, values });
    if (throws) return Promise.reject(throws);
    if (text.includes('fn_staff_list_consultants')) {
      return Promise.resolve(rows.list ?? []);
    }
    if (text.includes('fn_staff_add_consultant')) {
      return Promise.resolve(rows.insert ?? []);
    }
    if (text.includes('fn_staff_consultant_equity')) {
      return Promise.resolve(rows.equity ?? []);
    }
    throw new Error(`unexpected statement: ${text}`);
  };
  return {
    statements,
    repo: createConsultantRepository({
      transactionClient: fn as unknown as postgres.TransactionSql,
      firebaseUid: 'fb-uid-staff',
    }),
  };
}

describe('list', () => {
  it('calls the staff list function with the caller id and maps the row', async () => {
    const { repo, statements } = stubbedRepo({
      list: [consultantRow(), consultantRow({ ends_on: '2026-12-31' })],
    });

    const consultants = await repo.list(STAFF);

    expect(statements).toHaveLength(1);
    expect(statements[0]!.text).toContain('fn_staff_list_consultants( ::uuid)');
    expect(statements[0]!.values).toEqual([STAFF]);
    expect(consultants).toEqual([
      {
        id: CONSULTANT,
        name: 'Jordan Lee',
        consultantType: 'social_media',
        startsOn: '2026-09-20',
        endsOn: null,
        equityPercent: 5,
        notes: 'YouTube + social',
        createdAt: CREATED.toISOString(),
        updatedAt: UPDATED.toISOString(),
      },
      {
        id: CONSULTANT,
        name: 'Jordan Lee',
        consultantType: 'social_media',
        startsOn: '2026-09-20',
        endsOn: '2026-12-31',
        equityPercent: 5,
        notes: 'YouTube + social',
        createdAt: CREATED.toISOString(),
        updatedAt: UPDATED.toISOString(),
      },
    ]);
  });

  it('is an empty list when the statement returns nothing (revoked staff)', async () => {
    const { repo } = stubbedRepo({ list: [] });
    expect(await repo.list(STAFF)).toEqual([]);
  });
});

describe('create', () => {
  it('binds staff id first, then the contract fields, including a null endsOn', async () => {
    const { repo, statements } = stubbedRepo({ insert: [consultantRow()] });

    const created = await repo.create(STAFF, {
      name: 'Jordan Lee',
      consultantType: 'social_media',
      startsOn: '2026-09-20',
      equityPercent: 5,
      notes: 'YouTube + social',
    });

    expect(statements[0]!.text).toContain('fn_staff_add_consultant(');
    expect(statements[0]!.values).toEqual([
      STAFF,
      'Jordan Lee',
      'social_media',
      '2026-09-20',
      null,
      5,
      'YouTube + social',
    ]);
    expect(created?.id).toBe(CONSULTANT);
    expect(created?.equityPercent).toBe(5);
  });

  it('returns null when the insert selects nothing (revoked staff)', async () => {
    const { repo } = stubbedRepo({ insert: [] });
    expect(
      await repo.create(STAFF, {
        name: 'Jordan Lee',
        consultantType: 'social_media',
        startsOn: '2026-09-20',
        equityPercent: 5,
      }),
    ).toBeNull();
  });

  it('maps CONTRACT_OVERLAP and INVALID_CONSULTANT from Postgres RAISE text', async () => {
    const overlap = stubbedRepo(
      {},
      new Error(
        'CONTRACT_OVERLAP: This window overlaps an existing contract for the same name (starts 2026-07-01). End or shorten that row first.',
      ),
    );
    await expect(
      overlap.repo.create(STAFF, {
        name: 'Jordan Lee',
        consultantType: 'social_media',
        startsOn: '2026-09-20',
        equityPercent: 8,
      }),
    ).rejects.toEqual(
      expect.objectContaining({
        name: 'ConsultantRepositoryError',
        code: 'CONTRACT_OVERLAP',
        status: 409,
      }),
    );

    const invalid = stubbedRepo(
      {},
      new Error('INVALID_CONSULTANT: Consultant name is required'),
    );
    try {
      await invalid.repo.create(STAFF, {
        name: 'Jordan Lee',
        consultantType: 'social_media',
        startsOn: '2026-09-20',
        equityPercent: 5,
      });
      throw new Error('expected throw');
    } catch (error) {
      expect(error).toBeInstanceOf(ConsultantRepositoryError);
      expect((error as ConsultantRepositoryError).code).toBe(
        'INVALID_CONSULTANT',
      );
      expect((error as ConsultantRepositoryError).status).toBe(400);
      expect((error as ConsultantRepositoryError).message).toBe(
        'Consultant name is required',
      );
    }
  });
});

describe('equity', () => {
  it('calls the staff equity function and maps bigint cents to integers', async () => {
    const { repo, statements } = stubbedRepo({ equity: [equityRow()] });

    const row = await repo.equity(
      STAFF,
      CONSULTANT,
      '2026-09-01',
      '2026-09-30',
    );

    expect(statements[0]!.text).toContain('fn_staff_consultant_equity(');
    expect(statements[0]!.values).toEqual([
      STAFF,
      CONSULTANT,
      '2026-09-01',
      '2026-09-30',
    ]);
    expect(row).toEqual({
      consultantId: CONSULTANT,
      consultantName: 'Jordan Lee',
      consultantType: 'social_media',
      contractStartsOn: '2026-09-20',
      contractEndsOn: null,
      equityPercent: 5,
      rangeFrom: '2026-09-01',
      rangeTo: '2026-09-30',
      bookSubscriptions: 3,
      revenueCents: 3597,
      aiCostCents: 120,
      plaidCostCents: 90,
      paddleFeeCents: 297,
      hostingCostCents: 0,
      totalCostCents: 507,
      profitCents: 3090,
      equityOwedCents: 155,
    });
  });

  it('returns null when there is no row', async () => {
    const { repo } = stubbedRepo({ equity: [] });
    expect(
      await repo.equity(STAFF, CONSULTANT, '2026-09-01', '2026-09-30'),
    ).toBeNull();
  });

  it('maps a missing consultant RAISE to NOT_FOUND', async () => {
    const { repo } = stubbedRepo(
      {},
      new Error(`Consultant not found: ${CONSULTANT}`),
    );
    await expect(
      repo.equity(STAFF, CONSULTANT, '2026-09-01', '2026-09-30'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });
});
