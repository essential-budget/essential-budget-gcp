import { describe, it, expect } from 'vitest';
import { EntityHasher } from './EntityHasher';

describe('EntityHasher', () => {
  describe('basic hashing', () => {
    it('produces consistent hash for same object', async () => {
      const obj = { name: 'Test', value: 123 };
      const hash1 = await EntityHasher.hash(obj);
      const hash2 = await EntityHasher.hash(obj);
      expect(hash1).toBe(hash2);
    });

    it('produces different hash for different objects', async () => {
      const obj1 = { name: 'Test', value: 123 };
      const obj2 = { name: 'Test', value: 456 };
      const hash1 = await EntityHasher.hash(obj1);
      const hash2 = await EntityHasher.hash(obj2);
      expect(hash1).not.toBe(hash2);
    });

    it('produces same hash regardless of key order', async () => {
      const obj1 = { a: 1, b: 2, c: 3 };
      const obj2 = { c: 3, a: 1, b: 2 };
      const hash1 = await EntityHasher.hash(obj1);
      const hash2 = await EntityHasher.hash(obj2);
      expect(hash1).toBe(hash2);
    });
  });

  describe('key exclusion', () => {
    it('excludes specified keys from hash', async () => {
      const obj1 = { name: 'Test', amount: 100, metadata: 'ignored' };
      const obj2 = { name: 'Test', amount: 100, metadata: 'different' };
      const hash1 = await EntityHasher.hash(obj1, ['metadata']);
      const hash2 = await EntityHasher.hash(obj2, ['metadata']);
      expect(hash1).toBe(hash2);
    });

    it('includes non-excluded keys in hash calculation', async () => {
      const obj1 = { name: 'Test', amount: 100 };
      const obj2 = { name: 'Test', amount: 200 };
      const hash1 = await EntityHasher.hash(obj1, ['metadata']);
      const hash2 = await EntityHasher.hash(obj2, ['metadata']);
      expect(hash1).not.toBe(hash2);
    });

    it('supports excluding multiple keys', async () => {
      const obj1 = { name: 'Test', a: 1, b: 2, c: 3 };
      const obj2 = { name: 'Test', a: 100, b: 200, c: 3 };
      const hash1 = await EntityHasher.hash(obj1, ['a', 'b']);
      const hash2 = await EntityHasher.hash(obj2, ['a', 'b']);
      expect(hash1).toBe(hash2);
    });
  });

  describe('empty value handling', () => {
    it('ignores null values', async () => {
      const obj1 = { name: 'Test' };
      const obj2 = { name: 'Test', optional: null };
      const hash1 = await EntityHasher.hash(obj1);
      const hash2 = await EntityHasher.hash(obj2);
      expect(hash1).toBe(hash2);
    });

    it('ignores empty strings', async () => {
      const obj1 = { name: 'Test' };
      const obj2 = { name: 'Test', description: '' };
      const hash1 = await EntityHasher.hash(obj1);
      const hash2 = await EntityHasher.hash(obj2);
      expect(hash1).toBe(hash2);
    });

    it('ignores empty arrays', async () => {
      const obj1 = { name: 'Test' };
      const obj2 = { name: 'Test', items: [] };
      const hash1 = await EntityHasher.hash(obj1);
      const hash2 = await EntityHasher.hash(obj2);
      expect(hash1).toBe(hash2);
    });

    it('includes non-empty arrays in hash', async () => {
      const obj1 = { name: 'Test', items: [1, 2] };
      const obj2 = { name: 'Test', items: [1, 2, 3] };
      const hash1 = await EntityHasher.hash(obj1);
      const hash2 = await EntityHasher.hash(obj2);
      expect(hash1).not.toBe(hash2);
    });
  });

  describe('schedule hash simulation', () => {
    // These tests simulate generateScheduleHash behavior:
    // const { amt: _, res: _r, del: _d, ...timingProps } = schedule;
    // return await EntityHasher.hash(timingProps);

    const baseSchedule = {
      id: 'schedule-123',
      rep: true,
      weekly: false,
      evy: 1,
      beg: '2025-01-01',
      end: null,
      hasEnd: false,
      dts: [1, 15],
      dys: [],
    };

    it('produces same hash when only excluded fields differ', async () => {
      // Simulate what generateScheduleHash does: exclude amt, res, del
      const schedule1 = { ...baseSchedule, amt: 100, res: [1, 2], del: [3] };
      const schedule2 = { ...baseSchedule, amt: 500, res: [4, 5, 6], del: [] };

      // Extract timing props (exclude amt, res, del)
      const { amt: _1, res: _r1, del: _d1, ...timing1 } = schedule1;
      const { amt: _2, res: _r2, del: _d2, ...timing2 } = schedule2;

      const hash1 = await EntityHasher.hash(timing1);
      const hash2 = await EntityHasher.hash(timing2);
      expect(hash1).toBe(hash2);
    });

    it('produces different hash when timing changes (weekly toggle)', async () => {
      const schedule1 = { ...baseSchedule, weekly: false };
      const schedule2 = { ...baseSchedule, weekly: true };

      const hash1 = await EntityHasher.hash(schedule1);
      const hash2 = await EntityHasher.hash(schedule2);
      expect(hash1).not.toBe(hash2);
    });

    it('produces different hash when interval changes', async () => {
      const schedule1 = { ...baseSchedule, evy: 1 };
      const schedule2 = { ...baseSchedule, evy: 2 };

      const hash1 = await EntityHasher.hash(schedule1);
      const hash2 = await EntityHasher.hash(schedule2);
      expect(hash1).not.toBe(hash2);
    });

    it('produces different hash when dates change', async () => {
      const schedule1 = { ...baseSchedule, dts: [1, 15] };
      const schedule2 = { ...baseSchedule, dts: [1, 20] };

      const hash1 = await EntityHasher.hash(schedule1);
      const hash2 = await EntityHasher.hash(schedule2);
      expect(hash1).not.toBe(hash2);
    });

    it('produces different hash when start date changes', async () => {
      const schedule1 = { ...baseSchedule, beg: '2025-01-01' };
      const schedule2 = { ...baseSchedule, beg: '2025-02-01' };

      const hash1 = await EntityHasher.hash(schedule1);
      const hash2 = await EntityHasher.hash(schedule2);
      expect(hash1).not.toBe(hash2);
    });

    it('produces different hash when end date changes', async () => {
      const schedule1 = { ...baseSchedule, end: '2025-12-31', hasEnd: true };
      const schedule2 = { ...baseSchedule, end: '2026-06-30', hasEnd: true };

      const hash1 = await EntityHasher.hash(schedule1);
      const hash2 = await EntityHasher.hash(schedule2);
      expect(hash1).not.toBe(hash2);
    });

    it('produces different hash when repeating flag changes', async () => {
      const schedule1 = { ...baseSchedule, rep: true };
      const schedule2 = { ...baseSchedule, rep: false };

      const hash1 = await EntityHasher.hash(schedule1);
      const hash2 = await EntityHasher.hash(schedule2);
      expect(hash1).not.toBe(hash2);
    });
  });

  describe('Date object handling', () => {
    it('produces same hash for Date objects and ISO strings', async () => {
      const date = new Date('2025-01-15T12:00:00.000Z');
      const objWithDate = { name: 'Test', created: date };
      const objWithString = { name: 'Test', created: date.toISOString() };

      const hash1 = await EntityHasher.hash(objWithDate);
      const hash2 = await EntityHasher.hash(objWithString);
      expect(hash1).toBe(hash2);
    });
  });

  describe('nested path exclusion', () => {
    it('excludes nested keys with dot notation', async () => {
      const obj1 = { user: { name: 'Test', balance: 100 } };
      const obj2 = { user: { name: 'Test', balance: 999 } };

      const hash1 = await EntityHasher.hash(obj1, ['user.balance']);
      const hash2 = await EntityHasher.hash(obj2, ['user.balance']);
      expect(hash1).toBe(hash2);
    });
  });

  describe('frontend-backend schedule hash matching', () => {
    // Helper to normalize dates to noon UTC (same as backend and frontend use)
    const toNoonUTC = (date: Date | string | null): Date | null => {
      if (!date) return null;
      const d = typeof date === 'string' ? new Date(date) : date;
      return new Date(
        Date.UTC(
          d.getUTCFullYear(),
          d.getUTCMonth(),
          d.getUTCDate(),
          12,
          0,
          0,
          0,
        ),
      );
    };

    it('produces same hash when dates are normalized to noon UTC', async () => {
      // Simulate backend: has raw date from database, normalizes to noon UTC
      const backendTimingProps = {
        rep: true,
        weekly: false,
        evy: 1,
        on: null, // Repeating schedule has no one-time date
        beg: toNoonUTC('2025-11-15'), // Database returns just date, backend normalizes
        end: null,
        hasEnd: false,
        dts: [15],
        dys: [],
      };

      // Simulate frontend: receives ISO string at noon UTC, normalizes again
      const frontendTimingProps = {
        rep: true,
        weekly: false,
        evy: 1,
        on: toNoonUTC(null), // Repeating schedule has no one-time date
        beg: toNoonUTC('2025-11-15T12:00:00.000Z'),
        end: toNoonUTC(null),
        hasEnd: false,
        dts: [15],
        dys: [],
      };

      const backendHash = await EntityHasher.hash(backendTimingProps);
      const frontendHash = await EntityHasher.hash(frontendTimingProps);
      expect(frontendHash).toBe(backendHash);
    });

    it('produces same hash even when frontend date was timezone-shifted', async () => {
      // This simulates the bug scenario: frontend Date object was converted
      // to local timezone somewhere in the chain, resulting in a different time
      const originalNoonUTC = '2025-11-15T12:00:00.000Z';

      // Simulate what happened: date got shifted 7 hours (PST offset)
      const shiftedDate = new Date('2025-11-15T19:00:00.000Z'); // 7pm UTC (wrong!)

      // Backend hash (correct noon UTC)
      const backendTimingProps = {
        rep: true,
        weekly: false,
        evy: 1,
        on: null,
        beg: toNoonUTC(originalNoonUTC),
        end: null,
        hasEnd: false,
        dts: [15],
        dys: [],
      };

      // Frontend with normalization (fixes the shifted date)
      const frontendTimingProps = {
        rep: true,
        weekly: false,
        evy: 1,
        on: toNoonUTC(null),
        beg: toNoonUTC(shiftedDate), // Even though input was wrong, normalization fixes it
        end: toNoonUTC(null),
        hasEnd: false,
        dts: [15],
        dys: [],
      };

      const backendHash = await EntityHasher.hash(backendTimingProps);
      const frontendHash = await EntityHasher.hash(frontendTimingProps);
      expect(frontendHash).toBe(backendHash);
    });
  });
});
