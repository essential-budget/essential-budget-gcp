/**
 * Unit tests: useReceiptAssociation (association plan, slice 5b). Covers the
 * initial proposal load, the load-error branch, an explicit reload, and the
 * confirm mutation (passes the overrides + opts through `request`, refetches on
 * success, and reports ok/failure).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const { mockGetProposal, mockConfirm, mockRequest } = vi.hoisted(() => ({
  mockGetProposal: vi.fn(),
  mockConfirm: vi.fn(),
  mockRequest: vi.fn(),
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    getProposedAssociation: mockGetProposal,
    confirmAssociation: mockConfirm,
  },
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: mockRequest }),
}));

import { useReceiptAssociation } from './useReceiptAssociation';

const proposal = {
  receiptId: 'r-1',
  buckets: [],
  needsMapping: [],
  totals: { attributed: 0 },
  canConfirm: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGetProposal.mockResolvedValue(proposal);
  // Mirror useApiRequest.request: run fn(opts), fire onSuccess, return ok.
  mockRequest.mockImplementation(async (fn: any, opts: any) => {
    try {
      const data = await fn({ correlationId: 'cid-1' });
      opts?.onSuccess?.(data);
      return { ok: true, data, error: null };
    } catch (error) {
      return { ok: false, data: null, error, offline: false };
    }
  });
  mockConfirm.mockResolvedValue({ posted: 1, resolved: 0, itemsTracked: [] });
});

it('loads the proposal on mount and clears loading', async () => {
  const { result } = renderHook(() => useReceiptAssociation('b-1', 'r-1'));
  expect(result.current.loading).toBe(true);
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.proposal).toBe(proposal);
  expect(result.current.error).toBeNull();
  // The initial load never carries draft mapping picks.
  expect(mockGetProposal).toHaveBeenCalledWith('b-1', 'r-1', undefined);
});

it('surfaces a load failure as an error and stops loading', async () => {
  mockGetProposal.mockRejectedValueOnce(new Error('boom'));
  const { result } = renderHook(() => useReceiptAssociation('b-1', 'r-1'));
  await waitFor(() =>
    expect(result.current.error).toBe('Could not load the itemized split'),
  );
  expect(result.current.loading).toBe(false);
  expect(result.current.proposal).toBeNull();
});

it('reload refetches the proposal', async () => {
  const { result } = renderHook(() => useReceiptAssociation('b-1', 'r-1'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  mockGetProposal.mockClear();
  await act(async () => {
    await result.current.reload();
  });
  expect(mockGetProposal).toHaveBeenCalledWith('b-1', 'r-1', undefined);
});

it('reload passes draft mapping picks through for a drafted preview', async () => {
  const { result } = renderHook(() => useReceiptAssociation('b-1', 'r-1'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  mockGetProposal.mockClear();
  const draft = [
    { prod: 'milk', taxonomyVer: 4, itemId: 'i-9', src: 'M' as const },
  ];
  await act(async () => {
    await result.current.reload(draft);
  });
  expect(mockGetProposal).toHaveBeenCalledWith('b-1', 'r-1', draft);
});

it('confirm passes the overrides + opts through request, then refetches', async () => {
  const { result } = renderHook(() => useReceiptAssociation('b-1', 'r-1'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  mockGetProposal.mockClear();

  const events = [{ itemId: 'i-1', schId: 's-1', pos: 2 }];
  let ok: boolean | undefined;
  await act(async () => {
    ok = await result.current.confirm(events);
  });

  expect(ok).toBe(true);
  // The service was called with the overrides + the correlation-carrying opts.
  expect(mockConfirm).toHaveBeenCalledWith('b-1', 'r-1', events, {
    correlationId: 'cid-1',
  });
  // onSuccess refetched the recomputed split (persisted rules only).
  expect(mockGetProposal).toHaveBeenCalledWith('b-1', 'r-1', undefined);
  // awaitSSEConfirmation is set for this money-moving mutation.
  expect(mockRequest.mock.calls[0][1]).toMatchObject({
    awaitSSEConfirmation: true,
    context: 'confirm receipt split',
  });
});

it('builds the success toast from the number of events posted', async () => {
  const { result } = renderHook(() => useReceiptAssociation('b-1', 'r-1'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => {
    await result.current.confirm();
  });
  const opts = mockRequest.mock.calls[0][1] as {
    successMessage: (r: { posted: number }) => string;
  };
  // Singular: a one-event receipt reads as a plain add, not "1 events".
  expect(opts.successMessage({ posted: 1 })).toBe(
    'Receipt added to your budget',
  );
  // Plural: a fan-out across events reads as a split with the count.
  expect(opts.successMessage({ posted: 3 })).toBe(
    'Receipt split across 3 events',
  );
});

it('confirm reports false when the request fails', async () => {
  mockConfirm.mockRejectedValueOnce(new Error('server no'));
  const { result } = renderHook(() => useReceiptAssociation('b-1', 'r-1'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  let ok: boolean | undefined;
  await act(async () => {
    ok = await result.current.confirm();
  });
  expect(ok).toBe(false);
});

describe('reset on receipt id change', () => {
  it('refetches for the new receipt id', async () => {
    const { result, rerender } = renderHook(
      ({ id }) => useReceiptAssociation('b-1', id),
      { initialProps: { id: 'r-1' } },
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    mockGetProposal.mockClear();
    rerender({ id: 'r-2' });
    await waitFor(() =>
      expect(mockGetProposal).toHaveBeenCalledWith('b-1', 'r-2', undefined),
    );
  });
});
