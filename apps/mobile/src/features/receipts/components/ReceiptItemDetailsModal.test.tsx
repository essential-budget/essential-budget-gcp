/**
 * ReceiptItemDetailsModal: the item details dialog (photo-first capture C.1;
 * P14, P15; D7, D13).
 *
 * The headline tests are the milestone's evidence lines: the photo renders
 * when a URL is given, all four origin words appear in ONE view, Scan Package
 * hands the row back, there is no editable field, and a row with no record
 * still opens with its name, its origin and Scan Package. The rest pin the
 * labels D13 locked (Name / Size / Pack / Barcode; Bought / Total), the name
 * precedence P5 states (typed > record > parse), the fold from the five stored
 * provenances to the four words, and the read-only shape of the dialog.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type {
  ReceiptFactProvenance,
  ReceiptLineItem,
  ReceiptProductRecord,
} from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children, hideSave, onClose, className }: any) =>
    isOpen ? (
      <div
        data-testid="modal"
        data-hide-save={String(!!hideSave)}
        className={className}
      >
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

vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: { label: string }) => (
    <span data-testid="section-label">{label}</span>
  ),
}));

vi.mock('@ionic/react', () => ({
  IonList: ({ children, ...rest }: any) => (
    <div
      data-testid={rest['data-testid']}
      data-lines={rest.lines}
      data-inset={String(!!rest.inset)}
    >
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
  IonIcon: () => null,
  IonButton: ({ children, onClick, disabled, ...rest }: any) => (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={rest['data-testid']}
    >
      {children}
    </button>
  ),
}));

vi.mock('../utils/receiptMoney', () => ({
  formatCents: (c: number, cur = 'USD') => `${cur} ${(c / 100).toFixed(2)}`,
}));

import ReceiptItemDetailsModal, {
  ORIGIN_OF_PROVENANCE,
  RECEIPT_VALUE_ORIGIN_LABEL,
  boughtLabel,
  receiptLineProvenance,
  type ReceiptValueOrigin,
} from './ReceiptItemDetailsModal';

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
  over: Partial<React.ComponentProps<typeof ReceiptItemDetailsModal>> = {},
) {
  return render(
    <ReceiptItemDetailsModal
      isOpen
      onClose={vi.fn()}
      line={line({ id: 'l1', nm: 'Hummus', tot: 349 })}
      cur="USD"
      onScanPackage={vi.fn()}
      {...over}
    />,
  );
}

/** The word this row reports, as the dialog shows it. */
const origin = (key: string) =>
  screen.getByTestId(`item-details-origin-${key}`).textContent;

// ---------------------------------------------------------------------------
// P14: the photo, the four words, Scan Package, and no editable field
// ---------------------------------------------------------------------------

