import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

// Mock Firebase to prevent initialization errors
vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: vi
    .fn()
    .mockImplementation(() => ({ setCustomParameters: vi.fn() })),
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

const mockFetch = vi.fn();
vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: (...args: any[]) => mockFetch(...args),
}));

vi.mock('@/config/api', () => ({
  buildApiUrl: (path: string) => `http://test${path}`,
}));

import { useBudgetAnalysis, type FileTransaction } from './useBudgetAnalysis';

function mockResponse(data: any, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(data),
  };
}

describe('useBudgetAnalysis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should initialize with null analysis and not loading', () => {
    const { result } = renderHook(() => useBudgetAnalysis());
    expect(result.current.analysis).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.dataUnchanged).toBe(false);
  });

  describe('analyze (Plaid path)', () => {
    it('should call hashOnly first, then full analysis when hash differs', async () => {
      // Phase 1: hash check
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          newFlows: [],
          updates: [],
          removals: [],
          summary: '',
          dataHash: 'abc123',
        }),
      );
      // Phase 2: full analysis
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          newFlows: [
            {
              nm: 'Netflix',
              amt: 1599,
              freq: 'monthly',
              act: 'Checking',
              typ: 'E',
              reason: 'test',
            },
          ],
          updates: [],
          removals: [],
          summary: 'Found 1 new item',
          dataHash: 'abc123',
        }),
      );

      const { result } = renderHook(() => useBudgetAnalysis());

      await act(async () => {
        await result.current.analyze('budget-123');
      });

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[0][0]).toContain('hashOnly=true');
      expect(mockFetch.mock.calls[1][0]).not.toContain('hashOnly');
      expect(result.current.analysis?.newFlows).toHaveLength(1);
      expect(result.current.loading).toBe(false);
    });

    it('should set dataUnchanged when hash matches previous analysis', async () => {
      // First analysis
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          newFlows: [],
          updates: [],
          removals: [],
          summary: '',
          dataHash: 'same-hash',
        }),
      );
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          newFlows: [],
          updates: [],
          removals: [],
          summary: 'ok',
          dataHash: 'same-hash',
        }),
      );

      const { result } = renderHook(() => useBudgetAnalysis());

      await act(async () => {
        await result.current.analyze('budget-1');
      });

      // Second analysis — same hash
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          newFlows: [],
          updates: [],
          removals: [],
          summary: '',
          dataHash: 'same-hash',
        }),
      );

      await act(async () => {
        await result.current.analyze('budget-1');
      });

      expect(result.current.dataUnchanged).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(3); // 2 for first + 1 hash check for second
    });

    it('should handle 403 gracefully', async () => {
      mockFetch.mockResolvedValueOnce(mockResponse({}, 403));

      const { result } = renderHook(() => useBudgetAnalysis());
      await act(async () => {
        await result.current.analyze('budget-no-access');
      });

      expect(result.current.analysis).toBeNull();
      expect(result.current.error).toBeNull();
    });

    it('should set error on failure', async () => {
      mockFetch.mockResolvedValueOnce(
        mockResponse({ error: 'Server error' }, 500),
      );

      const { result } = renderHook(() => useBudgetAnalysis());
      await act(async () => {
        await result.current.analyze('budget-err');
      });

      expect(result.current.error).toBeInstanceOf(Error);
      expect(result.current.error?.message).toBe('Server error');
    });
  });

  describe('analyze (file upload path)', () => {
    const fileTransactions: FileTransaction[] = [
      {
        accountName: 'Checking',
        date: '2026-03-01',
        description: 'Netflix',
        amount: -1599,
      },
      {
        accountName: 'Checking',
        date: '2026-03-15',
        description: 'Spotify',
        amount: -999,
      },
    ];

    it('should include transactions in request body', async () => {
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          newFlows: [],
          updates: [],
          removals: [],
          summary: '',
          dataHash: 'file-hash',
        }),
      );
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          newFlows: [],
          updates: [],
          removals: [],
          summary: 'ok',
          dataHash: 'file-hash',
        }),
      );

      const { result } = renderHook(() => useBudgetAnalysis());
      await act(async () => {
        await result.current.analyze('budget-file', fileTransactions);
      });

      // Both calls should include transactions body
      for (const call of mockFetch.mock.calls) {
        const options = call[1];
        expect(options.method).toBe('POST');
        expect(options.headers).toEqual({ 'Content-Type': 'application/json' });
        const body = JSON.parse(options.body);
        expect(body.transactions).toHaveLength(2);
        expect(body.transactions[0].accountName).toBe('Checking');
      }
    });

    it('should not include body when no file transactions', async () => {
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          newFlows: [],
          updates: [],
          removals: [],
          summary: '',
          dataHash: 'no-file',
        }),
      );
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          newFlows: [],
          updates: [],
          removals: [],
          summary: 'ok',
          dataHash: 'no-file',
        }),
      );

      const { result } = renderHook(() => useBudgetAnalysis());
      await act(async () => {
        await result.current.analyze('budget-plaid');
      });

      const options = mockFetch.mock.calls[0][1];
      expect(options.body).toBeUndefined();
    });
  });

  describe('forceAnalyze', () => {
    it('should skip hash check and call full analysis directly', async () => {
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          newFlows: [],
          updates: [],
          removals: [],
          summary: 'forced',
          dataHash: 'forced-hash',
        }),
      );

      const { result } = renderHook(() => useBudgetAnalysis());
      await act(async () => {
        await result.current.forceAnalyze('budget-force');
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][0]).not.toContain('hashOnly');
      expect(result.current.analysis?.summary).toBe('forced');
    });

    it('should pass file transactions when provided', async () => {
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          newFlows: [],
          updates: [],
          removals: [],
          summary: '',
          dataHash: 'x',
        }),
      );

      const txs: FileTransaction[] = [
        {
          accountName: 'A',
          date: '2026-01-01',
          description: 'Test',
          amount: -100,
        },
      ];
      const { result } = renderHook(() => useBudgetAnalysis());
      await act(async () => {
        await result.current.forceAnalyze('b', txs);
      });

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.transactions).toHaveLength(1);
    });
  });

  describe('generatePrompt', () => {
    it('should call endpoint with promptOnly=true', async () => {
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          prompt: 'Analyze these transactions...',
          dataHash: 'p1',
        }),
      );

      const { result } = renderHook(() => useBudgetAnalysis());
      let prompt: string | null = null;
      await act(async () => {
        prompt = await result.current.generatePrompt('budget-prompt');
      });

      expect(mockFetch.mock.calls[0][0]).toContain('promptOnly=true');
      expect(prompt).toBe('Analyze these transactions...');
    });

    it('should include file transactions in prompt request', async () => {
      mockFetch.mockResolvedValueOnce(
        mockResponse({ prompt: 'prompt text', dataHash: 'p2' }),
      );

      const txs: FileTransaction[] = [
        {
          accountName: 'Savings',
          date: '2026-02-01',
          description: 'Test',
          amount: -500,
        },
      ];
      const { result } = renderHook(() => useBudgetAnalysis());
      await act(async () => {
        await result.current.generatePrompt('b', txs);
      });

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.transactions).toHaveLength(1);
    });

    it('should return null on 403', async () => {
      mockFetch.mockResolvedValueOnce(mockResponse({}, 403));

      const { result } = renderHook(() => useBudgetAnalysis());
      let prompt: string | null = 'not-null';
      await act(async () => {
        prompt = await result.current.generatePrompt('b');
      });

      expect(prompt).toBeNull();
    });
  });

  describe('dismissUnchanged', () => {
    it('should clear the dataUnchanged flag', async () => {
      // Trigger dataUnchanged
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          newFlows: [],
          updates: [],
          removals: [],
          summary: '',
          dataHash: 'h',
        }),
      );
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          newFlows: [],
          updates: [],
          removals: [],
          summary: 'ok',
          dataHash: 'h',
        }),
      );

      const { result } = renderHook(() => useBudgetAnalysis());
      await act(async () => {
        await result.current.analyze('b1');
      });

      // Same hash → dataUnchanged
      mockFetch.mockResolvedValueOnce(
        mockResponse({
          newFlows: [],
          updates: [],
          removals: [],
          summary: '',
          dataHash: 'h',
        }),
      );
      await act(async () => {
        await result.current.analyze('b1');
      });
      expect(result.current.dataUnchanged).toBe(true);

      act(() => {
        result.current.dismissUnchanged();
      });
      expect(result.current.dataUnchanged).toBe(false);
    });
  });
});
