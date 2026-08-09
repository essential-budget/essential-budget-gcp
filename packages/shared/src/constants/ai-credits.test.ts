/**
 * Pins the AI-credit presentation math (v2 pricing D7): 1 credit = 1 cent,
 * the advertised monthly allowance, and the drift-free cents -> credits
 * mapping every user-facing meter uses (used + remaining must always equal
 * the limit, with fractional-cent spend rounding UP, never down).
 */
import { describe, it, expect } from 'vitest';
import {
  ADD_AI_CREDITS_LABEL,
  AI_CREDITS_MONTHLY,
  AI_CREDITS_PACK_CREDITS,
  AI_CREDITS_PACK_PRICE_USD,
  CENTS_PER_AI_CREDIT,
  aiCreditsFromCents,
  aiCreditsMeterFromCents,
} from './ai-credits';

describe('AI credit constants (D7)', () => {
  it('1 credit equals 1 cent and the monthly allowance is 500 credits', () => {
    expect(CENTS_PER_AI_CREDIT).toBe(1);
    expect(AI_CREDITS_MONTHLY).toBe(500);
  });
});

describe('aiCreditsFromCents', () => {
  it('maps integer cents 1:1 to credits', () => {
    expect(aiCreditsFromCents(200, 500)).toEqual({
      creditsUsed: 200,
      creditsLimit: 500,
      creditsRemaining: 300,
    });
  });

  it('zero spend shows the full allowance remaining', () => {
    expect(aiCreditsFromCents(0, 500)).toEqual({
      creditsUsed: 0,
      creditsLimit: 500,
      creditsRemaining: 500,
    });
  });

  it('rounds fractional-cent spend UP (a started credit is not available)', () => {
    // Model pricing is per-million tokens, so real usage rows carry
    // fractional cents (e.g. 0.375c for a cheap scan).
    expect(aiCreditsFromCents(0.375, 500)).toEqual({
      creditsUsed: 1,
      creditsLimit: 500,
      creditsRemaining: 499,
    });
    expect(aiCreditsFromCents(499.01, 500)).toEqual({
      creditsUsed: 500,
      creditsLimit: 500,
      creditsRemaining: 0,
    });
  });

  it('never drifts: used + remaining equals the limit across fractional spends', () => {
    for (const used of [0, 0.1, 0.5, 0.99, 1, 1.5, 250.25, 499.999, 500]) {
      const view = aiCreditsFromCents(used, 500);
      expect(view.creditsUsed + view.creditsRemaining).toBe(view.creditsLimit);
      expect(view.creditsLimit).toBe(500);
    }
  });

  it('clamps overspend to the limit (the final over-budget call cannot show negative credits)', () => {
    // The budget gate admits at most one final over-budget request, so used
    // cents can legitimately exceed the limit by one call's cost.
    expect(aiCreditsFromCents(512.4, 500)).toEqual({
      creditsUsed: 500,
      creditsLimit: 500,
      creditsRemaining: 0,
    });
  });

  it('clamps a negative or corrupt spend to zero used', () => {
    expect(aiCreditsFromCents(-3, 500)).toEqual({
      creditsUsed: 0,
      creditsLimit: 500,
      creditsRemaining: 500,
    });
  });
});

describe('AI credit pack constants (D8)', () => {
  it('the pack grants 500 credits for $6.99 and the button names it', () => {
    expect(AI_CREDITS_PACK_CREDITS).toBe(500);
    expect(AI_CREDITS_PACK_PRICE_USD).toBe(6.99);
    expect(ADD_AI_CREDITS_LABEL).toBe('Add 500 AI Credits');
  });
});

