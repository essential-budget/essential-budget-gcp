/**
 * Unit tests for the usePlaidTransactions hook, focused on the 409 ITEM_LOGIN_REQUIRED
 * contract.
 *
 * Pinning: when the backend returns 409 with the flat error payload
 *   { error: '...', code: 'ITEM_LOGIN_REQUIRED', itemId, institutionName }
 * the hook must surface an ITEM_LOGIN_REQUIRED error carrying the item id
 * and institution name so the UI can render the friendly Reconnect prompt.
 *
 * Before the fix, the hook expected `errorData.message` to be a JSON-encoded
 * string (a contract no backend route ever produced) and silently fell
 * through to a generic error, swallowing the prompt.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({ currentUser: null, onAuthStateChanged: vi.fn() })),
  GoogleAuthProvider: vi.fn(() => ({ setCustomParameters: vi.fn() })),
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

const mockFetch = vi.fn();
vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: (...args: unknown[]) => mockFetch(...args),
}));

const presentSuccess = vi.fn();
const presentWarning = vi.fn();
const presentError = vi.fn();
const presentInfo = vi.fn();
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    presentSuccess,
    presentWarning,
    presentError,
    presentInfo,
  }),
}));

import { usePlaidTransactions } from './usePlaidTransactions';

describe('usePlaidTransactions — error handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('surfaces ITEM_LOGIN_REQUIRED on 409 with the flat error payload', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: () =>
        Promise.resolve({
          error: 'Bank connection requires re-authentication',
          code: 'ITEM_LOGIN_REQUIRED',
          itemId: 'item-uuid-1',
          institutionName: 'Chase',
        }),
    });

    const { result } = renderHook(() => usePlaidTransactions());

    let response: any;
    await act(async () => {
      response = await result.current.fetchTransactions({
        accountIds: ['00000000-0000-4000-a000-000000000001'],
      });
    });

    // The fetch result is a discriminated union the caller branches on
    // synchronously, separate from the in-component `error` state used
    // for in-place rendering. Both must reflect the typed error.
    expect(response.kind).toBe('error');
    expect(response.error).toEqual({
      type: 'ITEM_LOGIN_REQUIRED',
      message: 'Your Chase connection needs to be updated',
      itemId: 'item-uuid-1',
      institutionName: 'Chase',
    });
    expect(result.current.error).toEqual(response.error);
  });

  it('falls back to a generic message if 409 lacks the ITEM_LOGIN_REQUIRED code', async () => {
    // A 409 without the code field shouldn't be misclassified as a reauth
    // prompt — that would put the user in front of a Reconnect button for
    // an unrelated conflict (e.g. version conflict).
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: () => Promise.resolve({ error: 'Some other 409', code: 'OTHER' }),
    });

    const { result } = renderHook(() => usePlaidTransactions());

    await act(async () => {
      await result.current.fetchTransactions({
        accountIds: ['00000000-0000-4000-a000-000000000001'],
      });
    });

    expect(result.current.error?.type).toBe('GENERIC');
    expect(result.current.error?.message).toContain('Some other 409');
  });

  it('surfaces RATE_LIMIT on 429', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 429,
      json: () => Promise.resolve({ error: 'Too many requests' }),
    });

    const { result } = renderHook(() => usePlaidTransactions());

    await act(async () => {
      await result.current.fetchTransactions({
        accountIds: ['00000000-0000-4000-a000-000000000001'],
      });
    });

    expect(result.current.error?.type).toBe('RATE_LIMIT');
    expect(presentWarning).toHaveBeenCalled();
  });

  it('surfaces a generic error when the response shape is unrecognised', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: () => Promise.resolve({}),
    });

    const { result } = renderHook(() => usePlaidTransactions());

    await act(async () => {
      await result.current.fetchTransactions({
        accountIds: ['00000000-0000-4000-a000-000000000001'],
      });
    });

    expect(result.current.error?.type).toBe('GENERIC');
    expect(result.current.error?.message).toBe('Failed to fetch transactions');
  });

  it('accepts up to 5 account IDs (matches backend schema and BudgetCreateDialog selector)', async () => {
    // The backend FetchTransactionsRequestSchema and the
    // PlaidAccountSelector in BudgetCreateDialog both cap at 5 accounts.
    // The earlier client cap of 3 (inherited from a stale selector
    // default) prevented users with 4 or 5 linked accounts from ever
    // syncing. See P2 in
    // docs/code-reviews/2026-05-07-plaid-pending-changes-review.md.
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          accounts: [],
          transactions: [],
          summary: { totalFetched: 0, newCount: 0, duplicateCount: 0 },
        }),
    });

    const { result } = renderHook(() => usePlaidTransactions());

    let response: any;
    await act(async () => {
      response = await result.current.fetchTransactions({
        accountIds: [
          '00000000-0000-4000-a000-000000000001',
          '00000000-0000-4000-a000-000000000002',
          '00000000-0000-4000-a000-000000000003',
          '00000000-0000-4000-a000-000000000004',
          '00000000-0000-4000-a000-000000000005',
        ],
      });
    });

    expect(response.kind).toBe('ok');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('rejects 6 or more account IDs with a typed GENERIC error', async () => {
    const { result } = renderHook(() => usePlaidTransactions());

    let response: any;
    await act(async () => {
      response = await result.current.fetchTransactions({
        accountIds: [
          '00000000-0000-4000-a000-000000000001',
          '00000000-0000-4000-a000-000000000002',
          '00000000-0000-4000-a000-000000000003',
          '00000000-0000-4000-a000-000000000004',
          '00000000-0000-4000-a000-000000000005',
          '00000000-0000-4000-a000-000000000006',
        ],
      });
    });

    expect(response.kind).toBe('error');
    expect(response.error.type).toBe('GENERIC');
    expect(response.error.message).toMatch(/maximum 5/i);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
