/**
 * ClarifyProductsDialog: the post-scan clarify surface. Covers the two groups
 * (unclear lines with clarify inputs vs. clear lines with optional rename
 * inputs, discounts excluded), the save payload (ALL unclear lines + only the
 * CHANGED renames, with the receipt version), the outcome toasts (all / some /
 * none matched), the nothing-to-submit close, and onSaved with the updated
 * receipt.
 */

import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type {
  Receipt,
  ReceiptLineItem,
} from '@my-eb-app/shared/schemas/budget-tracker';

const {
  mockClarifyProducts,
  mockRequestOrThrow,
  mockPresentSuccess,
  mockPresentInfo,
} = vi.hoisted(() => ({
  mockClarifyProducts: vi.fn(),
  mockRequestOrThrow: vi.fn(),
  mockPresentSuccess: vi.fn(),
  mockPresentInfo: vi.fn(),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children, onSave, onClose, title }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <h1>{title}</h1>
        <button data-testid="save-btn" onClick={onSave}>
          Save
        </button>
        <button data-testid="close-btn" onClick={onClose}>
          Close
        </button>
        {children}
      </div>
    ) : null,
}));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <span>{label}</span>,
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ requestOrThrow: mockRequestOrThrow }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    presentSuccess: mockPresentSuccess,
    presentInfo: mockPresentInfo,
  }),
}));
vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: { clarifyProducts: mockClarifyProducts },
}));
vi.mock('@ionic/react', () => ({
  IonInput: (p: any) => (
    <input
      aria-label={p['aria-label']}
      data-testid={p['data-testid']}
      value={p.value ?? ''}
      onChange={(e) => p.onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children, ...p }: any) => (
    <span className={p.className}>{children}</span>
  ),
}));

import ClarifyProductsDialog from './ClarifyProductsDialog';

const receipt = { id: 'r1', ver: 3 } as unknown as Receipt;

function line(
  overrides: Partial<ReceiptLineItem> & { id: string },
): ReceiptLineItem {
  return {
    rcptId: 'r1',
    bgt: 'b1',
    line: 1,
    raw: `RAW ${overrides.id}`,
    tot: 100,
    disc: false,
    ded: false,
    taxable: null,
    taxonomyVer: 1,
    ...overrides,
  } as ReceiptLineItem;
}

const LINES = [
  line({ id: 'u1', nm: 'MISC ITEM', prod: 'other' }),
  line({ id: 'u2', nm: 'UNKNOWN 12CT' }), // no canonical at all
  line({ id: 'c1', nm: 'Organic Bananas', prod: 'bananas' }),
  line({ id: 'd1', nm: 'COUPON', prod: 'other', disc: true }), // discount: excluded
];

const updatedReceipt = { ...receipt, ver: 4 } as unknown as Receipt;

beforeEach(() => {
  vi.clearAllMocks();
  mockRequestOrThrow.mockImplementation((fn: (opts: unknown) => unknown) =>
    fn({ correlationId: 'c' }),
  );
  mockClarifyProducts.mockResolvedValue({
    receipt: updatedReceipt,
    results: [
      { id: 'u1', prod: 'facial tissue' },
      { id: 'u2', prod: 'toilet paper' },
    ],
  });
});

function renderDialog(onSaved = vi.fn(), onClose = vi.fn()) {
  render(
    <ClarifyProductsDialog
      isOpen
      onClose={onClose}
      budgetId="b1"
      receipt={receipt}
      lines={LINES}
      onSaved={onSaved}
    />,
  );
  return { onSaved, onClose };
}

it('splits the lines into clarify (unclear) and optional rename groups, excluding discounts', () => {
  renderDialog();
  // With unclear lines present it reads as a clarify dialog.
  expect(screen.getByRole('heading').textContent).toBe('Clarify Products');
  expect(screen.getByTestId('clarify-input-u1')).toBeTruthy();
  expect(screen.getByTestId('clarify-input-u2')).toBeTruthy();
  expect(screen.getByTestId('rename-input-c1')).toBeTruthy();
  // The discount line appears in neither group.
  expect(screen.queryByTestId('clarify-input-d1')).toBeNull();
  expect(screen.queryByTestId('rename-input-d1')).toBeNull();
  // Inputs seed from the current display names.
  expect(
    (screen.getByTestId('clarify-input-u1') as HTMLInputElement).value,
  ).toBe('MISC ITEM');
});

