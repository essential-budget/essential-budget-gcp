/**
 * Unit Tests: tier-aware monthly AI token limits. Free users must get a
 * much smaller ceiling than premium - failed receipt parses release their
 * receipt-quota slot, so this cap is what actually bounds a free user's
 * AI spend.
 */

import { describe, it, expect, afterEach } from 'bun:test';
import {
  calculateKnownModelTokenCost,
  getModelPricing,
  getMonthlyTokenLimit,
  requireModelPricing,
} from '../config/ai-pricing.config';

const ORIGINAL_PREMIUM = process.env.AI_MONTHLY_TOKEN_LIMIT;
const ORIGINAL_FREE = process.env.AI_MONTHLY_TOKEN_LIMIT_FREE;

afterEach(() => {
  if (ORIGINAL_PREMIUM === undefined) delete process.env.AI_MONTHLY_TOKEN_LIMIT;
  else process.env.AI_MONTHLY_TOKEN_LIMIT = ORIGINAL_PREMIUM;
  if (ORIGINAL_FREE === undefined)
    delete process.env.AI_MONTHLY_TOKEN_LIMIT_FREE;
  else process.env.AI_MONTHLY_TOKEN_LIMIT_FREE = ORIGINAL_FREE;
});

describe('getMonthlyTokenLimit (tier-aware)', () => {
  it('defaults: premium 1M, free 100K', () => {
    delete process.env.AI_MONTHLY_TOKEN_LIMIT;
    delete process.env.AI_MONTHLY_TOKEN_LIMIT_FREE;
    expect(getMonthlyTokenLimit(true)).toBe(1_000_000);
    expect(getMonthlyTokenLimit(false)).toBe(100_000);
  });

  it('env overrides apply per tier', () => {
    process.env.AI_MONTHLY_TOKEN_LIMIT = '2000000';
    process.env.AI_MONTHLY_TOKEN_LIMIT_FREE = '50000';
    expect(getMonthlyTokenLimit(true)).toBe(2_000_000);
    expect(getMonthlyTokenLimit(false)).toBe(50_000);
  });

  it('invalid env values fall back to defaults', () => {
    process.env.AI_MONTHLY_TOKEN_LIMIT = 'unlimited';
    process.env.AI_MONTHLY_TOKEN_LIMIT_FREE = '-5';
    expect(getMonthlyTokenLimit(true)).toBe(1_000_000);
    expect(getMonthlyTokenLimit(false)).toBe(100_000);
  });
});

describe('pinned benchmark model pricing', () => {
  it('records the exact candidate input and output rates', () => {
    expect(getModelPricing('gemini-3.5-flash')).toMatchObject({
      promptCentsPerMillion: 150,
      completionCentsPerMillion: 900,
    });
    expect(getModelPricing('gemini-3.6-flash')).toMatchObject({
      promptCentsPerMillion: 150,
      completionCentsPerMillion: 750,
    });
    // The fleet's flash model 2026-08-18 to 2026-09-17: same list rate as 3.6.
    expect(getModelPricing('gemini-3.7-flash')).toMatchObject({
      promptCentsPerMillion: 150,
      completionCentsPerMillion: 750,
    });
    // The fleet's flash model since 2026-09-17: same list rate as 3.7.
    expect(getModelPricing('gemini-3.8-flash')).toMatchObject({
      promptCentsPerMillion: 150,
      completionCentsPerMillion: 750,
    });
    expect(getModelPricing('gemini-3.5-flash-lite')).toMatchObject({
      promptCentsPerMillion: 30,
      completionCentsPerMillion: 250,
    });
  });

  it('calculates candidate cost without substituting baseline pricing', () => {
    expect(
      calculateKnownModelTokenCost('gemini-3.6-flash', 1_000_000, 1_000_000),
    ).toEqual({
      promptCostCents: 150,
      completionCostCents: 750,
      totalCostCents: 900,
    });
    expect(
      calculateKnownModelTokenCost('gemini-3.7-flash', 1_000_000, 1_000_000),
    ).toEqual({
      promptCostCents: 150,
      completionCostCents: 750,
      totalCostCents: 900,
    });
    expect(
      calculateKnownModelTokenCost('gemini-3.8-flash', 1_000_000, 1_000_000),
    ).toEqual({
      promptCostCents: 150,
      completionCostCents: 750,
      totalCostCents: 900,
    });
    expect(
      calculateKnownModelTokenCost(
        'gemini-3.5-flash-lite',
        1_000_000,
        1_000_000,
      ),
    ).toEqual({
      promptCostCents: 30,
      completionCostCents: 250,
      totalCostCents: 280,
    });
  });

  it('fails closed for an unknown explicitly routed model', () => {
    expect(() => requireModelPricing('gemini-unknown')).toThrow(
      'Unknown explicitly routed model',
    );
    expect(() =>
      calculateKnownModelTokenCost('gemini-unknown', 100, 100),
    ).toThrow('Unknown explicitly routed model');
  });
});
