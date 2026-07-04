/**
 * ClarifyProductsDialog: the post-scan clarify surface, now a DRAFT editor
 * (the Itemize pattern). Covers the two groups (unclear lines with clarify
 * inputs vs. clear lines with optional rename inputs, discounts excluded),
 * that it has NO Save of its own (the page toolbar persists the draft),
 * draft reporting via onNamesChange, reopen re-seeding from the host draft,
 * and no re-seed on the prop echo while typing.
 */

import React from 'react';
import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ReceiptLineItem } from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children, onSave, onClose, title }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <h1>{title}</h1>
        {onSave && (
          <button data-testid="save-btn" onClick={onSave}>
            Save
          </button>
        )}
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
  IonList: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children, ...p }: any) => (
    <span className={p.className}>{children}</span>
  ),
}));

import ClarifyProductsDialog from './ClarifyProductsDialog';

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

function renderDialog(
  props: Partial<React.ComponentProps<typeof ClarifyProductsDialog>> = {},
) {
  const onNamesChange = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <ClarifyProductsDialog
      isOpen
      onClose={onClose}
      lines={LINES}
      names={null}
      onNamesChange={onNamesChange}
      {...props}
    />,
  );
  return { onNamesChange, onClose, view };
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

it('has no Save of its own: edits are drafts the page toolbar persists', () => {
  renderDialog();
  expect(screen.queryByTestId('save-btn')).toBeNull();
  expect(screen.getByTestId('close-btn')).toBeTruthy();
});

it('reports the full name draft up on every edit', () => {
  const { onNamesChange } = renderDialog();
  fireEvent.change(screen.getByTestId('clarify-input-u1'), {
    target: { value: 'shower curtain rings' },
  });
  expect(onNamesChange).toHaveBeenLastCalledWith({
    u1: 'shower curtain rings',
    u2: 'UNKNOWN 12CT',
    c1: 'Organic Bananas',
  });
  fireEvent.change(screen.getByTestId('rename-input-c1'), {
    target: { value: 'Bananas' },
  });
  expect(onNamesChange).toHaveBeenLastCalledWith({
    u1: 'shower curtain rings',
    u2: 'UNKNOWN 12CT',
    c1: 'Bananas',
  });
});

it('re-seeds a reopen from the host draft overlaid on the display names', () => {
  renderDialog({ names: { u1: 'shower curtain rings' } });
  expect(
    (screen.getByTestId('clarify-input-u1') as HTMLInputElement).value,
  ).toBe('shower curtain rings');
  // Lines absent from the draft fall back to their display name.
  expect(
    (screen.getByTestId('rename-input-c1') as HTMLInputElement).value,
  ).toBe('Organic Bananas');
});

it('never re-seeds on the prop echo while open (typing survives)', () => {
  const { view } = renderDialog();
  fireEvent.change(screen.getByTestId('clarify-input-u1'), {
    target: { value: 'shower cu' },
  });
  // The host holds the draft and echoes it back down as `names`.
  view.rerender(
    <ClarifyProductsDialog
      isOpen
      onClose={vi.fn()}
      lines={LINES}
      names={{ u1: 'shower cu', u2: 'UNKNOWN 12CT', c1: 'Organic Bananas' }}
      onNamesChange={vi.fn()}
    />,
  );
  expect(
    (screen.getByTestId('clarify-input-u1') as HTMLInputElement).value,
  ).toBe('shower cu');
});

it('reads as a plain rename dialog (no clarify group) when every product is recognized', () => {
  renderDialog({
    lines: [
      line({ id: 'c1', nm: 'Organic Bananas', prod: 'bananas' }),
      line({ id: 'c2', nm: 'Whole Milk', prod: 'milk' }),
    ],
  });
  // Broadened entry point: a fully-recognized receipt still opens the dialog,
  // which drops Group 1 and reframes as a rename.
  expect(screen.getByRole('heading').textContent).toBe('Rename Products');
  expect(screen.getByText('Rename products (optional)')).toBeTruthy();
  expect(screen.queryByTestId('clarify-input-c1')).toBeNull();
  expect(screen.getByTestId('rename-input-c1')).toBeTruthy();
  expect(screen.getByTestId('rename-input-c2')).toBeTruthy();
});
