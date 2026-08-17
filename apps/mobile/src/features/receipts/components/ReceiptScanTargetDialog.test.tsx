/**
 * Unit tests: ReceiptScanTargetDialog - the "which item did you scan?" picker
 * the toolbar scan opens when no printed code matched the barcode.
 *
 * What it owes: the rows it offers are the receipt's own, in the order it was
 * handed them; a tap reports the ROW (never just its name, which several lines
 * can share); the barcode is on screen so the package can be checked against
 * it; the name the person confirmed in the camera leads the picker when there
 * is one (photo-first capture P9); and skip, close and select are three
 * DIFFERENT answers - skip drops this barcode and moves on, close abandons the
 * queue, and only select attaches.
 */

import React from 'react';
import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { GroupMemberEntry } from '../utils/collapseReceiptLines';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children, hideSave, onClose }: any) =>
    isOpen ? (
      <div data-testid="modal" data-hide-save={String(!!hideSave)}>
        <h1>{title}</h1>
        <button data-testid="modal-close" onClick={onClose} />
        {children}
      </div>
    ) : null,
}));

vi.mock('@ionic/react', () => ({
  IonList: ({ children, ...rest }: any) => (
    <div data-testid={rest['data-testid']}>{children}</div>
  ),
  IonItem: ({ children, button, onClick, ...rest }: any) => (
    <div
      role={button ? 'button' : undefined}
      onClick={onClick}
      data-testid={rest['data-testid']}
    >
      {children}
    </div>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children, ...rest }: any) => (
    <span data-testid={rest['data-testid']} className={rest.className}>
      {children}
    </span>
  ),
}));

import ReceiptScanTargetDialog from './ReceiptScanTargetDialog';

const ENTRIES: GroupMemberEntry[] = [
  { key: 'l1', nm: 'Bananas', count: 1, unit: 679, ids: ['l1'] },
  { key: 'l2', nm: 'Ground Beef', count: 2, unit: 899, ids: ['l2', 'l3'] },
];

type DialogProps = React.ComponentProps<typeof ReceiptScanTargetDialog>;

function renderDialog(over: Partial<DialogProps> = {}) {
  const props: DialogProps = {
    isOpen: true,
    gtin: '00049000028911',
    remaining: 1,
    entries: ENTRIES,
    cur: 'USD',
    onSelect: vi.fn(),
    onSkip: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  render(<ReceiptScanTargetDialog {...props} />);
  return props;
}

it('offers the receipt rows in the order it was handed them', () => {
  renderDialog();
  const rows = [...screen.getByTestId('scan-target-list').children];
  // The order is the caller's (the card's mandatory alphabetical canonical
  // order): a picker that sorted its own rows would make the user translate
  // between two lists of the same receipt.
  expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual([
    'scan-target-l1',
    'scan-target-l2',
  ]);
  expect(screen.getByTestId('scan-target-l2').textContent).toContain(
    'Ground Beef',
  );
});

it('reports the ROW that was tapped, not its name', () => {
  const { onSelect } = renderDialog();
  fireEvent.click(screen.getByTestId('scan-target-l2'));
  // The whole entry, because it is the entry's `ids` the write fans out over:
  // two printed lines of the same product at the same price are ONE row and
  // both take the barcode.
  expect(onSelect).toHaveBeenCalledWith(ENTRIES[1]);
});

it('shows the barcode, and how many are still queued behind it', () => {
  renderDialog({ remaining: 3 });
  const note = screen.getByTestId('scan-target-code');
  // A shopper who scanned a bagful needs to know this is one of several, or
  // the third identical-looking prompt reads as the app malfunctioning.
  expect(note.textContent).toContain('00049000028911');
  expect(note.textContent).toContain('3 left to place');
});

it('leads with the name confirmed in the camera, over the barcode (P9)', () => {
  renderDialog({ productName: 'Honey Nut Cheerios' });
  // A shopper matches a NAME to a row; the barcode stays beneath as the one
  // fact that identifies the package for certain.
  expect(screen.getByTestId('scan-target-name').textContent).toBe(
    'Honey Nut Cheerios',
  );
  expect(screen.getByTestId('scan-target-code').textContent).toBe(
    'Barcode 00049000028911',
  );
});

it('shows the barcode alone for a package that confirmed no name (Barcode only)', () => {
  renderDialog({ productName: null });
  expect(screen.queryByTestId('scan-target-name')).toBeNull();
  expect(screen.getByTestId('scan-target-code').textContent).toBe(
    'Barcode 00049000028911',
  );
});

it('names the last barcode without a queue count', () => {
  renderDialog({ remaining: 1 });
  expect(screen.getByTestId('scan-target-code').textContent).toBe(
    'Barcode 00049000028911',
  );
});

it('keeps skip, close and select as three different answers', () => {
  const { onSkip, onSelect, onClose } = renderDialog({ remaining: 2 });

  // Skip: this barcode goes unattached and the next one is asked about.
  fireEvent.click(screen.getByTestId('scan-target-skip'));
  expect(onSkip).toHaveBeenCalledTimes(1);
  expect(onSelect).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();

  // Close: the whole queue is abandoned. Nothing is attached either way -
  // a wrongly attached barcode writes a false verified fact (B1), and that
  // costs more than one more scan does.
  fireEvent.click(screen.getByTestId('modal-close'));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onSelect).not.toHaveBeenCalled();
});

it('words the skip for the last barcode as being off this receipt', () => {
  renderDialog({ remaining: 1 });
  // With nothing queued behind it, "skip this barcode" describes nothing the
  // user can see; what they are actually saying is that the package they are
  // holding is not on this receipt.
  expect(screen.getByTestId('scan-target-skip').textContent).toBe(
    'It is not on this receipt',
  );
});

it('says so when the receipt has no products to attach to', () => {
  renderDialog({ entries: [] });
  expect(screen.getByTestId('scan-target-list').textContent).toContain(
    'no products to attach a scan to',
  );
});

it('renders nothing when closed', () => {
  renderDialog({ isOpen: false });
  expect(screen.queryByTestId('modal')).toBeNull();
});