describe('aiCreditsMeterFromCents (the combined meter, D-P5b)', () => {
  it('no purchased credits: the bar is the monthly view alone, no divider', () => {
    const meter = aiCreditsMeterFromCents(200, 500, 0, 0);
    expect(meter.monthly).toEqual({
      creditsUsed: 200,
      creditsLimit: 500,
      creditsRemaining: 300,
    });
    expect(meter.extra.creditsLimit).toBe(0);
    expect(meter.creditsTotal).toBe(500);
    expect(meter.creditsRemaining).toBe(300);
    expect(meter.dividerFraction).toBe(1);
    expect(meter.fillFraction).toBeCloseTo(200 / 500, 10);
  });

  it('a fresh pack extends the bar and places the divider at the monthly boundary', () => {
    const meter = aiCreditsMeterFromCents(0, 500, 0, 500);
    expect(meter.creditsTotal).toBe(1000);
    expect(meter.creditsRemaining).toBe(1000);
    expect(meter.dividerFraction).toBeCloseTo(0.5, 10);
    expect(meter.fillFraction).toBe(0);
  });

  it('monthly spends FIRST: fill stays below the divider until the allowance is gone', () => {
    // 480 of 500 monthly used, untouched 500-credit pack.
    const meter = aiCreditsMeterFromCents(480, 500, 0, 500);
    expect(meter.monthly.creditsUsed).toBe(480);
    expect(meter.extra.creditsUsed).toBe(0);
    expect(meter.fillFraction).toBeLessThan(meter.dividerFraction);
  });

  it('the fill crosses the divider only once draws begin', () => {
    // Allowance exhausted; 30c drawn from the pack, 470c of balance left.
    const meter = aiCreditsMeterFromCents(500, 500, 30, 470);
    expect(meter.monthly.creditsRemaining).toBe(0);
    expect(meter.extra).toEqual({
      creditsUsed: 30,
      creditsLimit: 500,
      creditsRemaining: 470,
    });
    expect(meter.creditsRemaining).toBe(470);
    expect(meter.fillFraction).toBeGreaterThan(meter.dividerFraction);
  });

  it('multiple packs accumulate in the extra segment', () => {
    const meter = aiCreditsMeterFromCents(0, 500, 0, 1000);
    expect(meter.extra.creditsLimit).toBe(1000);
    expect(meter.creditsTotal).toBe(1500);
    expect(meter.dividerFraction).toBeCloseTo(500 / 1500, 10);
  });

  it('a rolled-over window shrinks the extra segment to the remaining balance', () => {
    // New window: draws reset, the persistent balance carries over (D8).
    const meter = aiCreditsMeterFromCents(0, 500, 0, 470);
    expect(meter.extra).toEqual({
      creditsUsed: 0,
      creditsLimit: 470,
      creditsRemaining: 470,
    });
  });

  it('never drifts across fractional draws: used + remaining equals the total', () => {
    for (const [monthlyUsed, drawn, balance] of [
      [0, 0, 0],
      [123.4, 0, 500],
      [500, 0.4, 499.6],
      [500, 250.25, 249.75],
      [512.4, 500, 0],
    ]) {
      const meter = aiCreditsMeterFromCents(monthlyUsed, 500, drawn, balance);
      expect(meter.creditsUsed + meter.creditsRemaining).toBe(
        meter.creditsTotal,
      );
      expect(meter.monthly.creditsUsed + meter.monthly.creditsRemaining).toBe(
        meter.monthly.creditsLimit,
      );
      expect(meter.extra.creditsUsed + meter.extra.creditsRemaining).toBe(
        meter.extra.creditsLimit,
      );
    }
  });

  it('a started drawn credit counts as used (rounds UP, never overpromises)', () => {
    const meter = aiCreditsMeterFromCents(500, 500, 0.4, 499.6);
    expect(meter.extra.creditsUsed).toBe(1);
    expect(meter.extra.creditsRemaining).toBe(499);
  });

  it('clamps corrupt negative inputs safely', () => {
    const meter = aiCreditsMeterFromCents(-5, 500, -3, -10);
    expect(meter.creditsTotal).toBe(500);
    expect(meter.creditsUsed).toBe(0);
    expect(meter.dividerFraction).toBe(1);
  });
});
