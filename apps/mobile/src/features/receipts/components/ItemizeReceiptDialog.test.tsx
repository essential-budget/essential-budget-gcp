/**
 * ItemizeReceiptDialog tests: the table layout (Item / Price / Tax headers and
 * the Price/Tax column totals), the read-only display of a scan-detected
 * reduction (a leading minus, kept out of the totals, deductible disabled; the
 * per-line Credit toggle was removed), the refund relabel, and the draft
 * contract (edits report up via onLinesChange, no Save of its own, closing
 * keeps the edits; the page toolbar persists or discards them).
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type {
  Receipt,
  ReceiptLineItem,
} from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({
    isOpen,
    children,
    footer,
    onSave,
    onClose,
    canDismiss,
    title,
    hideSave,
  }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <h1>{title}</h1>
        {/* Mirrors the real layout: the Save action exists only when a handler
            is provided (and not hidden). */}
        {onSave && !hideSave && (
          <button data-testid="save-btn" onClick={onSave}>
            Save
          </button>
        )}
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
  vi.clearAllMocks();
});

describe('ItemizeReceiptDialog - reduction lines (scan-detected, read-only)', () => {
  it('renders a reduction line distinctly and disables its deductible control', () => {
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

    // Reduction line (2): a leading minus, and its deductible control disabled
    // (a reduction is never deductible).
    expect(screen.getByTestId('credit-sign-2')).toBeTruthy();
    const dedCredit = screen.getByRole('checkbox', {
      name: 'Deductible line 2',
    }) as HTMLInputElement;
    expect(dedCredit.disabled).toBe(true);
    expect(dedCredit.checked).toBe(false);

    // Normal line (1): no minus sign, deductible enabled.
    expect(screen.queryByTestId('credit-sign-1')).toBeNull();
    expect(
      (
        screen.getByRole('checkbox', {
          name: 'Deductible line 1',
        }) as HTMLInputElement
      ).disabled,
    ).toBe(false);

    // The per-line Credit toggle was removed: no Credit checkbox renders.
    expect(
      screen.queryByRole('checkbox', { name: 'Credit line 2' }),
    ).toBeNull();
  });

  it('excludes a scan-detected reduction from the deductible total', () => {
    // A reduction flagged ded=true must STILL not count (allocation excludes disc).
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

    // The Deductible total in the Total row counts line 1 only ($200.00).
    expect(screen.getByTestId('itemize-total-ded').textContent).toBe('$200.00');
  });

  it('passes a scan-detected reduction through the draft rows (read-only)', () => {
    const onLinesChange = vi.fn();
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[
          line({ line: 1, tot: 20000, disc: true }),
          line({ line: 2, tot: 500 }),
        ]}
        onLinesChange={onLinesChange}
      />,
    );

    // Edit the normal line; the reported draft keeps the untouched reduction
    // line intact (disc + amount preserved for the eventual replaceLines).
    fireEvent.change(screen.getByLabelText('Item name line 2'), {
      target: { value: 'Edited' },
    });
    const draft = onLinesChange.mock.calls[0][0] as ReceiptLineItem[];
    const reduction = draft.find((l) => l.line === 1);
    expect(reduction).toMatchObject({ disc: true, tot: 20000 });
  });
});

describe('ItemizeReceiptDialog - refund receipt labeling (Plan 5 Phase 1)', () => {
  it('labels the Deductible column "Reduces deduction" on a refund receipt', () => {
    const refundReceipt = { ...receipt, adj: 'orig-1' } as unknown as Receipt;
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={refundReceipt}
        lines={[line({ line: 1, tot: 3000, ded: true })]}
      />,
    );
    // On a refund the column header reads "Reduces deduction", never "Deductible".
    expect(screen.getAllByText('Reduces deduction').length).toBeGreaterThan(0);
    expect(screen.queryByText('Deductible')).toBeNull();
    // The checkbox is still markable (aria-label is stable).
    expect(
      (
        screen.getByRole('checkbox', {
          name: 'Deductible line 1',
        }) as HTMLInputElement
      ).disabled,
    ).toBe(false);
  });
});

