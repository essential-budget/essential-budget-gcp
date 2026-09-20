import { describe, expect, it } from 'vitest';
import {
  CONSULTANT_EQUITY_RANGE_MAX_DAYS,
  CONSULTANT_NAME_MAX,
  CONSULTANT_NOTES_MAX,
  ConsultantEquityQuerySchema,
  ConsultantEquityResponseSchema,
  ConsultantListSchema,
  ConsultantResponseSchema,
  ConsultantSchema,
  CreateConsultantSchema,
  IsoDateSchema,
} from './consultants-admin.schema';
import { ConsultantSchema as barrelConsultantSchema } from '../index';

const ID = '6f4e819e-3590-49cd-a773-a25a1fe36ea3';
const NOW = '2026-09-20T16:00:00.000Z';

const consultant = {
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

const equity = {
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

describe('IsoDateSchema', () => {
  it('accepts a calendar YYYY-MM-DD', () => {
    expect(IsoDateSchema.parse('2026-09-20')).toBe('2026-09-20');
  });

  it('refuses a datetime and a non-date', () => {
    expect(IsoDateSchema.safeParse('2026-09-20T00:00:00.000Z').success).toBe(
      false,
    );
    expect(IsoDateSchema.safeParse('20 Sep 2026').success).toBe(false);
  });
});

describe('ConsultantSchema', () => {
  it('is the barrel export', () => {
    expect(barrelConsultantSchema).toBe(ConsultantSchema);
  });

  it('parses an open contract', () => {
    expect(ConsultantSchema.parse(consultant)).toEqual(consultant);
  });

  it('parses a closed contract', () => {
    expect(
      ConsultantSchema.parse({ ...consultant, endsOn: '2026-12-31' }).endsOn,
    ).toBe('2026-12-31');
  });
});

describe('CreateConsultantSchema', () => {
  const create = {
    name: 'Jordan Lee',
    consultantType: 'social_media' as const,
    startsOn: '2026-09-20',
    equityPercent: 5,
  };

  it('accepts an open contract (no endsOn) and a later rate bump row', () => {
    expect(CreateConsultantSchema.parse(create)).toEqual(create);
    expect(
      CreateConsultantSchema.parse({
        ...create,
        startsOn: '2027-01-01',
        equityPercent: 8,
        notes: 'Raised after the first quarter',
      }).equityPercent,
    ).toBe(8);
  });

  it('accepts endsOn on or after startsOn, and null endsOn', () => {
    expect(
      CreateConsultantSchema.parse({ ...create, endsOn: '2026-12-31' }).endsOn,
    ).toBe('2026-12-31');
    expect(
      CreateConsultantSchema.parse({ ...create, endsOn: null }).endsOn,
    ).toBeNull();
  });

  it('refuses endsOn before startsOn, a blank name, and percent outside (0, 100]', () => {
    expect(
      CreateConsultantSchema.safeParse({
        ...create,
        endsOn: '2026-09-19',
      }).success,
    ).toBe(false);
    expect(
      CreateConsultantSchema.safeParse({ ...create, name: '  ' }).success,
    ).toBe(false);
    expect(
      CreateConsultantSchema.safeParse({ ...create, equityPercent: 0 }).success,
    ).toBe(false);
    expect(
      CreateConsultantSchema.safeParse({ ...create, equityPercent: -0.01 })
        .success,
    ).toBe(false);
    expect(
      CreateConsultantSchema.safeParse({ ...create, equityPercent: 100.01 })
        .success,
    ).toBe(false);
  });

  it('refuses an unknown type and a missing type', () => {
    expect(
      CreateConsultantSchema.safeParse({
        ...create,
        consultantType: 'advisor',
      }).success,
    ).toBe(false);
    const { consultantType: _ignored, ...withoutType } = create;
    expect(CreateConsultantSchema.safeParse(withoutType).success).toBe(false);
  });

  it('refuses an unknown field and an over-long name or notes', () => {
    expect(
      CreateConsultantSchema.safeParse({ ...create, extra: true }).success,
    ).toBe(false);
    expect(
      CreateConsultantSchema.safeParse({
        ...create,
        name: 'x'.repeat(CONSULTANT_NAME_MAX + 1),
      }).success,
    ).toBe(false);
    expect(
      CreateConsultantSchema.safeParse({
        ...create,
        notes: 'x'.repeat(CONSULTANT_NOTES_MAX + 1),
      }).success,
    ).toBe(false);
  });
});

describe('ConsultantEquityQuerySchema', () => {
  it('accepts from on or before to', () => {
    expect(
      ConsultantEquityQuerySchema.parse({
        from: '2026-09-01',
        to: '2026-09-30',
      }),
    ).toEqual({ from: '2026-09-01', to: '2026-09-30' });
    expect(
      ConsultantEquityQuerySchema.parse({
        from: '2026-09-01',
        to: '2026-09-01',
      }).to,
    ).toBe('2026-09-01');
  });

  it('refuses an inverted range, a range wider than the max, and an unknown field', () => {
    expect(
      ConsultantEquityQuerySchema.safeParse({
        from: '2026-10-01',
        to: '2026-09-30',
      }).success,
    ).toBe(false);
    expect(
      ConsultantEquityQuerySchema.safeParse({
        from: '1900-01-01',
        to: '9999-12-31',
      }).success,
    ).toBe(false);
    expect(CONSULTANT_EQUITY_RANGE_MAX_DAYS).toBe(731);
    expect(
      ConsultantEquityQuerySchema.safeParse({
        from: '2026-09-01',
        to: '2026-09-30',
        extra: 'x',
      }).success,
    ).toBe(false);
  });
});

describe('list, create and equity envelopes', () => {
  it('wraps the row the way the routes answer', () => {
    expect(ConsultantListSchema.parse({ consultants: [consultant] })).toEqual({
      consultants: [consultant],
    });
    expect(ConsultantResponseSchema.parse({ consultant })).toEqual({
      consultant,
    });
    expect(ConsultantEquityResponseSchema.parse({ equity })).toEqual({
      equity,
    });
  });

  it('refuses a fractional cent', () => {
    expect(
      ConsultantEquityResponseSchema.safeParse({
        equity: { ...equity, equityOwedCents: 1.5 },
      }).success,
    ).toBe(false);
  });
});
