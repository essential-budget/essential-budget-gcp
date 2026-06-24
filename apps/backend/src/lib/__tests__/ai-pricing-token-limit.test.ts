/**
 * Unit Tests: tier-aware monthly AI token limits. Free users must get a
 * much smaller ceiling than premium - failed receipt parses release their
 * receipt-quota slot, so this cap is what actually bounds a free user's
 * AI spend.
 */

import { describe, it, expect, afterEach } from 'bun:test';
import { getMonthlyTokenLimit } from '../config/ai-pricing.config';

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
