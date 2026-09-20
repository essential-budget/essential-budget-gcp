/**
 * Unit tests for usePlaidReauth — the hook that drives the **Reconnect**
 * button on Linked Accounts rows.
 *
 * Pinning: when the backend returns a structured 422 with code
 * `NEEDS_FRESH_LINK`, the hook must surface an actionable warning toast
 * (not a generic "Failed to initialize re-authentication" danger toast)
 * pointing the user to disconnect and re-add the bank. This is the
 * documented Plaid recovery path for items where update mode is rejected
 * (USER_PERMISSION_REVOKED, ITEM_LOCKED, ITEM_NOT_FOUND, etc.).
 *
 * See https://plaid.com/docs/link/update-mode/ ("If you encounter an
 * error when attempting to create a Link token for update mode on an Item
 * with revoked permissions, create a fresh Link token for the user.")
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({ currentUser: null, onAuthStateChanged: vi.fn() })),
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

const mockFetch = vi.fn();
vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: (...args: unknown[]) => mockFetch(...args),
}));

const mockPresentToast = vi.fn();
vi.mock('@ionic/react', () => ({
  useIonToast: () => [mockPresentToast, vi.fn()],
}));

// Latest plaidConfig captured here so tests can simulate Plaid Link
// callbacks (onSuccess / onExit) via the mocked SDK without a real
// browser SDK in scope.
let lastPlaidConfig:
  | (Record<string, unknown> & {
      onSuccess?: (...args: unknown[]) => void;
      onExit?: (...args: unknown[]) => void;
    })
  | null = null;
vi.mock('react-plaid-link', () => ({
  usePlaidLink: vi.fn((config: Record<string, unknown>) => {
    lastPlaidConfig = config as typeof lastPlaidConfig;
    return {
      open: vi.fn(),
      ready: false,
    };
  }),
}));

import { usePlaidReauth } from './usePlaidReauth';

describe('usePlaidReauth — refresh-link-token response handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows an actionable warning toast on 422 NEEDS_FRESH_LINK', async () => {
    // Backend signals the bank cannot be recovered through update mode.
    // The hook must NOT throw to the danger-toast fallback — it must show
    // the actionable guidance pointing to Disconnect + re-add.
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 422,
      json: () =>
        Promise.resolve({
          error: 'This bank cannot be reconnected automatically',
          code: 'NEEDS_FRESH_LINK',
          plaidCode: 'USER_PERMISSION_REVOKED',
          itemId: 'item-uuid-1',
        }),
    });

    const { result } = renderHook(() =>
      usePlaidReauth({ itemId: 'item-uuid-1' }),
    );

    await act(async () => {
      await result.current.startReauth();
    });

    await waitFor(() => {
      expect(mockPresentToast).toHaveBeenCalled();
    });

    const toastArgs = mockPresentToast.mock.calls[0][0];
    expect(toastArgs.color).toBe('warning');
    expect(toastArgs.message).toMatch(/can't be reconnected automatically/i);
    expect(toastArgs.message).toMatch(/disconnect/i);
    expect(toastArgs.message).toMatch(/add it again/i);
    // Hook must not have left loading=true; the user can interact with
    // the rest of the UI without a hung spinner.
    expect(result.current.loading).toBe(false);
  });

  it('shows a danger toast on a generic 500', async () => {
    // Transient failures (rate limit, network, institution-down) should
    // surface the backend message in a danger toast — the user should not
    // be told to disconnect their bank when the failure is transient.
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: () =>
        Promise.resolve({ message: 'Failed to initialize re-authentication' }),
    });

    const { result } = renderHook(() =>
      usePlaidReauth({ itemId: 'item-uuid-1' }),
    );

    await act(async () => {
      await result.current.startReauth();
    });

    await waitFor(() => {
      expect(mockPresentToast).toHaveBeenCalled();
    });

    const toastArgs = mockPresentToast.mock.calls[0][0];
    expect(toastArgs.color).toBe('danger');
    expect(toastArgs.message).toMatch(/failed to initialize/i);
    expect(toastArgs.message).not.toMatch(/disconnect/i);
  });

  it('does not show any toast on a successful response (link token returned)', async () => {
    // The happy path returns a link token; toast happens later, in
    // handleSuccess after Plaid Link completes. startReauth itself
    // should not present a toast on the 200 response.
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          linkToken: 'link-update-mode-token',
          expiration: '2026-05-08T00:00:00Z',
        }),
    });

    const { result } = renderHook(() =>
      usePlaidReauth({ itemId: 'item-uuid-1' }),
    );

    await act(async () => {
      await result.current.startReauth();
    });

    expect(mockPresentToast).not.toHaveBeenCalled();
  });

  it('shows a friendly toast on a 400 from the validator (does not leak schema details)', async () => {
    // The route uses jsonValidator, which returns a clean
    // { error: 'Invalid input', details: [...] } shape on validation
    // failure. A 400 here means our payload didn't match the backend
    // schema -- a client-side bug, not something the user can fix by
    // retyping their password. Surface the friendly retry message.
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: () =>
        Promise.resolve({
          error: 'Invalid input',
          details: [
            {
              path: ['itemId'],
              code: 'invalid_format',
              message: 'Invalid item ID format',
            },
          ],
        }),
    });

    const { result } = renderHook(() =>
      usePlaidReauth({ itemId: 'item-uuid-1' }),
    );

    await act(async () => {
      await result.current.startReauth();
    });

    await waitFor(() => {
      expect(mockPresentToast).toHaveBeenCalled();
    });

    const toastArgs = mockPresentToast.mock.calls[0][0];
    expect(toastArgs.color).toBe('danger');
    expect(toastArgs.message).toMatch(/could not start the bank reconnection/i);
    expect(toastArgs.message).toMatch(/refresh and try again/i);
    // Critically: no leaked Zod / schema text.
    expect(toastArgs.message).not.toMatch(/invalid input/i);
    expect(toastArgs.message).not.toMatch(/zoderror/i);
    expect(toastArgs.message).not.toMatch(/\[object/i);
  });

  it('coerces an object-shaped backend error to a friendly fallback (no [object Object] toast)', async () => {
    // Defense-in-depth: if a future backend response happens to put an
    // object in `error` (the raw zValidator default does this with
    // ZodError), the hook must NOT pass it to new Error() unchecked --
    // that produces "[object Object]" in the toast. The current pattern
    // only honors string-typed `error`/`message` and falls through to
    // the generic copy otherwise.
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 502, // not the 400 friendly-message branch
      json: () =>
        Promise.resolve({
          success: false,
          error: { name: 'SomeError', message: 'leaked internals' },
        }),
    });

    const { result } = renderHook(() =>
      usePlaidReauth({ itemId: 'item-uuid-1' }),
    );

    await act(async () => {
      await result.current.startReauth();
    });

    await waitFor(() => {
      expect(mockPresentToast).toHaveBeenCalled();
    });

    const toastArgs = mockPresentToast.mock.calls[0][0];
    expect(toastArgs.color).toBe('danger');
    expect(toastArgs.message).not.toMatch(/\[object/i);
    expect(toastArgs.message).toMatch(/failed to start re-authentication/i);
  });

  it('treats a 422 without NEEDS_FRESH_LINK code as a generic error', async () => {
    // Forward-compat: a 422 from a different cause (e.g. a future
    // structured error we have not catalogued) must NOT be silently
    // routed into the disconnect-and-re-add path. It falls through to
    // the generic danger toast so the user sees the actual message.
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 422,
      json: () =>
        Promise.resolve({
          error: 'Some other 422',
          code: 'SOME_OTHER_CODE',
        }),
    });

    const { result } = renderHook(() =>
      usePlaidReauth({ itemId: 'item-uuid-1' }),
    );

    await act(async () => {
      await result.current.startReauth();
    });

    await waitFor(() => {
      expect(mockPresentToast).toHaveBeenCalled();
    });

    const toastArgs = mockPresentToast.mock.calls[0][0];
    expect(toastArgs.color).toBe('danger');
    expect(toastArgs.message).toBe('Some other 422');
  });
});

describe('usePlaidReauth — Plaid Link ready watchdog (KEEP 9)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lastPlaidConfig = null;
  });

  /**
   * Default-success refresh-token response so each test below can focus
   * on the post-token watchdog behavior rather than the network call.
   */
  function mockRefreshTokenOk(): void {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ linkToken: 'link-update-mode-token' }),
    });
  }

  it('after 15s without ready=true, clears loading + linkToken and shows a retry toast', async () => {
    // The watchdog scenario: Plaid SDK's `ready` callback never fires
    // (network failure, CSP block, ad-blocker). Pre-fix, `loading` would
    // stay true forever and the Reconnect button stayed disabled.
    vi.useFakeTimers();
    try {
      mockRefreshTokenOk();
      const { result } = renderHook(() =>
        usePlaidReauth({ itemId: 'item-uuid-watchdog' }),
      );

      await act(async () => {
        await result.current.startReauth();
      });
      expect(result.current.loading).toBe(true);

      // Advance just before the 15s window: watchdog must not have fired yet.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(14_999);
      });
      expect(mockPresentToast).not.toHaveBeenCalled();
      expect(result.current.loading).toBe(true);

      // Cross the 15s threshold: watchdog must fire.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2);
      });

      expect(result.current.loading).toBe(false);
      expect(mockPresentToast).toHaveBeenCalled();
      const toastArgs = mockPresentToast.mock.calls[0][0];
      expect(toastArgs.color).toBe('warning');
      expect(toastArgs.message).toMatch(/could not open/i);
      expect(toastArgs.message).toMatch(/try again/i);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels the watchdog when Plaid Link onExit fires (user cancellation)', async () => {
    vi.useFakeTimers();
    try {
      mockRefreshTokenOk();
      const { result } = renderHook(() =>
        usePlaidReauth({ itemId: 'item-uuid-exit' }),
      );

      await act(async () => {
        await result.current.startReauth();
      });

      // Simulate the Plaid SDK's exit callback (e.g. user closed the modal).
      expect(lastPlaidConfig).toBeTruthy();
      await act(async () => {
        lastPlaidConfig?.onExit?.(null);
      });

      // Even if the watchdog clock keeps ticking past 15s, the toast
      // must NOT fire -- onExit canceled it.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });

      expect(mockPresentToast).not.toHaveBeenCalled();
      expect(result.current.loading).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels the watchdog when Plaid Link onSuccess fires', async () => {
    vi.useFakeTimers();
    try {
      // First mock: refresh-link-token. Second mock: verify-update.
      mockRefreshTokenOk();
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ success: true, status: 'active' }),
      });

      const { result } = renderHook(() =>
        usePlaidReauth({ itemId: 'item-uuid-success' }),
      );

      await act(async () => {
        await result.current.startReauth();
      });

      // Simulate Plaid SDK's success callback. handleSuccess runs verifyUpdate
      // (mocked above) and then presents a success toast.
      expect(lastPlaidConfig).toBeTruthy();
      await act(async () => {
        await lastPlaidConfig?.onSuccess?.('public-token-unused', {
          institution: { name: 'Test Bank' },
        });
      });

      // Watchdog clock keeps ticking after success. The pending watchdog
      // must have been canceled, so the warning toast must never appear.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });

      // Only the success toast should have fired (1 call), never the
      // watchdog warning.
      const warningCalls = mockPresentToast.mock.calls.filter(
        (call) => call[0]?.color === 'warning',
      );
      expect(warningCalls.length).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('usePlaidReauth — unsupported-subtype info toast (KEEP 10)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lastPlaidConfig = null;
  });

  it('presents an info toast naming the count when verify-update reports unsupported accounts', async () => {
    // refresh-link-token, then verify-update returning the new
    // unsupportedAccounts field. The hook must surface the user-facing
    // explanation so the count drop is not silent.
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ linkToken: 'link-token' }),
    });
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          success: true,
          status: 'active',
          unsupportedAccountCount: 2,
          unsupportedAccounts: [
            {
              plaidAccountId: 'acct_1',
              name: 'Investment',
              subtype: 'brokerage',
            },
            { plaidAccountId: 'acct_2', name: 'Loan', subtype: 'student' },
          ],
        }),
    });

    const { result } = renderHook(() =>
      usePlaidReauth({ itemId: 'item-uuid-unsupported' }),
    );

    await act(async () => {
      await result.current.startReauth();
    });
    expect(lastPlaidConfig).toBeTruthy();
    await act(async () => {
      await lastPlaidConfig?.onSuccess?.('public-token-unused', {
        institution: { name: 'Test Bank' },
      });
    });

    // Two toasts: success first, then warning explaining the filtered count.
    const successCalls = mockPresentToast.mock.calls.filter(
      (call) => call[0]?.color === 'success',
    );
    expect(successCalls.length).toBe(1);
    const warningCalls = mockPresentToast.mock.calls.filter(
      (call) => call[0]?.color === 'warning',
    );
    expect(warningCalls.length).toBe(1);
    const warningMsg = warningCalls[0][0]?.message as string;
    expect(warningMsg).toMatch(/2 accounts/i);
    expect(warningMsg).toMatch(/checking and savings/i);
  });

  it('does not show the info toast when verify-update reports zero unsupported accounts', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ linkToken: 'link-token' }),
    });
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          success: true,
          status: 'active',
          unsupportedAccountCount: 0,
          unsupportedAccounts: [],
        }),
    });

    const { result } = renderHook(() =>
      usePlaidReauth({ itemId: 'item-uuid-clean' }),
    );

    await act(async () => {
      await result.current.startReauth();
    });
    await act(async () => {
      await lastPlaidConfig?.onSuccess?.('public-token-unused', {
        institution: { name: 'Test Bank' },
      });
    });

    const warningCalls = mockPresentToast.mock.calls.filter(
      (call) => call[0]?.color === 'warning',
    );
    expect(warningCalls.length).toBe(0);
  });

  it('presents the account-limit toast when verify-update skipped accounts over the cap', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ linkToken: 'link-token' }),
    });
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          success: true,
          status: 'active',
          unsupportedAccountCount: 0,
          unsupportedAccounts: [],
          overCapAccountCount: 1,
        }),
    });

    const { result } = renderHook(() =>
      usePlaidReauth({ itemId: 'item-uuid-over-cap' }),
    );

    await act(async () => {
      await result.current.startReauth();
    });
    await act(async () => {
      await lastPlaidConfig?.onSuccess?.('public-token-unused', {
        institution: { name: 'Test Bank' },
      });
    });

    const warningCalls = mockPresentToast.mock.calls.filter(
      (call) => call[0]?.color === 'warning',
    );
    expect(warningCalls.length).toBe(1);
    expect(warningCalls[0][0]?.message).toMatch(/up to 2 bank accounts/i);
  });
});
