/**
 * Staff consultant routes: status codes and envelopes, validation before
 * the repository, `staffUserId` (never `pgUserId`) on every call, a
 * zero-row create as 404 plus `staff_write_zero_rows`, and domain errors
 * as their refusal codes.
 */

import { describe, it, expect, mock } from 'bun:test';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { Hono } from 'hono';
import type {
  Consultant,
  ConsultantEquity,
  CreateConsultant,
} from '@my-eb-app/admin-shared';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';
import {
  ConsultantRepositoryError,
  type ConsultantRepository,
} from '../../repositories/consultant.repository';
import { correlationIdMiddleware } from '../../middleware/correlationId';
import type { User } from '../../types/frontend-types';
import {
  registerConsultantRoutes,
  type ConsultantRouteDeps,
} from '../admin-consultants.routes';
import {
  STAFF_WRITE_ZERO_ROWS,
  type AdminSupportEnv,
} from '../admin-support.routes';
import { notFound } from '../support-errors';

const STAFF = '33333333-3333-4333-8333-333333333333';
const PG_USER = '11111111-1111-4111-8111-111111111111';
const CONSULTANT = '77777777-7777-4777-8777-777777777777';
const CORRELATION = 'corr-consultant-routes';
const NOW = '2026-09-20T16:00:00.000Z';

const consultant: Consultant = {
  id: CONSULTANT,
  name: 'Jordan Lee',
  consultantType: 'social_media',
  startsOn: '2026-09-20',
  endsOn: null,
  equityPercent: 5,
  notes: 'YouTube + social',
  createdAt: NOW,
  updatedAt: NOW,
};

const equity: ConsultantEquity = {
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
};

const createBody: CreateConsultant = {
  name: 'Jordan Lee',
  consultantType: 'social_media',
  startsOn: '2026-09-20',
  equityPercent: 5,
  notes: 'YouTube + social',
};

function fakeRepo() {
  return {
    list: mock(
      async (_staffUserId: string): Promise<Consultant[]> => [consultant],
    ),
    create: mock(
      async (
        _staffUserId: string,
        _body: CreateConsultant,
      ): Promise<Consultant | null> => consultant,
    ),
    equity: mock(
      async (
        _staffUserId: string,
        _consultantId: string,
        _from: string,
        _to: string,
      ): Promise<ConsultantEquity | null> => equity,
    ),
  };
}

function harness(overrides: Partial<ReturnType<typeof fakeRepo>> = {}): {
  app: Hono<AdminSupportEnv>;
  repo: ReturnType<typeof fakeRepo>;
  warns: Array<{ message: string; meta?: Record<string, unknown> }>;
} {
  const repo = { ...fakeRepo(), ...overrides };
  const warns: Array<{ message: string; meta?: Record<string, unknown> }> = [];
  const app = new Hono<AdminSupportEnv>();
  app.use('*', correlationIdMiddleware);
  app.use('*', async (c, next) => {
    c.set('user', { uid: 'fb-staff' } as DecodedIdToken);
    c.set('pgUserId', PG_USER);
    c.set('pgUser', { id: PG_USER } as unknown as User);
    c.set('staffUserId', STAFF);
    await next();
  });
  const deps: ConsultantRouteDeps = {
    consultantRepository: () => repo as unknown as ConsultantRepository,
  };
  registerConsultantRoutes(app, deps, (c, consultantId) => {
    warns.push({
      message: STAFF_WRITE_ZERO_ROWS,
      meta: { consultantId, staffUserId: c.get('staffUserId') },
    });
    return notFound(c, 'Consultant');
  });
  return { app, repo, warns };
}

const headers = {
  'Content-Type': 'application/json',
  'X-Correlation-Id': CORRELATION,
};

describe('GET /consultants', () => {
  it('lists with staffUserId, never pgUserId', async () => {
    const { app, repo } = harness();
    const res = await app.request('/consultants', { headers });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ consultants: [consultant] });
    expect(repo.list.mock.calls).toEqual([[STAFF]]);
  });
});

