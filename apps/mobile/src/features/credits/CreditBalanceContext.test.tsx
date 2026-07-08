import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';

const { mockUseAuth, mockFetchWithAuth, mockSseSubscribe } = vi.hoisted(() => ({
  mockUseAuth: vi.fn(),
  mockFetchWithAuth: vi.fn(),
  mockSseSubscribe: vi.fn(() => () => {}),
}));

vi.mock('@/core/features/user-account/contexts/AuthContext', () => ({
  useAuth: mockUseAuth,
}));

vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: mockFetchWithAuth,
}));

vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: {
    subscribe: mockSseSubscribe,
  },
}));

import {
  CreditBalanceProvider,
  useCreditBalance,
} from './CreditBalanceContext';

function RefreshProbe() {
  const { refresh } = useCreditBalance();

  return (
    <button
      type="button"
      onClick={() => {
        void refresh();
        void refresh();
      }}
    >
      Refresh twice
    </button>
  );
}

describe('CreditBalanceContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({ user: { uid: 'user-1' } });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces concurrent refresh calls into one request', async () => {
    let resolveFetch!: (response: Response) => void;
    mockFetchWithAuth.mockReturnValue(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );

    const { getByRole } = render(
      <CreditBalanceProvider>
        <RefreshProbe />
      </CreditBalanceProvider>,
    );

    await act(async () => {
      getByRole('button', { name: 'Refresh twice' }).click();
      await Promise.resolve();
    });

    expect(mockFetchWithAuth).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFetch(
        new Response(
          JSON.stringify({
            total: 10,
            purchased: 10,
            promotional: 0,
            expiring: 0,
          }),
          { status: 200 },
        ),
      );
      await Promise.resolve();
    });
  });
});
