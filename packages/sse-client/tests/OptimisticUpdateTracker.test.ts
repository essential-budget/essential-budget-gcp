import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { OptimisticUpdateTracker } from '../src/core/OptimisticUpdateTracker.js';

describe('OptimisticUpdateTracker', () => {
  let tracker: OptimisticUpdateTracker;

  beforeEach(() => {
    tracker = new OptimisticUpdateTracker();
  });

  describe('track', () => {
    it('returns incrementing version numbers', () => {
      const v1 = tracker.track('account', 'a1');
      const v2 = tracker.track('account', 'a2');
      const v3 = tracker.track('item', 'i1');

      expect(v2).toBeGreaterThan(v1);
      expect(v3).toBeGreaterThan(v2);
    });

    it('overwrites tracking for the same entity', () => {
      const v1 = tracker.track('account', 'a1');
      const v2 = tracker.track('account', 'a1');

      expect(v2).toBeGreaterThan(v1);
      expect(tracker.getTrackedCount()).toBe(1);
    });

    it('increments tracked count for different entities', () => {
      tracker.track('account', 'a1');
      tracker.track('account', 'a2');
      tracker.track('item', 'i1');

      expect(tracker.getTrackedCount()).toBe(3);
    });
  });

  describe('rollback', () => {
    it('returns true when version matches (safe to rollback)', () => {
      const version = tracker.track('account', 'a1');
      const result = tracker.rollback('account', 'a1', version);

      expect(result).toBe(true);
      expect(tracker.getTrackedCount()).toBe(0);
    });

    it('returns false when version is stale (another track happened)', () => {
      const v1 = tracker.track('account', 'a1');
      // Simulate SSE event causing a re-track with a newer version
      tracker.track('account', 'a1');

      const result = tracker.rollback('account', 'a1', v1);

      expect(result).toBe(false);
      // The entry should still exist (newer version is still tracked)
      expect(tracker.getTrackedCount()).toBe(1);
    });

    it('returns false when entity is not tracked', () => {
      const result = tracker.rollback('account', 'nonexistent', 1);

      expect(result).toBe(false);
    });

    it('removes entry on successful rollback', () => {
      const version = tracker.track('account', 'a1');
      tracker.rollback('account', 'a1', version);

      // Rolling back again should fail — entry was already removed
      const secondRollback = tracker.rollback('account', 'a1', version);
      expect(secondRollback).toBe(false);
    });
  });

  describe('confirm', () => {
    it('removes the entity from tracking', () => {
      tracker.track('account', 'a1');
      expect(tracker.getTrackedCount()).toBe(1);

      tracker.confirm('account', 'a1');
      expect(tracker.getTrackedCount()).toBe(0);
    });

    it('is a no-op for untracked entity', () => {
      // Should not throw
      tracker.confirm('account', 'nonexistent');
      expect(tracker.getTrackedCount()).toBe(0);
    });

    it('makes subsequent rollback return false', () => {
      const version = tracker.track('account', 'a1');
      tracker.confirm('account', 'a1');

      const result = tracker.rollback('account', 'a1', version);
      expect(result).toBe(false);
    });
  });

  describe('auto-cleanup after MAX_AGE_MS', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('removes entries older than 60 seconds when a new track triggers cleanup', () => {
      tracker.track('account', 'old-1');
      tracker.track('account', 'old-2');
      expect(tracker.getTrackedCount()).toBe(2);

      // Advance time past MAX_AGE_MS (60s)
      vi.advanceTimersByTime(61_000);

      // Trigger cleanup by tracking a new entry
      tracker.track('account', 'new-1');

      // Old entries should be cleaned up, only the new one remains
      expect(tracker.getTrackedCount()).toBe(1);
    });

    it('keeps entries that are still within the age limit', () => {
      tracker.track('account', 'a1');

      // Advance time, but not past MAX_AGE_MS
      vi.advanceTimersByTime(30_000);

      // Trigger cleanup
      tracker.track('account', 'a2');

      // Both should still exist
      expect(tracker.getTrackedCount()).toBe(2);
    });
  });

  describe('clear', () => {
    it('removes all tracked entries and resets version counter', () => {
      tracker.track('account', 'a1');
      tracker.track('item', 'i1');
      expect(tracker.getTrackedCount()).toBe(2);

      tracker.clear();

      expect(tracker.getTrackedCount()).toBe(0);

      // After clear, versions start from 1 again
      const v1 = tracker.track('account', 'a1');
      expect(v1).toBe(1);
    });
  });

  describe('getTrackedCount', () => {
    it('returns 0 for empty tracker', () => {
      expect(tracker.getTrackedCount()).toBe(0);
    });

    it('reflects the correct count after mixed operations', () => {
      tracker.track('account', 'a1');
      tracker.track('account', 'a2');
      tracker.track('item', 'i1');
      expect(tracker.getTrackedCount()).toBe(3);

      tracker.confirm('account', 'a1');
      expect(tracker.getTrackedCount()).toBe(2);

      const v = tracker.track('item', 'i1'); // overwrite existing
      expect(tracker.getTrackedCount()).toBe(2);

      tracker.rollback('item', 'i1', v);
      expect(tracker.getTrackedCount()).toBe(1);
    });
  });
});