it('submits ALL unclear lines plus only the CHANGED renames, with the version', async () => {
  const { onSaved, onClose } = renderDialog();
  fireEvent.change(screen.getByTestId('clarify-input-u1'), {
    target: { value: 'shower curtain rings' },
  });
  // c1 rename left untouched -> not submitted; u2 untouched -> still submitted.
  await act(async () => {
    fireEvent.click(screen.getByTestId('save-btn'));
  });
  expect(mockClarifyProducts).toHaveBeenCalledWith(
    'b1',
    'r1',
    [
      { id: 'u1', nm: 'shower curtain rings' },
      { id: 'u2', nm: 'UNKNOWN 12CT' },
    ],
    3,
    expect.anything(),
  );
  expect(onSaved).toHaveBeenCalledWith(updatedReceipt);
  expect(onClose).toHaveBeenCalled();
});

it('includes a changed rename in the payload (display name only)', async () => {
  renderDialog();
  fireEvent.change(screen.getByTestId('rename-input-c1'), {
    target: { value: 'Bananas' },
  });
  await act(async () => {
    fireEvent.click(screen.getByTestId('save-btn'));
  });
  const submitted = mockClarifyProducts.mock.calls[0][2] as Array<{
    id: string;
  }>;
  expect(submitted.map((p) => p.id)).toEqual(['u1', 'u2', 'c1']);
});

it('toasts "matched all" when every unclear line matched', async () => {
  renderDialog();
  await act(async () => {
    fireEvent.click(screen.getByTestId('save-btn'));
  });
  expect(mockPresentSuccess).toHaveBeenCalledWith('Matched 2 products.');
});

it('toasts "matched X of Y" on a partial match', async () => {
  mockClarifyProducts.mockResolvedValue({
    receipt: updatedReceipt,
    results: [
      { id: 'u1', prod: 'facial tissue' },
      { id: 'u2', prod: null },
    ],
  });
  renderDialog();
  await act(async () => {
    fireEvent.click(screen.getByTestId('save-btn'));
  });
  expect(mockPresentSuccess).toHaveBeenCalledWith(
    'Matched 1 of 2. The other names were saved - try different words.',
  );
});

it('toasts honestly when nothing matched (names still saved)', async () => {
  mockClarifyProducts.mockResolvedValue({
    receipt: updatedReceipt,
    results: [
      { id: 'u1', prod: null },
      { id: 'u2', prod: null },
    ],
  });
  renderDialog();
  await act(async () => {
    fireEvent.click(screen.getByTestId('save-btn'));
  });
  expect(mockPresentInfo).toHaveBeenCalledWith(
    "Couldn't match these to known products yet. The names were saved - try different words.",
  );
});

it('reads as a plain rename dialog (no clarify group) when every product is recognized', () => {
  render(
    <ClarifyProductsDialog
      isOpen
      onClose={vi.fn()}
      budgetId="b1"
      receipt={receipt}
      lines={[
        line({ id: 'c1', nm: 'Organic Bananas', prod: 'bananas' }),
        line({ id: 'c2', nm: 'Whole Milk', prod: 'milk' }),
      ]}
      onSaved={vi.fn()}
    />,
  );
  // Broadened entry point: a fully-recognized receipt still opens the dialog,
  // which drops Group 1 and reframes as a rename.
  expect(screen.getByRole('heading').textContent).toBe('Rename Products');
  expect(screen.getByText('Rename products (optional)')).toBeTruthy();
  expect(screen.queryByTestId('clarify-input-c1')).toBeNull();
  expect(screen.getByTestId('rename-input-c1')).toBeTruthy();
  expect(screen.getByTestId('rename-input-c2')).toBeTruthy();
});

it('save with nothing to submit just closes (no API call)', async () => {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  render(
    <ClarifyProductsDialog
      isOpen
      onClose={onClose}
      budgetId="b1"
      receipt={receipt}
      lines={[line({ id: 'c1', nm: 'Organic Bananas', prod: 'bananas' })]}
      onSaved={onSaved}
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByTestId('save-btn'));
  });
  expect(mockClarifyProducts).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalled();
});