describe('ItemizeReceiptDialog - field clarity and editing', () => {
  it('has no Save of its own (drafts persist via the page toolbar Save)', () => {
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[line({ line: 1, nm: 'Apple', taxable: true })]}
      />,
    );

    expect(screen.queryByTestId('save-btn')).toBeNull();
    expect(screen.getByTestId('close-btn')).toBeTruthy();
  });

  it('reports the merged draft rows on every edit', () => {
    const onLinesChange = vi.fn();
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[line({ line: 1, nm: 'Apple', tot: 1000 })]}
        onLinesChange={onLinesChange}
      />,
    );

    fireEvent.change(screen.getByLabelText('Price line 1'), {
      target: { value: '4.36' },
    });
    const draft = onLinesChange.mock.calls.at(-1)![0] as ReceiptLineItem[];
    expect(draft[0]).toMatchObject({ id: 'l1', nm: 'Apple', tot: 436 });
    // Untouched schema fields ride along unchanged.
    expect(draft[0].raw).toBe('RAW 1');

    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Deductible line 1' }),
    );
    const draft2 = onLinesChange.mock.calls.at(-1)![0] as ReceiptLineItem[];
    expect(draft2[0]).toMatchObject({ tot: 436, ded: true });
  });

  it('does not re-seed (reshuffle) when the edited draft echoes back as new lines', () => {
    const onLinesChange = vi.fn();
    const original = [
      line({ line: 1, nm: 'Apple' }),
      line({ line: 2, nm: 'Mango' }),
    ];
    const { rerender } = render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={original}
        onLinesChange={onLinesChange}
      />,
    );

    // Rename Apple to something that would sort LAST if the rows re-seeded.
    fireEvent.change(screen.getByLabelText('Item name line 1'), {
      target: { value: 'Zzz' },
    });
    const draft = onLinesChange.mock.calls.at(-1)![0] as ReceiptLineItem[];

    // The host echoes the draft back down while the dialog stays open.
    rerender(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={draft}
        onLinesChange={onLinesChange}
      />,
    );

    // No re-seed: the row keeps its edited value and its position.
    const names = screen
      .getAllByLabelText(/^Item name line/)
      .map((el) => (el as HTMLInputElement).value);
    expect(names).toEqual(['Zzz', 'Mango']);
  });

  it('shows Item, Price, Tax, and Ded column headers', () => {
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[line({ line: 1, nm: 'Apple', taxable: true })]}
      />,
    );
    // The Deductible column header is abbreviated to "Ded" so it fits the column.
    const head = screen.getByTestId('itemize-head');
    expect(head.textContent).toContain('Item');
    expect(head.textContent).toContain('Price');
    expect(head.textContent).toContain('Tax');
    expect(head.textContent).toContain('Ded');
  });

  it('explains the Ded column in a hint above the table', () => {
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[line({ line: 1, nm: 'Apple', taxable: true })]}
      />,
    );
    const hint = screen.getByTestId('itemize-hint');
    expect(hint.textContent).toContain('Ded');
    expect(hint.textContent).toMatch(/deductible/i);
  });

  it('puts the Deductible checkbox in each row, not on a second row', () => {
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[line({ line: 1, nm: 'Apple', taxable: true })]}
      />,
    );
    // The checkbox lives in the line's single row alongside the name/price/tax,
    // not in a separate meta row below it.
    const row = screen
      .getByTestId('itemize-lines')
      .querySelector('.receipt-itemize-line') as HTMLElement;
    expect(row.querySelector('.receipt-itemize-line__meta')).toBeNull();
    expect(
      row.querySelector('input[aria-label="Deductible line 1"]'),
    ).not.toBeNull();
  });

  it("shows each line's allocated tax under the Tax column ($0.00 when none)", () => {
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
    // A taxable line shows its share; a tax-free line and a reduction read $0.00.
    expect(screen.getByTestId('tax-amt-1').textContent).toBe('$0.70');
    expect(screen.getByTestId('tax-amt-2').textContent).toBe('$0.00');
    expect(screen.getByTestId('tax-amt-3').textContent).toBe('$0.00');
  });

  it('totals the Price and Tax columns under the list', () => {
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[
          line({ line: 1, nm: 'Apple', tot: 1000, taxable: true }),
          line({ line: 2, nm: 'Bread', tot: 500, taxable: false }),
        ]}
      />,
    );
    // Price total = $10.00 + $5.00; tax total = 7% of the taxable line only.
    expect(screen.getByTestId('itemize-total-price').textContent).toBe(
      '$15.00',
    );
    expect(screen.getByTestId('itemize-total-tax').textContent).toBe('$0.70');
    expect(screen.getByTestId('itemize-total-ded').textContent).toBe('$0.00');
  });

  it('nets a reduction out of the price total', () => {
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[
          line({ line: 1, nm: 'Item', tot: 2000 }),
          line({ line: 2, nm: 'Coupon', tot: 500, disc: true }),
        ]}
      />,
    );
    // $20.00 minus the $5.00 reduction.
    expect(screen.getByTestId('itemize-total-price').textContent).toBe(
      '$15.00',
    );
  });

  it('has no separate footer summary; the totals live in the Total row', () => {
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={noop}
        receipt={receipt}
        lines={[line({ line: 1, nm: 'Apple', taxable: true })]}
      />,
    );
    expect(screen.queryByTestId('deductible-summary')).toBeNull();
    expect(screen.getByTestId('itemize-totals')).toBeTruthy();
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

  it('closing keeps the edits with no prompt (the page toolbar owns discard)', async () => {
    const onClose = vi.fn();
    const onLinesChange = vi.fn();
    render(
      <ItemizeReceiptDialog
        isOpen
        onClose={onClose}
        receipt={receipt}
        lines={[line({ line: 1 })]}
        onLinesChange={onLinesChange}
      />,
    );
    fireEvent.change(screen.getByLabelText('Item name line 1'), {
      target: { value: 'Edited' },
    });
    // The edit already lives with the host; closing is just closing.
    expect(onLinesChange).toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByTestId('close-btn'));
    });
    expect(onClose).toHaveBeenCalled();
  });
});
