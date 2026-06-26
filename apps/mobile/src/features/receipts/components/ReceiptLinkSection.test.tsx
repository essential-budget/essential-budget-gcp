/**
 * Unit tests: ReceiptLinkSection (receipt plan 1, 7.3; D6 retires Record-mode).
 *
 * Two behaviors are pinned:
 * - The "Paid from" selector updates optimistically, but a failed persist must
 *   revert it so the selector never shows a value the server did not store.
 * - The dead "Record as a transaction" (mode 'R') path is gone: no attach-mode
 *   choice is offered, a suggestion links as an annotation (mode 'A'), and a
 *   linked receipt unlinks in one tap with no Record-mode copy or confirmation.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

// Capture the options handed to request() so the test can drive onError
// exactly as the real pipeline would on a failed persist, and run the supplied
// call when asserting what reaches the service.
const {
  mockRequest,
  mockUpdateFields,
  mockGetSuggestions,
  mockAttach,
  mockDetach,
} = vi.hoisted(() => ({
  mockRequest: vi.fn(),
  mockUpdateFields: vi.fn(),
  mockGetSuggestions: vi.fn(),
  mockAttach: vi.fn(),
  mockDetach: vi.fn(),
}));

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
    attach: mockAttach,
    detach: mockDetach,
  },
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

// A merchant-stage suggestion: this is the case that USED to reveal the
// (now-retired) attach-mode radio, so it is the right probe for its absence.
const MERCHANT_SUGGESTION = {
  schId: 's-1',
  pos: 0,
  itemName: 'Groceries',
  stage: 'merchant' as const,
};

// request() runs the supplied call AND its success/settle callbacks exactly as
// the real pipeline would, so the test can assert what reaches the service and
// the component's onSuccess/onSettled handling runs.
const runRequest = async (
  fn: (opts: ApiCallOptions) => Promise<unknown>,
  opts: {
    onSuccess?: (result: unknown) => void;
    onSettled?: () => void;
  },
): Promise<void> => {
  const result = await fn({} as ApiCallOptions);
  opts.onSuccess?.(result);
  opts.onSettled?.();
};

beforeEach(() => {
  mockRequest.mockReset();
  mockUpdateFields.mockReset().mockResolvedValue(makeReceipt());
  mockAttach.mockReset().mockResolvedValue(makeReceipt());
  mockDetach.mockReset().mockResolvedValue({ receipt: makeReceipt() });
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

describe('ReceiptLinkSection Record-mode retired (D6)', () => {
  it('never offers the "Record as a transaction" choice for a suggestion', async () => {
    mockGetSuggestions.mockResolvedValue({
      suggestions: [MERCHANT_SUGGESTION],
    });

    const { container, queryByText } = render(
      <ReceiptLinkSection receipt={makeReceipt()} onChanged={() => {}} />,
    );

    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="suggestion-card"]'),
      ).toBeTruthy();
    });

    expect(
      container.querySelector('[data-testid="attach-mode-choice"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="record-effect-note"]'),
    ).toBeNull();
    expect(queryByText('Record as a transaction')).toBeNull();
  });

  it('links a suggestion as an annotation (mode "A")', async () => {
    mockRequest.mockImplementation(runRequest);
    mockGetSuggestions.mockResolvedValue({
      suggestions: [MERCHANT_SUGGESTION],
    });

    const { container } = render(
      <ReceiptLinkSection receipt={makeReceipt()} onChanged={() => {}} />,
    );

    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="accept-suggestion"]'),
      ).toBeTruthy();
    });

    fireEvent.click(
      container.querySelector('[data-testid="accept-suggestion"]')!,
    );

    await waitFor(() => {
      expect(mockAttach).toHaveBeenCalledTimes(1);
    });
    expect(mockAttach.mock.calls[0][2]).toMatchObject({ mode: 'A' });
  });

  it('unlinks a linked receipt in one tap, with no Record-mode copy', async () => {
    mockRequest.mockImplementation(runRequest);
    // Even a receipt recorded under the old mode 'R' unlinks plainly now: no
    // "Recorded as a ... transaction" copy and no confirmation dialog.
    const linked = makeReceipt({ schId: 's-1', pos: 0, mode: 'R', tot: 1299 });

    const { container, queryByText } = render(
      <ReceiptLinkSection receipt={linked} onChanged={() => {}} />,
    );

    expect(queryByText(/Recorded as a/)).toBeNull();

    fireEvent.click(container.querySelector('[data-testid="unlink-button"]')!);

    await waitFor(() => {
      expect(mockDetach).toHaveBeenCalledTimes(1);
    });
  });
});
