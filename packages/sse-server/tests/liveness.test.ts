import { describe, it, expect } from 'vitest';
import {
  livenessDigest,
  livenessKey,
  isValidConnectionId,
  isValidConnectionIdForUser,
  LIVENESS_KEY_PREFIX,
  MAX_CONNECTION_ID_LENGTH,
} from '../src/core/liveness.js';

describe('liveness primitives', () => {
  describe('livenessDigest / livenessKey (golden vector)', () => {
    // Pins the exact key format. The ping route and the reaper both derive
    // keys through livenessKey(); if either the hash input order, the
    // separator, or the encoding changes, this vector breaks and catches the
    // drift before the two call sites silently stop agreeing.
    const connectionId = 'fbuid123_1700000000000_abc123';
    const firebaseUid = 'fbuid123';
    const EXPECTED_DIGEST = '0eETPMpat2n0je-TDcfWOg8AbhqflpEM5LJqI6Z2Soo';

    it('produces the pinned digest', () => {
      expect(livenessDigest(connectionId, firebaseUid)).toBe(EXPECTED_DIGEST);
    });

    it('produces the pinned key', () => {
      expect(livenessKey(connectionId, firebaseUid)).toBe(
        `${LIVENESS_KEY_PREFIX}${EXPECTED_DIGEST}`,
      );
    });

    it('is base64url (no +, /, or = padding)', () => {
      const digest = livenessDigest(connectionId, firebaseUid);
      expect(digest).not.toMatch(/[+/=]/);
    });

    it('is deterministic for the same inputs', () => {
      expect(livenessKey(connectionId, firebaseUid)).toBe(
        livenessKey(connectionId, firebaseUid),
      );
    });

    it('differs when connectionId differs', () => {
      expect(livenessKey('fbuid123_1_x', firebaseUid)).not.toBe(
        livenessKey('fbuid123_2_x', firebaseUid),
      );
    });

    it('differs when firebaseUid differs', () => {
      expect(livenessKey(connectionId, 'fbuid123')).not.toBe(
        livenessKey(connectionId, 'fbuid124'),
      );
    });

    it('separates the two fields (adjacent concatenation would collide)', () => {
      // Real ids/uids never contain the NUL separator, but the separator is
      // what makes ('fbuid1', '23_x') distinct from ('fbuid12', '3_x').
      expect(livenessDigest('fbuid1', '23_x')).not.toBe(
        livenessDigest('fbuid12', '3_x'),
      );
    });
  });

  describe('isValidConnectionId', () => {
    const uid = 'fbuid123';

    it('accepts a server-shaped id', () => {
      expect(isValidConnectionId(`${uid}_1700000000000_abc`)).toBe(true);
    });

    it('accepts an opaque id without a uid prefix', () => {
      expect(isValidConnectionId('opaque-connection-id')).toBe(true);
    });

    it('does not perform ownership checks', () => {
      expect(isValidConnectionId('otheruid_1700000000000_abc')).toBe(true);
    });

    it('rejects an empty string', () => {
      expect(isValidConnectionId('')).toBe(false);
    });

    it('rejects a non-string', () => {
      expect(isValidConnectionId(12345)).toBe(false);
      expect(isValidConnectionId(null)).toBe(false);
      expect(isValidConnectionId(undefined)).toBe(false);
      expect(isValidConnectionId({})).toBe(false);
    });

    it('rejects an over-length id', () => {
      const tooLong = `${uid}_` + 'x'.repeat(MAX_CONNECTION_ID_LENGTH);
      expect(isValidConnectionId(tooLong)).toBe(false);
    });

    it('accepts an id exactly at the length bound', () => {
      const prefix = `${uid}_`;
      const atBound =
        prefix + 'x'.repeat(MAX_CONNECTION_ID_LENGTH - prefix.length);
      expect(atBound.length).toBe(MAX_CONNECTION_ID_LENGTH);
      expect(isValidConnectionId(atBound)).toBe(true);
    });
  });

  describe('isValidConnectionIdForUser', () => {
    const uid = 'fbuid123';

    it('accepts a server-shaped id owned by the user', () => {
      expect(isValidConnectionIdForUser(`${uid}_1700000000000_abc`, uid)).toBe(
        true,
      );
    });

    it('rejects an id owned by another user', () => {
      expect(
        isValidConnectionIdForUser('otheruid_1700000000000_abc', uid),
      ).toBe(false);
    });

    it('rejects the uid without the underscore separator', () => {
      // "fbuid1234" starts with "fbuid123" but is a different uid; requiring
      // the trailing underscore prevents a prefix-substring false positive.
      expect(isValidConnectionIdForUser(`${uid}extra_1_a`, uid)).toBe(false);
    });
  });
});