describe('the dialog (P14)', () => {
  it('renders the package photo full width when a URL is given, and no image otherwise', () => {
    renderModal({ photoUrl: 'blob:hummus-front' });
    const photo = screen.getByTestId('item-details-photo');
    expect(photo.tagName).toBe('IMG');
    expect(photo.getAttribute('src')).toBe('blob:hummus-front');
    expect(photo.className).toContain('receipt-item-details__photo');
    // Content, not decoration: the dialog exists to show this picture, so a
    // screen reader is told what it is (the row's thumbnail stays empty-alt).
    expect(photo.getAttribute('alt')).toBe('The front of the package');

    cleanup();
    renderModal({ photoUrl: null });
    expect(screen.queryByTestId('item-details-photo')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
  });

  it('names all four origins in one view: scanned, typed, remembered, guessed', () => {
    renderModal({
      line: line({ id: 'l1', nm: 'Sweet Baby Rays', tot: 349, rem: true }),
      product: record({
        nm: 'Sweet Baby Rays Barbecue Sauce',
        nmSrc: 'camera_read',
        gtinSrc: 'typed', // a person entered the digits
        sizeQuantity: 8,
        sizeUnit: 'oz',
        sizeSrc: 'remembered', // carried over from a record that held it
        packCount: 2,
      }),
    });
    // The budget's typed name outranks the record's camera read (P5).
    expect(origin('name')).toBe('Remembered');
    expect(origin('code')).toBe('Typed');
    expect(origin('size')).toBe('Remembered');
    expect(origin('pack')).toBe('Remembered');

    cleanup();
    // The record's name shows as Scanned once no typed name outranks it, and a
    // line whose product code was read off the paper is a guess.
    renderModal({
      line: line({ id: 'l2', nm: 'Hummus', tot: 349, upc: '041331092609' }),
    });
    expect(origin('name')).toBe('Guessed');
    expect(origin('code')).toBe('Guessed');
    cleanup();
    renderModal({ product: record({ nm: 'Hummus', nmSrc: 'camera_read' }) });
    expect(origin('name')).toBe('Scanned');
    expect(origin('code')).toBe('Scanned');
  });

  it('offers ONE action, Scan Package, which hands the row back', () => {
    const onScanPackage = vi.fn();
    const target = line({ id: 'l1', nm: 'Hummus', tot: 349 });
    renderModal({ line: target, onScanPackage });
    const buttons = screen.getAllByRole('button');
    // Close (the header's) and Scan Package: nothing else is a control.
    expect(buttons.map((b) => b.textContent?.trim())).toEqual([
      'Close',
      'Scan Package',
    ]);
    fireEvent.click(screen.getByTestId('item-details-scan-package'));
    expect(onScanPackage).toHaveBeenCalledWith(target);
  });

  it('contains NO editable field (D7): no textbox, no combobox, no checkbox, no Save', () => {
    renderModal({
      photoUrl: 'blob:hummus-front',
      product: record({
        nm: 'Hummus',
        nmSrc: 'typed',
        sizeQuantity: 10,
        sizeUnit: 'oz',
        sizeSrc: 'typed',
      }),
    });
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0);
    expect(document.querySelector('input, select, textarea')).toBeNull();
    expect(screen.getByTestId('modal').getAttribute('data-hide-save')).toBe(
      'true',
    );
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('Scan Package waits, still shown, while a scan is busy', () => {
    // A session or the write behind one is in flight: the action stays where
    // it is (a control that vanishes for a few seconds reads as a glitch) and
    // opens nothing until it is over.
    const onScanPackage = vi.fn();
    renderModal({ onScanPackage, scanBusy: true });
    const again = screen.getByTestId('item-details-scan-package');
    expect(again.hasAttribute('disabled')).toBe(true);
    fireEvent.click(again);
    expect(onScanPackage).not.toHaveBeenCalled();
  });

  it('offers no Scan Package where nothing can scan, and never for a reduction', () => {
    renderModal({ onScanPackage: undefined });
    expect(screen.queryByTestId('item-details-scan-package')).toBeNull();

    cleanup();
    // A reduction is a coupon, not a package: there is nothing to photograph.
    renderModal({
      line: line({ id: 'c1', nm: 'Coupon', tot: 50, disc: true }),
    });
    expect(screen.queryByTestId('item-details-scan-package')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// P15: a row with no product record
// ---------------------------------------------------------------------------

describe('a row with no product record (P15)', () => {
  it('opens with the parse name as guessed, no photo, and Scan Package offered', () => {
    const onScanPackage = vi.fn();
    const target = line({ id: 'l1', nm: 'Hummus', tot: 349 });
    renderModal({ line: target, product: null, photoUrl: null, onScanPackage });
    expect(screen.getByTestId('item-details-name').textContent).toContain(
      'Hummus',
    );
    expect(origin('name')).toBe('Guessed');
    expect(screen.queryByTestId('item-details-photo')).toBeNull();
    // Nothing the record would carry is listed: no size, no pack, no barcode.
    expect(screen.queryByTestId('item-details-size')).toBeNull();
    expect(screen.queryByTestId('item-details-pack')).toBeNull();
    expect(screen.queryByTestId('item-details-code')).toBeNull();
    fireEvent.click(screen.getByTestId('item-details-scan-package'));
    expect(onScanPackage).toHaveBeenCalledWith(target);
  });

  it('reads a budget-named line as remembered', () => {
    renderModal({
      line: line({ id: 'l1', nm: 'Hummus', tot: 349, rem: true }),
      product: undefined,
    });
    expect(origin('name')).toBe('Remembered');
    expect(screen.getByTestId('item-details-name').textContent).toContain(
      'Hummus',
    );
  });

  it('falls back to the printed text when the parse named nothing at all', () => {
    renderModal({ line: line({ id: 'l1', tot: 349, raw: 'SBR 8OZ PN' }) });
    expect(screen.getByTestId('item-details-name').textContent).toContain(
      'SBR 8OZ PN',
    );
    expect(origin('name')).toBe('Guessed');
    // The printed line itself is shown as context, with the receipt's facts.
    expect(screen.getByTestId('item-details-printed').textContent).toContain(
      'SBR 8OZ PN',
    );
  });
});

// ---------------------------------------------------------------------------
// The name's precedence (P5, D8): typed > record > parse
// ---------------------------------------------------------------------------

describe('receiptLineProvenance: the name', () => {
  const nameRow = (l: ReceiptLineItem, p?: ReceiptProductRecord | null) =>
    receiptLineProvenance(l, p).find((r) => r.key === 'name');

  it("ranks the budget's typed name over the record, and the record over the parse", () => {
    const scanned = record({ nm: 'Sabra Hummus 10 oz', nmSrc: 'camera_read' });
    // Typed wins: the value is the line's, the origin is remembered.
    expect(
      nameRow(
        line({ id: 'l1', nm: 'Garlic hummus', tot: 349, rem: true }),
        scanned,
      ),
    ).toMatchObject({ value: 'Garlic hummus', origin: 'remembered' });
    // No typed name: the record's name and its origin.
    expect(
      nameRow(line({ id: 'l1', nm: 'HUMMUS', tot: 349 }), scanned),
    ).toMatchObject({ value: 'Sabra Hummus 10 oz', origin: 'scanned' });
    // No record either: the parse's read, a guess.
    expect(
      nameRow(line({ id: 'l1', nm: 'HUMMUS', tot: 349 }), null),
    ).toMatchObject({ value: 'HUMMUS', origin: 'guessed' });
    // A record with no name is no name: the parse's read again.
    expect(
      nameRow(line({ id: 'l1', nm: 'HUMMUS', tot: 349 }), record()),
    ).toMatchObject({ value: 'HUMMUS', origin: 'guessed' });
  });

  it('folds every stored provenance onto exactly one of the four words', () => {
    const expected: Record<ReceiptFactProvenance, ReceiptValueOrigin> = {
      decoder_verified: 'scanned',
      camera_read: 'scanned',
      typed: 'typed',
      remembered: 'remembered',
      model_guessed: 'guessed',
    };
    expect(ORIGIN_OF_PROVENANCE).toEqual(expected);
    // The name carries any origin except decoder_verified (a decoder returns
    // digits, never a name), so the code row covers that one.
    for (const src of ['camera_read', 'typed', 'remembered', 'model_guessed']) {
      expect(
        nameRow(
          line({ id: 'l1', tot: 100 }),
          record({ nm: 'Hummus', nmSrc: src as never }),
        )?.origin,
      ).toBe(expected[src as ReceiptFactProvenance]);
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
});

// ---------------------------------------------------------------------------
// The labels D13 locked, and what each row shows
// ---------------------------------------------------------------------------

describe('the product facts (D13)', () => {
  it('lists Name / Size / Pack / Barcode, in that order, and shows the unit by its human label (D14)', () => {
    const rows = receiptLineProvenance(
      line({ id: 'l1', nm: 'Cola', tot: 899 }),
      record({
        nm: 'Cola',
        nmSrc: 'camera_read',
        sizeQuantity: 12,
        sizeUnit: 'floz',
        packCount: 12,
        sizeSrc: 'camera_read',
      }),
    );
    expect(rows.map((r) => [r.key, r.label, r.value])).toEqual([
      ['name', 'Name', 'Cola'],
      ['size', 'Size', '12 fl oz'],
      ['pack', 'Pack', '12'],
      ['code', 'Barcode', '00194346066780'],
    ]);
  });

  it('lists the size and the pack only when the record holds them, each under the size origin', () => {
    renderModal({ product: record({ packCount: 6, sizeSrc: 'camera_read' }) });
    expect(screen.queryByTestId('item-details-size')).toBeNull();
    expect(screen.getByTestId('item-details-pack').textContent).toContain('6');
    expect(origin('pack')).toBe('Scanned');

    cleanup();
    renderModal({
      product: record({ sizeQuantity: 8, sizeUnit: 'oz', sizeSrc: 'typed' }),
    });
    expect(screen.getByTestId('item-details-size').textContent).toContain(
      '8 oz',
    );
    expect(origin('size')).toBe('Typed');
    expect(screen.queryByTestId('item-details-pack')).toBeNull();

    cleanup();
    renderModal({ product: record() });
    expect(screen.queryByTestId('item-details-size')).toBeNull();
    expect(screen.queryByTestId('item-details-pack')).toBeNull();
  });

  it('reports a printed barcode as a guess, a recorded one by its own origin, and none when neither exists', () => {
    const printed = line({
      id: 'l1',
      nm: 'Hummus',
      tot: 349,
      upc: '041331092609',
    });
    renderModal({ line: printed });
    expect(screen.getByTestId('item-details-code').textContent).toContain(
      '041331092609',
    );
    expect(origin('code')).toBe('Guessed');

    cleanup();
    renderModal({ line: printed, product: record() });
    expect(screen.getByTestId('item-details-code').textContent).toContain(
      '00194346066780',
    );
    expect(origin('code')).toBe('Scanned');

    cleanup();
    renderModal({ line: line({ id: 'l1', nm: 'Hummus', tot: 349 }) });
    expect(screen.queryByTestId('item-details-code')).toBeNull();
  });

  it('explains what each word means, so "scanned" cannot be read as "the receipt was scanned"', () => {
    renderModal({ product: record({ nm: 'Hummus', nmSrc: 'camera_read' }) });
    const text = screen.getByTestId('modal').textContent ?? '';
    expect(text).toContain("Read from the product's own barcode or package");
    // The barcode row (decoder_verified) reads Scanned with the same sentence,
    // and the receipt's own facts carry no origin sentence at all.
    expect(screen.getByTestId('item-details-total').textContent).not.toContain(
      'Nobody has confirmed it',
    );
  });
});

describe("the receipt's own facts (D13)", () => {
  it('shows Bought as the quantity and unit price, and Total as the line total', () => {
    renderModal({
      line: line({
        id: 'l1',
        nm: 'Avocados',
        tot: 872,
        qty: 2,
        unitPrice: 436,
      }),
    });
    expect(screen.getByTestId('item-details-bought').textContent).toContain(
      'Bought',
    );
    expect(screen.getByTestId('item-details-bought').textContent).toContain(
      '2 × USD 4.36',
    );
    expect(screen.getByTestId('item-details-total').textContent).toContain(
      'Total',
    );
    expect(screen.getByTestId('item-details-total').textContent).toContain(
      'USD 8.72',
    );
  });

  it('shows the printed unit with the quantity, and omits Bought when no quantity was printed', () => {
    expect(
      boughtLabel(
        line({ id: 'l1', nm: 'Bananas', tot: 218, qty: 2.4, unit: 'lb' }),
      ),
    ).toBe('2.4 lb');
    expect(
      boughtLabel(line({ id: 'l1', nm: 'Bananas', tot: 218, qty: 3 })),
    ).toBe('3');
    expect(
      boughtLabel(
        line({
          id: 'l1',
          nm: 'Bananas',
          tot: 218,
          qty: 2,
          unit: 'lb',
          unitPrice: 109,
        }),
        'USD',
      ),
    ).toBe('2 lb × USD 1.09');
    // No quantity printed is not "1 of something": nothing is invented for it.
    expect(boughtLabel(line({ id: 'l1', nm: 'Bananas', tot: 218 }))).toBeNull();

    renderModal({ line: line({ id: 'l3', nm: 'Bananas', tot: 218 }) });
    expect(screen.queryByTestId('item-details-bought')).toBeNull();
    expect(screen.getByTestId('item-details-total')).toBeTruthy();
  });

  it("calls a discount line's money a reduction, shown as a credit", () => {
    renderModal({
      line: line({ id: 'c1', nm: 'Coupon', tot: 50, disc: true }),
    });
    expect(screen.getByTestId('item-details-total').textContent).toContain(
      'Reduction',
    );
    expect(screen.getByTestId('item-details-total').textContent).toContain(
      '-USD 0.50',
    );
  });
});

// ---------------------------------------------------------------------------
// The dialog's shape
// ---------------------------------------------------------------------------

describe('the dialog itself', () => {
  it('is titled "Item details", read-only, with the two sections labelled', () => {
    renderModal();
    expect(screen.getByText('Item details')).toBeTruthy();
    expect(
      screen.getAllByTestId('section-label').map((el) => el.textContent),
    ).toEqual(['Product', 'On this receipt']);
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('renders nothing while closed', () => {
    renderModal({ isOpen: false });
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it('lays its rows out as inset lists with no rule between them, and no em dash', () => {
    const { container } = renderModal({
      product: record({ nm: 'Hummus', nmSrc: 'typed' }),
    });
    expect(container.querySelector('hr')).toBeNull();
    for (const id of ['item-details-product', 'item-details-receipt']) {
      const list = screen.getByTestId(id);
      // Rows are separated by space, never by a list rule (canonical UI
      // contract), and the body is inset for padding consistency.
      expect(list.getAttribute('data-lines')).toBe('none');
      expect(list.getAttribute('data-inset')).toBe('true');
    }
    expect(screen.getByTestId('modal').textContent).not.toContain('\u2014');
  });
});
