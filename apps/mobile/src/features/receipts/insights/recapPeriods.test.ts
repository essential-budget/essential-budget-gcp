/**
 * recapPeriods tests (Plan 2, Phase 2.0c): labels plus the "which period do we
 * feature" logic over an injected now (no real-clock dependency).
 */

import { describe, it, expect } from 'vitest';
import {
  recapPeriodLabel,
  recapTitle,
  lastCompletedMonthKey,
  featuredYearKey,
} from './recapPeriods';

describe('recapPeriods', () => {
  it('labels months and years', () => {
    expect(recapPeriodLabel('month', '2025-05')).toBe('May 2025');
    expect(recapPeriodLabel('year', '2025')).toBe('2025');
    expect(recapTitle('month', '2025-05')).toBe('Your May 2025 in Receipts');
    expect(recapTitle('year', '2025')).toBe('Your 2025 in Receipts');
  });

  it('lastCompletedMonthKey rolls back to the prior month, crossing the year', () => {
    expect(lastCompletedMonthKey(new Date(2026, 5, 13))).toBe('2026-05'); // Jun -> May
    expect(lastCompletedMonthKey(new Date(2026, 0, 5))).toBe('2025-12'); // Jan -> prior Dec
  });

  it('featuredYearKey: January features the year just ended, otherwise current', () => {
    expect(featuredYearKey(new Date(2026, 0, 15))).toBe('2025'); // January
    expect(featuredYearKey(new Date(2026, 5, 15))).toBe('2026'); // mid-year preview
  });
});
