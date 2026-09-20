import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORT_STRINGS } from '@/app/(app)/support/strings';
import { CONSULTANT_STRINGS } from '@/app/(app)/consultants/strings';
import type { Consultant, ConsultantEquity } from '@my-eb-app/admin-shared';

const { proxyFetch } = vi.hoisted(() => ({
  proxyFetch: vi.fn(),
}));
vi.mock('@/lib/proxy-client', () => ({
  proxyFetch,
  proxyFetchBlob: vi.fn(),
}));

import {
  createConsultant,
  getConsultantEquity,
  listConsultants,
} from './consultant-api';

const ID = '77777777-7777-4777-8777-777777777777';
const NOW = '2026-09-20T16:00:00.000Z';
const BASE = 'api/admin/support/consultants';

const consultant: Consultant = {
  id: ID,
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
  consultantId: ID,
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

function answers(status: number, json: unknown) {
  proxyFetch.mockResolvedValueOnce({ status, json });
}

function calledWith(index = 0) {
  return proxyFetch.mock.calls[index];
}

beforeEach(() => {
  proxyFetch.mockReset();
});

describe('listConsultants', () => {
  it('asks for the list and parses the envelope', async () => {
    answers(200, { consultants: [consultant] });
    const result = await listConsultants();
    expect(calledWith()[0]).toBe(BASE);
    expect(result).toEqual({
      ok: true,
      data: { consultants: [consultant] },
    });
  });

  it('is a BAD_RESPONSE refusal when the body does not parse', async () => {
    answers(200, { consultants: [{ id: 'nope' }] });
    const result = await listConsultants();
    expect(result).toEqual({
      ok: false,
      refusal: {
        status: 200,
        code: 'BAD_RESPONSE',
        message: SUPPORT_STRINGS.refusal.BAD_RESPONSE,
      },
    });
  });
});

describe('createConsultant', () => {
  const body = {
    name: 'Jordan Lee',
    consultantType: 'social_media' as const,
    startsOn: '2026-09-20',
    equityPercent: 5,
    notes: 'YouTube + social',
  };

  it('POSTs the validated body and unwraps the row', async () => {
    answers(201, { consultant });
    const result = await createConsultant(body);
    expect(calledWith()[0]).toBe(BASE);
    expect(calledWith()[1]).toMatchObject({ method: 'POST' });
    expect(JSON.parse(String(calledWith()[1]?.body))).toEqual(body);
    expect(result).toEqual({ ok: true, data: consultant });
  });

  it('never leaves the browser on a blank name', async () => {
    const result = await createConsultant({ ...body, name: '  ' });
    expect(proxyFetch).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.code).toBe('INVALID_INPUT');
    }
  });

  it('words CONTRACT_OVERLAP from the consultants table, not status', async () => {
    answers(409, { error: 'overlap', code: 'CONTRACT_OVERLAP' });
    const result = await createConsultant({
      ...body,
      startsOn: '2026-07-01',
      equityPercent: 8,
    });
    expect(result).toEqual({
      ok: false,
      refusal: {
        status: 409,
        code: 'CONTRACT_OVERLAP',
        message: CONSULTANT_STRINGS.refusal.overlap,
      },
    });
  });
});

describe('getConsultantEquity', () => {
  it('sends from and to on the query string', async () => {
    answers(200, { equity });
    const result = await getConsultantEquity(ID, {
      from: '2026-09-01',
      to: '2026-09-30',
    });
    expect(calledWith()[0]).toBe(
      `${BASE}/${ID}/equity?from=2026-09-01&to=2026-09-30`,
    );
    expect(result).toEqual({ ok: true, data: equity });
  });

  it('never leaves the browser on an inverted range', async () => {
    const result = await getConsultantEquity(ID, {
      from: '2026-10-01',
      to: '2026-09-30',
    });
    expect(proxyFetch).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
  });

  it('encodes the id so a slash cannot leave the consultants prefix', async () => {
    answers(200, { equity });
    await getConsultantEquity('../stats', {
      from: '2026-09-01',
      to: '2026-09-30',
    });
    expect(calledWith()[0]).toBe(
      `${BASE}/..%2Fstats/equity?from=2026-09-01&to=2026-09-30`,
    );
  });
});
