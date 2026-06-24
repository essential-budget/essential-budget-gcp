/**
 * Unit tests: ReceiptLinkSection paid-from rollback (receipt plan 1, 7.3).
 * The "Paid from" selector updates optimistically, but a failed persist must
 * revert it so the selector never shows a value the server did not store.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

// Capture the options handed to request() so the test can drive onError
// exactly as the real pipeline would on a failed persist.
const { mockRequest, mockUpdateFields, mockGetSuggestions } = vi.hoisted(
  () => ({
    mockRequest: vi.fn(),
    mockUpdateFields: vi.fn(),
    mockGetSuggestions: vi.fn(),
  }),
);

vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: mockRequest }),
}));
vi.mock('@/services/api/EntityStateStore', () => ({
  EntityStateStore: {
    getInstance: () => ({ currentAccounts: [{ id: 'a-1', nm: 'Checking' }] }),
  },
}));
vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    updateFields: mockUpdateFields,
    getSuggestions: mockGetSuggestions,
  },
}));
vi.mock('./ItemizeReceiptDialog', () => ({
  formatCents: (cents?: number) => `$${((cents ?? 0) / 100).toFixed(2)}`,
}));
vi.mock('@/core/components/ConfirmDeleteDialog', () => ({
  default: () => null,
}));

import ReceiptLinkSection from './ReceiptLinkSection';

function makeReceipt(overrides: Partial<Receipt> = {}): Receipt {
  return {
    id: 'r-1',
    bgt: 'b-1',
    ver: 1,
    pst: 'C',
    cur: 'USD',
    lineCount: 0,
    review: false,
    dismissed: [],
    corrected: false,
    segs: 1,
    cre: new Date(),
    upd: new Date(),
    ...overrides,
  } as Receipt;
}

beforeEach(() => {
  mockRequest.mockReset();
  mockUpdateFields.mockReset().mockResolvedValue(makeReceipt());
  // Unattached + no suggestions -> the paid-from step renders.
  mockGetSuggestions.mockReset().mockResolvedValue({ suggestions: [] });
});

describe('ReceiptLinkSection paid-from rollback', () => {
  it('reverts the selector to the prior value when the update fails', async () => {
    // request() invokes the failure path: call onError, like a failed persist.
    mockRequest.mockImplementation(
      async (
        _fn: (opts: ApiCallOptions) => Promise<unknown>,
        opts: { onError?: (e: { message: string }) => void },
      ) => {
        opts.onError?.({ message: 'network error' });
      },
    );

    const { container } = render(
      <ReceiptLinkSection receipt={makeReceipt()} onChanged={() => {}} />,
    );

    // Wait for suggestions to resolve so the paid-from step is shown.
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="paid-from-step"]'),
      ).toBeTruthy();
    });

    const ionSelect = container.querySelector('ion-select')!;
    expect(ionSelect.getAttribute('value')).toBe('none');

    // Change to an account (optimistically sets local paidFrom to 'a-1')...
    fireEvent(
      ionSelect,
      new CustomEvent('ionChange', { detail: { value: 'a-1' } }),
    );

    // ...then the failed persist rolls it back to 'none' (the prior value).
    await waitFor(() => {
      expect(mockRequest).toHaveBeenCalledTimes(1);
      expect(ionSelect.getAttribute('value')).toBe('none');
    });
  });
});
