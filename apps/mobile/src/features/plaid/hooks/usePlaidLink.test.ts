/**
 * Unit Tests: usePlaidLink Hook
 *
 * Tests the Plaid Link integration hook:
 * - Transaction months configuration
 * - Link token fetching
 * - Error handling
 * - State management
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

// Mock Firebase modules first (before any imports that might use it)
vi.mock('firebase/app', () => ({
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({
    currentUser: null,
    onAuthStateChanged: vi.fn(),
  })),
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
  connectAuthEmulator: vi.fn(),
}));

vi.mock('firebase/storage', () => ({
  getStorage: vi.fn(() => ({})),
}));

// Mock fetchWithAuth
const mockFetch = vi.fn();
vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: (...args: unknown[]) => mockFetch(...args),
}));

const presentError = vi.fn();
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    presentError,
    presentSuccess: vi.fn(),
    presentWarning: vi.fn(),
    presentInfo: vi.fn(),
  }),
}));

// Mock react-plaid-link
vi.mock('react-plaid-link', () => ({
  usePlaidLink: vi.fn(() => ({
    open: vi.fn(),
    ready: false,
  })),
}));

// Import after mocks are set up
import { usePlaidLink, type TransactionMonths } from './usePlaidLink';

describe('usePlaidLink', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('TransactionMonths Type', () => {
    it('should only allow 3, 6, or 12 as valid values', () => {
      // Type check: these should compile without error
      const validMonths: TransactionMonths[] = [3, 6, 12];
      expect(validMonths).toEqual([3, 6, 12]);
    });
  });

  describe('Initial State', () => {
    it('should start with loading false and no error', () => {
      const { result } = renderHook(() => usePlaidLink());

      expect(result.current.loading).toBe(false);
      expect(result.current.error).toBeNull();
    });

    it('should have ready false initially (no link token yet)', () => {
      const { result } = renderHook(() => usePlaidLink());

      expect(result.current.ready).toBe(false);
    });
  });

  describe('Link Token Fetching', () => {
    it('should send transactionMonths in request body when specified', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            linkToken: 'link-sandbox-test',
            expiration: '2025-01-01T00:00:00Z',
          }),
      });

      const { result } = renderHook(() =>
        usePlaidLink({ transactionMonths: 12 }),
      );

      await act(async () => {
        await result.current.openLink();
      });

      expect(mockFetch).toHaveBeenCalledWith(
        '/api/plaid/create-link-token',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({ transactionMonths: 12 }),
        }),
      );
    });

    it('should default to 6 months when transactionMonths not specified', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            linkToken: 'link-sandbox-test',
            expiration: '2025-01-01T00:00:00Z',
          }),
      });

      const { result } = renderHook(() => usePlaidLink());

      await act(async () => {
        await result.current.openLink();
      });

      expect(mockFetch).toHaveBeenCalledWith(
        '/api/plaid/create-link-token',
        expect.objectContaining({
          body: JSON.stringify({ transactionMonths: 6 }),
        }),
      );
    });

    it('should set loading to true while fetching', async () => {
      let resolvePromise: (value: unknown) => void;
      const pendingPromise = new Promise((resolve) => {
        resolvePromise = resolve;
      });

      mockFetch.mockReturnValueOnce(pendingPromise);

      const { result } = renderHook(() => usePlaidLink());

      // Start the fetch but don't wait for it
      act(() => {
        result.current.openLink();
      });

      // Should be loading
      expect(result.current.loading).toBe(true);

      // Complete the fetch
      await act(async () => {
        resolvePromise!({
          ok: true,
          json: () =>
            Promise.resolve({
              linkToken: 'link-sandbox-test',
              expiration: '2025-01-01T00:00:00Z',
            }),
        });
      });

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });
    });
  });

  describe('Error Handling', () => {
    it('should set error for 403 Premium required response', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: () => Promise.resolve({}),
      });

      const { result } = renderHook(() => usePlaidLink());

      await act(async () => {
        await result.current.openLink();
      });

      expect(result.current.error).toBeInstanceOf(Error);
      expect(result.current.error?.message).toBe(
        'Premium subscription required for bank connections',
      );
    });

    it('should set error with server message on failure', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: () => Promise.resolve({ message: 'Server error occurred' }),
      });

      const { result } = renderHook(() => usePlaidLink());

      await act(async () => {
        await result.current.openLink();
      });

      expect(result.current.error?.message).toBe('Server error occurred');
    });

    it('toasts the account-cap message from a 409 JSON envelope', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 409,
        json: () =>
          Promise.resolve({
            error:
              'You can connect up to 2 bank accounts. Disconnect one to add another.',
            code: 'PLAID_ACCOUNT_LIMIT',
            message:
              'You can connect up to 2 bank accounts. Disconnect one to add another.',
          }),
      });

      const { result } = renderHook(() => usePlaidLink());

      await act(async () => {
        await result.current.openLink();
      });

      expect(result.current.error?.message).toContain(
        'You can connect up to 2 bank accounts',
      );
      expect(presentError).toHaveBeenCalledWith(
        expect.stringContaining('You can connect up to 2 bank accounts'),
      );
    });

    it('should reset error with resetError', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: () => Promise.resolve({ message: 'Error' }),
      });

      const { result } = renderHook(() => usePlaidLink());

      await act(async () => {
        await result.current.openLink();
      });

      expect(result.current.error).not.toBeNull();

      act(() => {
        result.current.resetError();
      });

      expect(result.current.error).toBeNull();
    });
  });

  describe('Options Handling', () => {
    it('should accept 3 months as transactionMonths', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            linkToken: 'link-sandbox-test',
            expiration: '2025-01-01T00:00:00Z',
          }),
      });

      const { result } = renderHook(() =>
        usePlaidLink({ transactionMonths: 3 }),
      );

      await act(async () => {
        await result.current.openLink();
      });

      expect(mockFetch).toHaveBeenCalledWith(
        '/api/plaid/create-link-token',
        expect.objectContaining({
          body: JSON.stringify({ transactionMonths: 3 }),
        }),
      );
    });

    it('should accept 12 months as transactionMonths', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            linkToken: 'link-sandbox-test',
            expiration: '2025-01-01T00:00:00Z',
          }),
      });

      const { result } = renderHook(() =>
        usePlaidLink({ transactionMonths: 12 }),
      );

      await act(async () => {
        await result.current.openLink();
      });

      expect(mockFetch).toHaveBeenCalledWith(
        '/api/plaid/create-link-token',
        expect.objectContaining({
          body: JSON.stringify({ transactionMonths: 12 }),
        }),
      );
    });
  });
});