describe('POST /consultants', () => {
  it('creates and answers 201 with the row', async () => {
    const { app, repo } = harness();
    const res = await app.request('/consultants', {
      method: 'POST',
      headers,
      body: JSON.stringify(createBody),
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ consultant });
    expect(repo.create.mock.calls).toEqual([[STAFF, createBody]]);
  });

  it('is 400 before the repository on a blank name', async () => {
    const { app, repo } = harness();
    const res = await app.request('/consultants', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...createBody, name: '  ' }),
    });
    expect(res.status).toBe(400);
    expect(repo.create.mock.calls).toEqual([]);
  });

  it('is 400 before the repository on an unknown type', async () => {
    const { app, repo } = harness();
    const res = await app.request('/consultants', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...createBody, consultantType: 'advisor' }),
    });
    expect(res.status).toBe(400);
    expect(repo.create.mock.calls).toEqual([]);
  });

  it('is 409 CONTRACT_OVERLAP when the repository raises it', async () => {
    const { app } = harness({
      create: mock(async () => {
        throw new ConsultantRepositoryError(
          'CONTRACT_OVERLAP',
          'This window overlaps an existing contract for the same name and type (starts 2026-07-01). End or shorten that row first.',
        );
      }),
    });
    const res = await app.request('/consultants', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...createBody, equityPercent: 8 }),
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error:
        'This window overlaps an existing contract for the same name and type (starts 2026-07-01). End or shorten that row first.',
      code: 'CONTRACT_OVERLAP',
    });
  });

  it('is 404 plus staff_write_zero_rows when create writes nothing', async () => {
    const { app, warns } = harness({
      create: mock(async () => null),
    });
    const res = await app.request('/consultants', {
      method: 'POST',
      headers,
      body: JSON.stringify(createBody),
    });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { code: string }).code).toBe('NOT_FOUND');
    expect(warns).toEqual([
      {
        message: STAFF_WRITE_ZERO_ROWS,
        meta: { consultantId: null, staffUserId: STAFF },
      },
    ]);
  });
});

describe('GET /consultants/:id/equity', () => {
  it('passes staffUserId, the id, and the query range', async () => {
    const { app, repo } = harness();
    const res = await app.request(
      `/consultants/${CONSULTANT}/equity?from=2026-09-01&to=2026-09-30`,
      { headers },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ equity });
    expect(repo.equity.mock.calls).toEqual([
      [STAFF, CONSULTANT, '2026-09-01', '2026-09-30'],
    ]);
  });

  it('is 400 before the repository on an inverted range', async () => {
    const { app, repo } = harness();
    const res = await app.request(
      `/consultants/${CONSULTANT}/equity?from=2026-10-01&to=2026-09-30`,
      { headers },
    );
    expect(res.status).toBe(400);
    expect(repo.equity.mock.calls).toEqual([]);
  });

  it('is 400 before the repository on a range wider than 731 calendar dates', async () => {
    const { app, repo } = harness();
    const res = await app.request(
      `/consultants/${CONSULTANT}/equity?from=1900-01-01&to=9999-12-31`,
      { headers },
    );
    expect(res.status).toBe(400);
    expect(repo.equity.mock.calls).toEqual([]);
  });

  it('is 404 on a malformed id without calling the repository', async () => {
    const { app, repo } = harness();
    const res = await app.request(
      '/consultants/not-a-uuid/equity?from=2026-09-01&to=2026-09-30',
      { headers },
    );
    expect(res.status).toBe(404);
    expect(repo.equity.mock.calls).toEqual([]);
  });

  it('is 404 when equity returns nothing', async () => {
    const { app } = harness({
      equity: mock(async () => null),
    });
    const res = await app.request(
      `/consultants/${CONSULTANT}/equity?from=2026-09-01&to=2026-09-30`,
      { headers },
    );
    expect(res.status).toBe(404);
  });
});
