import { describe, expect, it } from 'vitest';
import {
  PLAID_MAX_CONNECTED_ACCOUNTS,
  atPlaidAccountLimit,
  countConnectedPlaidAccounts,
  takeAccountsUnderCap,
  wouldExceedPlaidAccountLimit,
} from './plaid-limits';

describe('Plaid account cap', () => {
  it('caps connected accounts at 2', () => {
    expect(PLAID_MAX_CONNECTED_ACCOUNTS).toBe(2);
  });

  it('treats 2 existing accounts as already at the limit', () => {
    expect(atPlaidAccountLimit(2)).toBe(true);
    expect(atPlaidAccountLimit(1)).toBe(false);
  });

  it('rejects a new bank whose accounts would pass the cap', () => {
    expect(wouldExceedPlaidAccountLimit(1, 2)).toBe(true);
    expect(wouldExceedPlaidAccountLimit(1, 1)).toBe(false);
    expect(wouldExceedPlaidAccountLimit(0, 2)).toBe(false);
  });

  it('counts accounts across every connected Item', () => {
    expect(
      countConnectedPlaidAccounts([
        { accounts: [{}, {}] },
        { accounts: [{}] },
        {},
      ]),
    ).toBe(3);
  });

  it('does not add accounts once the user is at or over the cap', () => {
    expect(takeAccountsUnderCap(2, ['a', 'b'])).toEqual([]);
    expect(takeAccountsUnderCap(3, ['a'])).toEqual([]);
    expect(takeAccountsUnderCap(1, ['a', 'b', 'c'])).toEqual(['a']);
    expect(takeAccountsUnderCap(0, ['a', 'b'])).toEqual(['a', 'b']);
  });
});
