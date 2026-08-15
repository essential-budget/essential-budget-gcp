/**
 * ReceiptProvenanceModal: where each value on a line came from (D.3, R18).
 *
 * The headline test names all four origins in ONE rendered view - scanned,
 * typed, remembered and guessed - because that is the requirement: a shopper
 * has to be able to tell a value a machine read off the product from a value a
 * model produced from a photograph. The rest cover the fold from the five
 * stored provenances to those four words, what a line with no scan bound to it
 * can honestly say, and the read-only shape of the dialog.
 */

import React from 'react';
import { it, expect, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type {
  ReceiptFactProvenance,
  ReceiptLineItem,
  ReceiptProductRecord,
} from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children, hideSave, onClose }: any) =>
    isOpen ? (
      <div data-testid="modal" data-hide-save={String(!!hideSave)}>
        <h1>{title}</h1>
        {!hideSave && (
          <button type="button" aria-label="Save">
            Save
          </button>
        )}
        <button type="button" aria-label="Close" onClick={onClose}>
          Close
        </button>
        {children}
      </div>
    ) : null,
}));

vi.mock('@ionic/react', () => ({
  IonList: ({ children, ...rest }: any) => (
    <div data-testid={rest['data-testid']} data-lines={rest.lines}>
      {children}
    </div>
  ),
  IonItem: ({ children, ...rest }: any) => (
    <div data-testid={rest['data-testid']}>{children}</div>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children, ...rest }: any) => (
    <span data-testid={rest['data-testid']}>{children}</span>
  ),
}));

vi.mock('../utils/receiptMoney', () => ({
  formatCents: (c: number, cur = 'USD') => `${cur} ${(c / 100).toFixed(2)}`,
}));

import ReceiptProvenanceModal, {
  RECEIPT_VALUE_ORIGIN_LABEL,
  receiptLineProvenance,
  type ReceiptValueOrigin,
} from './ReceiptProvenanceModal';

function line(
  over: Partial<ReceiptLineItem> & { id: string; tot: number },
): ReceiptLineItem {
  return {
    rcptId: 'r1',
    bgt: 'b1',
    cre: new Date('2026-08-01T00:00:00.000Z'),
    line: 1,
    raw: 'SBR 8OZ PN',
    disc: false,
    ded: false,
    taxonomyVer: 4,
    ...over,
  };
}

function record(
  over: Partial<ReceiptProductRecord> = {},
): ReceiptProductRecord {
  return {
    id: 'rec-1',
    own: 'user',
    gtin: '00194346066780',
    gtinSrc: 'decoder_verified',
    ...over,
  };
}

function renderModal(
  over: Partial<React.ComponentProps<typeof ReceiptProvenanceModal>> = {},
) {
  return render(
    <ReceiptProvenanceModal
      isOpen
      onClose={vi.fn()}
      line={line({ id: 'l1', nm: 'Hummus', tot: 349 })}
      cur="USD"
      {...over}
    />,
  );
}

/** The word this row reports, as the view shows it. */
const origin = (key: string) =>
  screen.getByTestId(`provenance-origin-${key}`).textContent;

// ---------------------------------------------------------------------------
// R18: all four origins, named
// ---------------------------------------------------------------------------

it('names all four origins in one view: scanned, typed, remembered, guessed (R18)', () => {
  renderModal({
    product: record({
      nm: 'Sweet Baby Rays Barbecue Sauce',
      nmSrc: 'camera_read', // read off the front of the package
      gtinSrc: 'typed', // a person entered the digits
      sizeQuantity: 8,
      sizeUnit: 'oz',
      sizeSrc: 'remembered', // carried over from a record that held it
    }),
  });

  expect(origin('name')).toBe('Scanned');
  expect(origin('code')).toBe('Typed');
  expect(origin('size')).toBe('Remembered');
  // The money is always the parse's read of a photograph until someone says so.
  expect(origin('price')).toBe('Guessed');
});

it('folds every stored provenance onto exactly one of the four words', () => {
  const expected: Record<ReceiptFactProvenance, ReceiptValueOrigin> = {
    decoder_verified: 'scanned',
    camera_read: 'scanned',
    typed: 'typed',
    remembered: 'remembered',
    model_guessed: 'guessed',
  };
  // The name carries any origin except decoder_verified (a decoder returns
  // digits, never a name), so the code row covers that one.
  for (const src of ['camera_read', 'typed', 'remembered', 'model_guessed']) {
    const rows = receiptLineProvenance(
      line({ id: 'l1', tot: 100 }),
      record({ nm: 'Hummus', nmSrc: src as never }),
    );
    expect(rows.find((r) => r.key === 'name')?.origin).toBe(
      expected[src as ReceiptFactProvenance],
    );
  }
  for (const src of ['decoder_verified', 'typed', 'remembered']) {
    const rows = receiptLineProvenance(
      line({ id: 'l1', tot: 100 }),
      record({ gtinSrc: src as never }),
    );
    expect(rows.find((r) => r.key === 'code')?.origin).toBe(
      expected[src as ReceiptFactProvenance],
    );
  }
  expect(Object.values(RECEIPT_VALUE_ORIGIN_LABEL)).toEqual([
    'Scanned',
    'Typed',
    'Remembered',
    'Guessed',
  ]);
});

