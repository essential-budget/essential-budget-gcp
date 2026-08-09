/**
 * Pure unit tests for the receipt scan-quota policy (v2 pricing D1/D3): the
 * FREE tier's ONE lifetime grant of scans and parse attempts. (Premium has no
 * count cap - it is bounded by the shared monthly AI budget - so there is no
 * premium policy here. The grant-EPOCH counting itself is SQL against the
 * receipt_scan_usage ledger and is covered by the receipt-capture integration
 * suite; these tests pin the pure refusal policy and the dials.)
 */

import { describe, test, expect } from 'bun:test';
import {
  freeScanRefusal,
  RECEIPT_QUOTA_FREE_LIFETIME,
  RECEIPT_SCAN_ATTEMPT_CAP_FREE,
} from '../receipt-quota';

describe('lifetime dials (D1/D3)', () => {
  test('10 scans granted at sign-up, 20 parse attempts, attempts >= scans', () => {
    expect(RECEIPT_QUOTA_FREE_LIFETIME).toBe(10);
    expect(RECEIPT_SCAN_ATTEMPT_CAP_FREE).toBe(20);
    // The attempt cap must never be the tighter dial for a failure-free user,
    // or users with clean scans would hit a cap the UI never explains.
    expect(RECEIPT_SCAN_ATTEMPT_CAP_FREE).toBeGreaterThanOrEqual(
      RECEIPT_QUOTA_FREE_LIFETIME,
    );
  });
});

describe('freeScanRefusal (attempt vs scan counting)', () => {
  test('allows a scan while both caps have headroom', () => {
    expect(freeScanRefusal(0, 0)).toBeNull();
    expect(
      freeScanRefusal(
        RECEIPT_QUOTA_FREE_LIFETIME - 1,
        RECEIPT_SCAN_ATTEMPT_CAP_FREE - 1,
      ),
    ).toBeNull();
  });

  test('refuses at the lifetime scan cap', () => {
    expect(
      freeScanRefusal(RECEIPT_QUOTA_FREE_LIFETIME, RECEIPT_QUOTA_FREE_LIFETIME),
    ).toBe('scans');
  });

  test('a failed parse consumes an attempt but not a scan: attempts alone can refuse', () => {
    // 5 scans live ('P'/'C') but 20 attempts burned (15 failures released
    // their scan slots yet each cost an AI parse call, D3).
    expect(freeScanRefusal(5, RECEIPT_SCAN_ATTEMPT_CAP_FREE)).toBe('attempts');
  });

  test('the scan cap wins when both are exhausted (conversion surface)', () => {
    expect(
      freeScanRefusal(
        RECEIPT_QUOTA_FREE_LIFETIME,
        RECEIPT_SCAN_ATTEMPT_CAP_FREE,
      ),
    ).toBe('scans');
  });

  test('over-cap counts (race leftovers) still refuse', () => {
    expect(freeScanRefusal(RECEIPT_QUOTA_FREE_LIFETIME + 3, 0)).toBe('scans');
    expect(freeScanRefusal(0, RECEIPT_SCAN_ATTEMPT_CAP_FREE + 3)).toBe(
      'attempts',
    );
  });
});
