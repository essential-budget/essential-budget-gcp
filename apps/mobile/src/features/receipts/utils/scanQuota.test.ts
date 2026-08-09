/**
 * Unit Tests: scan-quota display helpers (v2 pricing D1/D3). Free tier shows
 * an "X of N scans left" LIFETIME count line; premium has no count cap
 * (bounded by the shared AI credit allowance) so it gets no line, and the
 * free caps (scans, or the failed-parse attempt backstop) drive the paywall.
 * The premium blocked notice speaks credits only (v2 pricing D7).
 */

import { describe, it, expect } from 'vitest';
import {
  scanQuotaLabel,
  scanQuotaColor,
  isAtFreeScanCap,
  freeScanCapKind,
  OUT_OF_AI_CREDITS_NOTICE,
} from './scanQuota';

describe('OUT_OF_AI_CREDITS_NOTICE (D7)', () => {
  it('speaks credits: no dollar amounts, no "budget" wording', () => {
    expect(OUT_OF_AI_CREDITS_NOTICE).toContain('AI credits');
    expect(OUT_OF_AI_CREDITS_NOTICE).not.toContain('$');
    expect(OUT_OF_AI_CREDITS_NOTICE.toLowerCase()).not.toContain('budget');
  });
});

describe('scanQuotaLabel', () => {
  it('reads the free lifetime allowance as a count (no monthly wording)', () => {
    expect(
      scanQuotaLabel({
        canScan: true,
        used: 2,
        limit: 10,
        remaining: 8,
        attemptsRemaining: 18,
        isPremium: false,
      }),
    ).toBe('8 of 10 scans left');
  });

  it('returns null for premium (no count line; budget lives in the menu meter)', () => {
    expect(
      scanQuotaLabel({
        canScan: true,
        used: null,
        limit: null,
        remaining: null,
        attemptsRemaining: null,
        isPremium: true,
      }),
    ).toBeNull();
  });
});

describe('scanQuotaColor', () => {
  it('plenty left is neutral (free)', () => {
    expect(
      scanQuotaColor({
        canScan: true,
        used: 2,
        limit: 10,
        remaining: 8,
        attemptsRemaining: 18,
        isPremium: false,
      }),
    ).toBe('medium');
  });

  it('a free user on their last scans warns', () => {
    expect(
      scanQuotaColor({
        canScan: true,
        used: 8,
        limit: 10,
        remaining: 2,
        attemptsRemaining: 12,
        isPremium: false,
      }),
    ).toBe('warning');
  });

  it('free scans exhausted is danger', () => {
    expect(
      scanQuotaColor({
        canScan: false,
        used: 10,
        limit: 10,
        remaining: 0,
        attemptsRemaining: 10,
        isPremium: false,
      }),
    ).toBe('danger');
  });

  it('free attempts exhausted is danger even with scans on the label', () => {
    expect(
      scanQuotaColor({
        canScan: false,
        used: 5,
        limit: 10,
        remaining: 5,
        attemptsRemaining: 0,
        isPremium: false,
      }),
    ).toBe('danger');
  });

  it('premium that can scan is neutral', () => {
    expect(
      scanQuotaColor({
        canScan: true,
        used: null,
        limit: null,
        remaining: null,
        attemptsRemaining: null,
        isPremium: true,
      }),
    ).toBe('medium');
  });

  it('premium blocked by the AI budget is danger', () => {
    expect(
      scanQuotaColor({
        canScan: false,
        used: null,
        limit: null,
        remaining: null,
        attemptsRemaining: null,
        isPremium: true,
      }),
    ).toBe('danger');
  });
});

describe('isAtFreeScanCap / freeScanCapKind', () => {
  it('true once a free user has no scans left (the paywall moment)', () => {
    const quota = {
      canScan: false,
      used: 10,
      limit: 10,
      remaining: 0,
      attemptsRemaining: 10,
      isPremium: false,
    };
    expect(isAtFreeScanCap(quota)).toBe(true);
    expect(freeScanCapKind(quota)).toBe('scans');
  });

  it('true when only the attempt backstop is exhausted (D3)', () => {
    const quota = {
      canScan: false,
      used: 5,
      limit: 10,
      remaining: 5,
      attemptsRemaining: 0,
      isPremium: false,
    };
    expect(isAtFreeScanCap(quota)).toBe(true);
    expect(freeScanCapKind(quota)).toBe('attempts');
  });

  it('scans name the cap when both are exhausted (conversion copy)', () => {
    expect(
      freeScanCapKind({
        canScan: false,
        used: 10,
        limit: 10,
        remaining: 0,
        attemptsRemaining: 0,
        isPremium: false,
      }),
    ).toBe('scans');
  });

  it('false while a free user still has scans and attempts', () => {
    const quota = {
      canScan: true,
      used: 9,
      limit: 10,
      remaining: 1,
      attemptsRemaining: 6,
      isPremium: false,
    };
    expect(isAtFreeScanCap(quota)).toBe(false);
    expect(freeScanCapKind(quota)).toBeNull();
  });

  it('false for a premium user (no count cap; the disabled button + menu meter handle it)', () => {
    expect(
      isAtFreeScanCap({
        canScan: false,
        used: null,
        limit: null,
        remaining: null,
        attemptsRemaining: null,
        isPremium: true,
      }),
    ).toBe(false);
  });

  it('false while the quota is still loading (null)', () => {
    expect(isAtFreeScanCap(null)).toBe(false);
    expect(freeScanCapKind(null)).toBeNull();
  });
});