it('explains what each word means, so "scanned" cannot be read as "the receipt was scanned"', () => {
  renderModal({ product: record({ nm: 'Hummus', nmSrc: 'camera_read' }) });
  const text = screen.getByTestId('modal').textContent ?? '';
  expect(text).toContain("Read from the product's own barcode or package");
  expect(text).toContain('Nobody has confirmed it');
});

// ---------------------------------------------------------------------------
// A line with no scan bound to it
// ---------------------------------------------------------------------------

it('reads a budget-named line as remembered and an unconfirmed one as guessed', () => {
  renderModal({ line: line({ id: 'l1', nm: 'Hummus', tot: 349, rem: true }) });
  expect(origin('name')).toBe('Remembered');
  expect(screen.getByTestId('provenance-name').textContent).toContain('Hummus');

  cleanup();
  renderModal({ line: line({ id: 'l2', nm: 'Hummus', tot: 349 }) });
  expect(origin('name')).toBe('Guessed');
});

it('falls back to the printed text when the parse named nothing at all', () => {
  renderModal({ line: line({ id: 'l1', tot: 349, raw: 'SBR 8OZ PN' }) });
  expect(screen.getByTestId('provenance-name').textContent).toContain(
    'SBR 8OZ PN',
  );
  expect(origin('name')).toBe('Guessed');
  // The printed line itself is shown as context, above the values.
  expect(screen.getByTestId('provenance-printed').textContent).toContain(
    'SBR 8OZ PN',
  );
});

it('reports a printed product code as a guess, and a scanned one by its own origin', () => {
  const printed = line({
    id: 'l1',
    nm: 'Hummus',
    tot: 349,
    upc: '041331092609',
  });
  renderModal({ line: printed });
  expect(screen.getByTestId('provenance-code').textContent).toContain(
    '041331092609',
  );
  expect(origin('code')).toBe('Guessed');

  cleanup();
  renderModal({ line: printed, product: record() });
  expect(screen.getByTestId('provenance-code').textContent).toContain(
    '00194346066780',
  );
  expect(origin('code')).toBe('Scanned');
});

it('lists no product code row when neither the line nor a record has one', () => {
  renderModal({ line: line({ id: 'l1', nm: 'Hummus', tot: 349 }) });
  expect(screen.queryByTestId('provenance-code')).toBeNull();
});

it('reports the package size only when a record holds one', () => {
  renderModal({
    product: record({ packCount: 6, sizeSrc: 'camera_read' }),
  });
  expect(screen.getByTestId('provenance-size').textContent).toContain('6 pack');
  expect(origin('size')).toBe('Scanned');

  cleanup();
  renderModal({ product: record() });
  expect(screen.queryByTestId('provenance-size')).toBeNull();
});

it('shows a measure and a pack count together when the package states both', () => {
  const rows = receiptLineProvenance(
    line({ id: 'l1', tot: 100 }),
    record({
      sizeQuantity: 12,
      sizeUnit: 'fl oz',
      packCount: 12,
      sizeSrc: 'camera_read',
    }),
  );
  expect(rows.find((r) => r.key === 'size')?.value).toBe('12 fl oz, 12 pack');
});

it('reports the purchased quantity separately from the package size', () => {
  renderModal({
    line: line({ id: 'l1', nm: 'Bananas', tot: 218, qty: 2.4, unit: 'lb' }),
  });
  expect(screen.getByTestId('provenance-quantity').textContent).toContain(
    '2.4 lb',
  );
  expect(origin('quantity')).toBe('Guessed');

  cleanup();
  renderModal({ line: line({ id: 'l2', nm: 'Bananas', tot: 218, qty: 3 }) });
  expect(screen.getByTestId('provenance-quantity').textContent).toContain('3');

  cleanup();
  renderModal({ line: line({ id: 'l3', nm: 'Bananas', tot: 218 }) });
  expect(screen.queryByTestId('provenance-quantity')).toBeNull();
});

it("calls a discount line's money a reduction, not a price", () => {
  renderModal({ line: line({ id: 'c1', nm: 'Coupon', tot: 50, disc: true }) });
  expect(screen.getByTestId('provenance-price').textContent).toContain(
    'Reduction',
  );
  expect(screen.getByTestId('provenance-price').textContent).toContain(
    'USD 0.50',
  );
});

// ---------------------------------------------------------------------------
// The dialog itself
// ---------------------------------------------------------------------------

it('is read-only: the header offers no Save, only Close', () => {
  renderModal();
  expect(screen.getByTestId('modal').getAttribute('data-hide-save')).toBe(
    'true',
  );
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
});

it('renders nothing while closed', () => {
  renderModal({ isOpen: false });
  expect(screen.queryByTestId('modal')).toBeNull();
});

it('carries no horizontal rule and no em dash in what it shows', () => {
  const { container } = renderModal({
    product: record({ nm: 'Hummus', nmSrc: 'typed' }),
  });
  expect(container.querySelector('hr')).toBeNull();
  // Rows are separated by space, never by a list rule (canonical UI contract).
  expect(
    screen.getByTestId('receipt-provenance').getAttribute('data-lines'),
  ).toBe('none');
  expect(screen.getByTestId('modal').textContent).not.toContain('\u2014');
});
