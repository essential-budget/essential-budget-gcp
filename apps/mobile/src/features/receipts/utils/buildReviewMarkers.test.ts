/**
 * Build review markers (receipt-first workflow, D6 prompt discipline):
 * the per-budget auto-open and last-reviewed markers behind Setup's
 * first-entry auto-open and change badge.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  hasAutoOpenedBuildReview,
  hasNewReceiptsSinceReview,
  lastReviewedReceiptCount,
  recordBuildReviewAutoOpened,
  recordBuildReviewSeen,
} from './buildReviewMarkers';

beforeEach(() => {
  localStorage.clear();
});

describe('auto-open marker', () => {
  it('is unset until recorded, then persists per budget', () => {
    expect(hasAutoOpenedBuildReview('b1')).toBe(false);
    recordBuildReviewAutoOpened('b1');
    expect(hasAutoOpenedBuildReview('b1')).toBe(true);
    // Per budget: another budget is untouched.
    expect(hasAutoOpenedBuildReview('b2')).toBe(false);
  });

  it('survives via localStorage (a new page load reads the same key)', () => {
    recordBuildReviewAutoOpened('b1');
    expect(localStorage.getItem('receiptBuild.autoOpened.b1')).toBe('true');
  });
});

describe('last-reviewed marker', () => {
  it('is null until recorded, then returns the recorded count per budget', () => {
    expect(lastReviewedReceiptCount('b1')).toBeNull();
    recordBuildReviewSeen('b1', 23);
    expect(lastReviewedReceiptCount('b1')).toBe(23);
    expect(lastReviewedReceiptCount('b2')).toBeNull();
  });

  it('a later review overwrites the baseline', () => {
    recordBuildReviewSeen('b1', 23);
    recordBuildReviewSeen('b1', 30);
    expect(lastReviewedReceiptCount('b1')).toBe(30);
  });

  it('ignores a corrupt stored value', () => {
    localStorage.setItem('receiptBuild.reviewedReceipts.b1', 'not-a-number');
    expect(lastReviewedReceiptCount('b1')).toBeNull();
  });
});

describe('private mode (localStorage throws): in-session fallback', () => {
  // Distinct budget ids per case: the module-level session fallback survives
  // across tests by design (that IS the fallback's job).
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const throwStorage = () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
  };

  it('an unrecorded auto-open reads false, never crashes', () => {
    throwStorage();
    expect(hasAutoOpenedBuildReview('pm-fresh')).toBe(false);
    expect(lastReviewedReceiptCount('pm-fresh')).toBeNull();
  });

  it('the auto-open still fires only once within the session', () => {
    throwStorage();
    recordBuildReviewAutoOpened('pm-auto');
    expect(hasAutoOpenedBuildReview('pm-auto')).toBe(true);
  });

  it('the last-reviewed baseline still works within the session', () => {
    throwStorage();
    recordBuildReviewSeen('pm-review', 23);
    expect(lastReviewedReceiptCount('pm-review')).toBe(23);
    expect(hasNewReceiptsSinceReview('pm-review', 23)).toBe(false);
    expect(hasNewReceiptsSinceReview('pm-review', 24)).toBe(true);
  });
});

describe('hasNewReceiptsSinceReview (the badge rule, D6)', () => {
  it('true when this device has never reviewed (marker null)', () => {
    expect(hasNewReceiptsSinceReview('b1', 5)).toBe(true);
  });

  it('false right after a review at the same count', () => {
    recordBuildReviewSeen('b1', 23);
    expect(hasNewReceiptsSinceReview('b1', 23)).toBe(false);
  });

  it('true only when receipts EXCEED the reviewed baseline', () => {
    recordBuildReviewSeen('b1', 23);
    expect(hasNewReceiptsSinceReview('b1', 24)).toBe(true);
    // Fewer receipts (deletions) are not "new receipts".
    expect(hasNewReceiptsSinceReview('b1', 20)).toBe(false);
  });
});
