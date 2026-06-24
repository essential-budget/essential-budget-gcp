/**
 * Unit Tests: scan-quota display helpers. Free tier shows an "X of N scans left"
 * count line; premium has no count cap (bounded by the shared monthly AI
 * budget) so it gets no line, and the free scan-cap drives the paywall.
 */

import { describe, it, expect } from 'vitest';
import { scanQuotaLabel, scanQuotaColor, isAtFreeScanCap } from './scanQuota';

describe('scanQuotaLabel', () => {
  it('reads the free monthly allowance as a count', () => {
    expect(
      scanQuotaLabel({
        canScan: true,
        used: 2,
        limit: 5,
        remaining: 3,
        isPremium: false,
      }),
    ).toBe('3 of 5 scans left this month');
  });

  it('returns null for premium (no count line; budget lives in the menu meter)', () => {
    expect(
      scanQuotaLabel({
        canScan: true,
        used: null,
        limit: null,
        remaining: null,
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
        used: 1,
        limit: 5,
        remaining: 4,
        isPremium: false,
      }),
    ).toBe('medium');
  });

  it('a free user on their last scan warns', () => {
    expect(
      scanQuotaColor({
        canScan: true,
        used: 4,
        limit: 5,
        remaining: 1,
        isPremium: false,
      }),
    ).toBe('warning');
  });

  it('free exhausted is danger', () => {
    expect(
      scanQuotaColor({
        canScan: false,
        used: 5,
        limit: 5,
        remaining: 0,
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
        isPremium: true,
      }),
    ).toBe('danger');
  });
});

describe('isAtFreeScanCap', () => {
  it('true once a free user has no scans left (the paywall moment)', () => {
    expect(
      isAtFreeScanCap({
        canScan: false,
        used: 5,
        limit: 5,
        remaining: 0,
        isPremium: false,
      }),
    ).toBe(true);
  });

  it('false while a free user still has scans', () => {
    expect(
      isAtFreeScanCap({
        canScan: true,
        used: 4,
        limit: 5,
        remaining: 1,
        isPremium: false,
      }),
    ).toBe(false);
  });

  it('false for a premium user (no count cap; the disabled button + menu meter handle it)', () => {
    expect(
      isAtFreeScanCap({
        canScan: false,
        used: null,
        limit: null,
        remaining: null,
        isPremium: true,
      }),
    ).toBe(false);
  });

  it('false while the quota is still loading (null)', () => {
    expect(isAtFreeScanCap(null)).toBe(false);
  });
});
