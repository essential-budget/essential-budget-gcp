/**
 * ItemizeReceiptDialog - Plan 5 Phase 0 step 2: display-only credit surfacing.
 *
 * A reduction line (the parser tags discounts/coupons/credits/prorations/
 * returns/rebates as `disc`) must read distinctly: a "Credit" tag, the amount
 * shown as a credit, and the deductible control disabled (the shared allocation
 * already excludes `disc` lines, so this only makes that visible). The "Credit"
 * checkbox is the quiet correction for a rare misread, in both directions.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
  act,
} from '@testing-library/react';
import type {
  Receipt,
  ReceiptLineItem,
} from '@my-eb-app/shared/schemas/budget-tracker';

const { mockReplaceLines, mockPresentAlert } = vi.hoisted(() => ({
  mockReplaceLines: vi.fn(),
  mockPresentAlert: vi.fn(),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({
    isOpen,
    children,
    footer,
    onSave,
    onClose,
    canDismiss,
    title,
  }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <h1>{title}</h1>
        <button data-testid="save-btn" onClick={onSave}>
          Save
        </button>
        <button
          data-testid="close-btn"
          onClick={async () => {
            const ok =
              typeof canDismiss === 'function'
                ? await canDismiss()
                : canDismiss !== false;
            if (ok) onClose?.();
          }}
        >
          Close
        </button>
        {children}
        <div data-testid="footer">{footer}</div>
      </div>
    ) : null,
}));

vi.mock('@/core/components/InfoPopover', () => ({
  default: ({ content }: any) => (
    <span
      role="note"
      data-testid="info-popover"
      data-content={typeof content === 'string' ? content : ''}
    />
  ),
}));

vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    request: vi.fn(),
    // Invoke the service factory with an opts stub and return its result, so
    // the real replaceLines payload (incl. disc) flows through to the mock.
    requestOrThrow: (fn: any) => fn({}),
  }),
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: { replaceLines: mockReplaceLines },
}));

// Real disc-exclusion logic, deterministic: a credit never counts toward the
// deductible total regardless of its ded flag (mirrors the shared util).
vi.mock('../utils/taxAllocation', () => ({
  computeTaxAllocation: ({ lines }: any) => ({
    vatInclusive: false,
    isEstimate: false,
    effectiveRate: 0,
    deductibleSubtotal: lines
      .filter((l: any) => l.ded && !l.disc)
      .reduce((s: number, l: any) => s + l.tot, 0),
    deductibleTax: 0,
    // Deterministic per-line share: 7% on taxable non-credit lines, 0 otherwise.
    taxByLineId: new Map(
      lines
        .filter((l: any) => !l.disc)
        .map((l: any) => [l.id, l.taxable ? Math.round(l.tot * 0.07) : 0]),
    ),
  }),
  formatRate: () => '0%',
}));

vi.mock('@ionic/react', () => ({
  IonCheckbox: (p: any) => (
    <input
      type="checkbox"
      aria-label={p['aria-label']}
      checked={!!p.checked}
      disabled={!!p.disabled}
      onChange={(e) =>
        p.onIonChange?.({ detail: { checked: e.target.checked } })
      }
    />
  ),
  IonInput: (p: any) => (
    <input
      aria-label={p['aria-label']}
      value={p.value}
      onChange={(e) => p.onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children, ...p }: any) => (
    <div data-testid={p['data-testid']}>{children}</div>
  ),
  IonNote: ({ children, ...p }: any) => (
    <span
      data-testid={p['data-testid']}
      className={p.className}
      aria-label={p['aria-label']}
      title={p.title}
    >
      {children}
    </span>
  ),
  useIonAlert: () => [mockPresentAlert],
}));

import ItemizeReceiptDialog from './ItemizeReceiptDialog';

const receipt = {
  id: 'r1',
  bgt: 'bud',
  ver: 3,
  cur: 'USD',
  tax: 0,
  country: 'US',
} as unknown as Receipt;

function line(overrides: Partial<ReceiptLineItem> & { line: number }) {
  return {
    id: `l${overrides.line}`,
    rcptId: 'r1',
    bgt: 'bud',
    cre: '2026-06-12',
    raw: `RAW ${overrides.line}`,
    nm: `Item ${overrides.line}`,
    tot: 1000,
    disc: false,
    ded: false,
    taxable: null,
    taxonomyVer: 1,
    ...overrides,
  } as ReceiptLineItem;
}

const noop = () => {};

beforeEach(() => {
  mockReplaceLines.mockReset();
  mockReplaceLines.mockResolvedValue(receipt);
  mockPresentAlert.mockReset();
});

describe('ItemizeReceiptDialog - credit surfacing (Plan 5 Phase 0 step 2)', () => {
  it('renders a credit line distinctly and disables its deductible control', () => {
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[
          line({ line: 1, tot: 20000 }),
          line({ line: 2, tot: 5190, disc: true }),
        ]}
      />,
    );

    // Credit line (2): minus sign, active credit tag, checkbox checked.
    expect(screen.getByTestId('credit-sign-2')).toBeTruthy();
    expect(screen.getByTestId('credit-flag-2').className).toContain(
      'receipt-line-flag--credit',
    );
    expect(
      (
        screen.getByRole('checkbox', {
          name: 'Credit line 2',
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    // ...and its deductible control is disabled (a credit is never deductible).
    const dedCredit = screen.getByRole('checkbox', {
      name: 'Deductible line 2',
    }) as HTMLInputElement;
    expect(dedCredit.disabled).toBe(true);
    expect(dedCredit.checked).toBe(false);

    // Normal line (1): no minus sign, no credit tag, deductible enabled.
    expect(screen.queryByTestId('credit-sign-1')).toBeNull();
    expect(screen.getByTestId('credit-flag-1').className).not.toContain(
      'receipt-line-flag--credit',
    );
    expect(
      (
        screen.getByRole('checkbox', {
          name: 'Deductible line 1',
        }) as HTMLInputElement
      ).disabled,
    ).toBe(false);
  });

  it('shows the credit hint and excludes credits from the deductible count', () => {
    // A credit flagged ded=true must STILL not count (allocation excludes disc).
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[
          line({ line: 1, tot: 20000, ded: true }),
          line({ line: 2, tot: 5190, disc: true, ded: true }),
        ]}
      />,
    );

    expect(screen.getByTestId('credit-hint')).toBeTruthy();
    // Only line 1 counts: 1 deductible item, not 2.
    expect(screen.getByText(/Deductible:\s*1\s*item\b/)).toBeTruthy();
  });

  it('omits the credit hint when there are no credit lines', () => {
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[line({ line: 1 }), line({ line: 2 })]}
      />,
    );
    expect(screen.queryByTestId('credit-hint')).toBeNull();
  });

  it('the Credit checkbox is the quiet correction: toggles disc both ways', () => {
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[line({ line: 1, tot: 20000 })]}
      />,
    );

    // Starts as a normal line.
    expect(screen.queryByTestId('credit-sign-1')).toBeNull();
    expect(
      (
        screen.getByRole('checkbox', {
          name: 'Deductible line 1',
        }) as HTMLInputElement
      ).disabled,
    ).toBe(false);

    // Mark as a credit (the rare misread correction).
    fireEvent.click(screen.getByRole('checkbox', { name: 'Credit line 1' }));
    expect(screen.getByTestId('credit-sign-1')).toBeTruthy();
    expect(
      (
        screen.getByRole('checkbox', {
          name: 'Deductible line 1',
        }) as HTMLInputElement
      ).disabled,
    ).toBe(true);

    // Toggle back off: the line is normal again.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Credit line 1' }));
    expect(screen.queryByTestId('credit-sign-1')).toBeNull();
    expect(
      (
        screen.getByRole('checkbox', {
          name: 'Deductible line 1',
        }) as HTMLInputElement
      ).disabled,
    ).toBe(false);
  });

  it('persists a credit correction through replaceLines on save', async () => {
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[line({ line: 1, tot: 20000 })]}
      />,
    );

    fireEvent.click(screen.getByRole('checkbox', { name: 'Credit line 1' }));
    fireEvent.click(screen.getByTestId('save-btn'));

    await waitFor(() => expect(mockReplaceLines).toHaveBeenCalledTimes(1));
    const [budgetId, receiptId, lines, ver] = mockReplaceLines.mock.calls[0];
    expect(budgetId).toBe('bud');
    expect(receiptId).toBe('r1');
    expect(ver).toBe(3);
    expect(lines[0].disc).toBe(true);
  });
});

describe('ItemizeReceiptDialog - refund receipt labeling (Plan 5 Phase 1)', () => {
  it('relabels the deductible control as "Reduces deduction" on a refund receipt', () => {
    const refundReceipt = { ...receipt, adj: 'orig-1' } as unknown as Receipt;
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={refundReceipt}
        lines={[line({ line: 1, tot: 3000, ded: true })]}
      />,
    );
    // The direction is unmistakable: a refund line "Reduces deduction", and
    // the refund hint replaces the credit hint.
    expect(screen.getAllByText('Reduces deduction').length).toBeGreaterThan(0);
    expect(screen.queryByText('Deductible')).toBeNull();
    expect(screen.getByTestId('refund-itemize-hint')).toBeTruthy();
    expect(screen.queryByTestId('credit-hint')).toBeNull();
    // The deductible checkbox is still markable (aria-label is stable).
    expect(
      (
        screen.getByRole('checkbox', {
          name: 'Deductible line 1',
        }) as HTMLInputElement
      ).disabled,
    ).toBe(false);
  });
});

describe('ItemizeReceiptDialog - field clarity (info popovers)', () => {
  it('names the columns once and the Tax popover explains the allocation', () => {
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[line({ line: 1, taxable: true })]}
      />,
    );

    // The legend labels each column once, above the lines (no per-row clutter).
    const legend = screen.getByTestId('itemize-legend');
    expect(legend.textContent).toContain('Tax');
    expect(legend.textContent).toContain('Credit');
    expect(legend.textContent).toContain('Deductible');

    // The Tax popover explains the per-item allocation, including the estimate
    // fallback, so the number is never a mystery.
    const taxInfo = within(legend).getAllByTestId('info-popover')[0];
    expect(taxInfo.getAttribute('data-content')).toMatch(/taxable/i);
    expect(taxInfo.getAttribute('data-content')).toMatch(/tax-free/i);
    expect(taxInfo.getAttribute('data-content')).toMatch(/estimate/i);
  });

  it("shows each line's allocated tax amount, and a dash for credit lines", () => {
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[
          line({ line: 1, nm: 'Apple', taxable: true }),
          line({ line: 2, nm: 'Bread', taxable: false }),
          line({ line: 3, nm: 'Coupon', disc: true }),
        ]}
      />,
    );
    // Taxable line shows its share; a tax-free line shows $0.00; a credit shows
    // a dash (tax never applies to a reduction).
    expect(screen.getByTestId('tax-amt-1').textContent).toBe('$0.70');
    expect(screen.getByTestId('tax-amt-2').textContent).toBe('$0.00');
    expect(screen.getByTestId('tax-amt-3').textContent).toBe('-');
  });

  it('renders the line items alphabetically by name, not in receipt order', () => {
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[
          line({ line: 1, nm: 'Zucchini' }),
          line({ line: 2, nm: 'Apple' }),
          line({ line: 3, nm: 'Mango' }),
        ]}
      />,
    );
    const names = screen
      .getAllByLabelText(/^Item name line/)
      .map((el) => (el as HTMLInputElement).value);
    expect(names).toEqual(['Apple', 'Mango', 'Zucchini']);
  });

  it('warns before discarding unsaved line edits, and closes on Discard', async () => {
    mockPresentAlert.mockImplementation((opts: any) =>
      opts.buttons.find((b: any) => b.text === 'Discard')?.handler?.(),
    );
    const onClose = vi.fn();
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={onClose}
        receipt={receipt}
        lines={[line({ line: 1 })]}
      />,
    );
    fireEvent.change(screen.getByLabelText('Item name line 1'), {
      target: { value: 'Edited' },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('close-btn'));
    });
    expect(mockPresentAlert).toHaveBeenCalledWith(
      expect.objectContaining({ header: 'Discard Changes?' }),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps the dialog open when the discard prompt is cancelled', async () => {
    mockPresentAlert.mockImplementation((opts: any) =>
      opts.buttons.find((b: any) => b.text === 'Cancel')?.handler?.(),
    );
    const onClose = vi.fn();
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={onClose}
        receipt={receipt}
        lines={[line({ line: 1 })]}
      />,
    );
    fireEvent.change(screen.getByLabelText('Item name line 1'), {
      target: { value: 'Edited' },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('close-btn'));
    });
    expect(mockPresentAlert).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes without a prompt when there are no unsaved edits', async () => {
    const onClose = vi.fn();
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={onClose}
        receipt={receipt}
        lines={[line({ line: 1 })]}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId('close-btn'));
    });
    expect(mockPresentAlert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
});
