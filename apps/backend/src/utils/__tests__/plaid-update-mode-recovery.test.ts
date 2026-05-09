/**
 * Unit tests for the Plaid update-mode recoverability predicate.
 *
 * The set of Plaid item-error codes that indicate "update mode cannot
 * recover this item; the user must re-link the bank from scratch" is
 * documented at https://plaid.com/docs/errors/item/. The predicate is
 * extracted from the /refresh-link-token route so a regression on the
 * code list (a new code added without updating the route, or one
 * accidentally removed) fails this test rather than reaching production
 * as a generic 500 in front of a user trying to fix their bank.
 */

import { describe, it, expect } from 'bun:test';
import {
  isUpdateModeUnrecoverable,
  PLAID_UPDATE_MODE_UNRECOVERABLE_CODES,
} from '../plaid-update-mode-recovery';

describe('isUpdateModeUnrecoverable', () => {
  it('returns true for USER_PERMISSION_REVOKED', () => {
    // The single most common case: user revoked permission at the bank
    // (via Plaid Portal or directly with the institution). Plaid docs:
    //   "If you encounter an error when attempting to create a Link
    //    token for update mode on an Item with revoked permissions,
    //    create a fresh Link token for the user."
    expect(isUpdateModeUnrecoverable('USER_PERMISSION_REVOKED')).toBe(true);
  });

  it('returns true for ITEM_NOT_FOUND', () => {
    // Item removed or access revoked server-side. Plaid docs list
    // "Fresh Link: Yes" for this code.
    expect(isUpdateModeUnrecoverable('ITEM_NOT_FOUND')).toBe(true);
  });

  it('returns true for ITEM_LOCKED', () => {
    // Account locked at the institution after repeated failed attempts.
    // Plaid docs list "Update Mode: No, Fresh Link: Yes (different
    // account)." User cannot recover until the lock clears with the
    // bank, but a fresh Link is the in-app path forward.
    expect(isUpdateModeUnrecoverable('ITEM_LOCKED')).toBe(true);
  });

  it('returns true for ITEM_NOT_SUPPORTED', () => {
    expect(isUpdateModeUnrecoverable('ITEM_NOT_SUPPORTED')).toBe(true);
  });

  it('returns true for ITEM_CONCURRENTLY_DELETED', () => {
    expect(isUpdateModeUnrecoverable('ITEM_CONCURRENTLY_DELETED')).toBe(true);
  });

  it('returns false for ITEM_LOGIN_REQUIRED', () => {
    // The canonical update-mode-recoverable code. Goes through the
    // refresh-link-token + verify-update flow. Must NOT trigger the
    // fresh-link fallback or users with routine session expirations
    // would be told to disconnect and re-add their bank unnecessarily.
    expect(isUpdateModeUnrecoverable('ITEM_LOGIN_REQUIRED')).toBe(false);
  });

  it('returns false for ACCESS_NOT_GRANTED', () => {
    // Plaid docs explicitly list this as recoverable via update mode.
    expect(isUpdateModeUnrecoverable('ACCESS_NOT_GRANTED')).toBe(false);
  });

  it('returns false for INVALID_CREDENTIALS', () => {
    // User can retry update mode with correct credentials.
    expect(isUpdateModeUnrecoverable('INVALID_CREDENTIALS')).toBe(false);
  });

  it('returns false for unrelated transient errors (rate limit, institution down)', () => {
    // These are handled by separate error mappings before reaching this
    // predicate; the predicate must not classify them as fresh-link cases.
    expect(isUpdateModeUnrecoverable('RATE_LIMIT_EXCEEDED')).toBe(false);
    expect(isUpdateModeUnrecoverable('INSTITUTION_DOWN')).toBe(false);
    expect(isUpdateModeUnrecoverable('INSTITUTION_NOT_RESPONDING')).toBe(false);
  });

  it('returns false for unknown error codes', () => {
    // Forward-compatibility: a code Plaid adds that we have not yet
    // catalogued must default to the generic 500 path so we surface
    // the unhandled state in monitoring rather than silently telling
    // users their bank is unrecoverable.
    expect(isUpdateModeUnrecoverable('SOME_FUTURE_CODE')).toBe(false);
    expect(isUpdateModeUnrecoverable('')).toBe(false);
    expect(isUpdateModeUnrecoverable('UNKNOWN_ERROR')).toBe(false);
  });

  it('exposes the code set for documentation and audit', () => {
    // Pinning the exact set so adding or removing a code shows up in a
    // diff and forces the author to update the test list.
    expect(Array.from(PLAID_UPDATE_MODE_UNRECOVERABLE_CODES).sort()).toEqual([
      'ITEM_CONCURRENTLY_DELETED',
      'ITEM_LOCKED',
      'ITEM_NOT_FOUND',
      'ITEM_NOT_SUPPORTED',
      'USER_PERMISSION_REVOKED',
    ]);
  });
});
