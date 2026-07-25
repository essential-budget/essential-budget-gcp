/**
 * recapPeriods tests (Plan 2, Phase 2.0c): labels plus the period-key math
 * for the toolbar arrows, over an injected now (no real-clock dependency).
 */

import { describe, it, expect } from 'vitest';
import {
  recapPeriodLabel,
  recapTitle,
  monthKeyAtOffset,
  yearKeyAtOffset,
} from './recapPeriods';

describe('recapPeriods', () => {
  it('labels months and years', () => {
    expect(recapPeriodLabel('month', '2025-05')).toBe('May 2025');
    expect(recapPeriodLabel('year', '2025')).toBe('2025');
    expect(recapTitle('month', '2025-05')).toBe('Your May 2025 in Receipts');
    expect(recapTitle('year', '2025')).toBe('Your 2025 in Receipts');
  });

  it('monthKeyAtOffset walks whole months, crossing years', () => {
    const now = new Date(2026, 5, 13); // June 2026
    expect(monthKeyAtOffset(now, 0)).toBe('2026-06');
    expect(monthKeyAtOffset(now, -1)).toBe('2026-05');
    expect(monthKeyAtOffset(now, -6)).toBe('2025-12');
    expect(monthKeyAtOffset(now, -18)).toBe('2024-12');
  });

  it('yearKeyAtOffset walks whole years', () => {
    const now = new Date(2026, 5, 13);
    expect(yearKeyAtOffset(now, 0)).toBe('2026');
    expect(yearKeyAtOffset(now, -1)).toBe('2025');
    expect(yearKeyAtOffset(now, -5)).toBe('2021');
  });
});
