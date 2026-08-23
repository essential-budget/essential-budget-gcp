/**
 * Unit Tests: ReceiptListItem (receipt plan 1, 7.4 list row) - processing
 * card, badge matrix (new / failed / review / attachment), and the
 * "items vs Not itemized" chip. Pure render states; thumbnail fetch mocked.
 */

import React from 'react';
import { DateUtils } from '@my-eb-app/shared';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockGetThumbnailUrl } = vi.hoisted(() => ({
  mockGetThumbnailUrl: vi.fn(),
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: { getThumbnailUrl: mockGetThumbnailUrl },
}));

vi.mock('../utils/receiptMoney', () => ({
  formatCents: (cents?: number, cur = 'USD') =>
    cents === undefined ? '' : `${cur} ${(cents / 100).toFixed(2)}`,
}));

vi.mock('@ionic/react', () => ({
  IonItem: ({ children, onClick, ...rest }: any) => (
    <div role="button" onClick={onClick} data-testid={rest['data-testid']}>
      {children}
    </div>
  ),
  IonLabel: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonBadge: ({ children, className, ...rest }: any) => (
    <span data-testid={rest['data-testid']} className={className}>
      {children}
    </span>
  ),
  IonSpinner: () => <span data-testid="spinner" />,
}));

vi.mock('@/core/components/IconButton', () => ({
  IconButton: ({ ariaLabel, onClick }: any) => (
    <button aria-label={ariaLabel} onClick={onClick}>
      {ariaLabel}
    </button>
  ),
}));

import ReceiptListItem, { attachmentState } from './ReceiptListItem';
import { createUploadPlaceholder } from '../utils/uploadPlaceholder';

function makeReceipt(overrides: Partial<Receipt> = {}): Receipt {
  return {
    id: 'r-1',
    bgt: 'b-1',
    ver: 1,
    pst: 'C',
    mer: 'Walmart',
    dt: new Date('2026-06-08T12:00:00Z'),
    tot: 1493,
    cur: 'USD',
    lineCount: 3,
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
  mockGetThumbnailUrl.mockReset();
  mockGetThumbnailUrl.mockResolvedValue('blob:thumb');
});

describe('attachmentState precedence (plan section 6)', () => {
  it('histId wins over (schId, pos)', () => {
    expect(
      attachmentState(makeReceipt({ histId: 'h-1', schId: 's-1', pos: 1 })),
    ).toBe('resolved');
  });
  it('(schId, pos 0) without histId is attached', () => {
    expect(attachmentState(makeReceipt({ schId: 's-1', pos: 0 }))).toBe(
      'attached',
    );
  });
  it('neither is unattached', () => {
    expect(attachmentState(makeReceipt())).toBe('unattached');
  });
});

describe('processing card (pst = P)', () => {
  it('renders the spinner card instead of a row, opening via its chevron', () => {
    const onClick = vi.fn();
    render(
      <ReceiptListItem receipt={makeReceipt({ pst: 'P' })} onClick={onClick} />,
    );
    expect(screen.getByTestId('receipt-processing-card')).toBeInTheDocument();
    expect(screen.getByText('Reading receipt…')).toBeInTheDocument();
    expect(screen.queryByTestId('receipt-row')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Open receipt'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('does not fetch a thumbnail while parsing', () => {
    render(
      <ReceiptListItem
        receipt={makeReceipt({ pst: 'P', thumb: 'receipts/b-1/r-1_thumb.jpg' })}
        onClick={vi.fn()}
      />,
    );
    expect(mockGetThumbnailUrl).not.toHaveBeenCalled();
  });

  // Instant-upload plan IP3: the synthetic client placeholder must render as
  // the exact same "Reading receipt…" processing card, so the pre-POST feedback
  // is visually identical to a real processing row (no component divergence).
  it('a synthetic upload placeholder renders as the "Reading receipt…" card', () => {
    render(
      <ReceiptListItem
        receipt={createUploadPlaceholder(0, 'b-1', 'camera')}
        onClick={vi.fn()}
      />,
    );
    expect(screen.getByTestId('receipt-processing-card')).toBeInTheDocument();
    expect(screen.getByText('Reading receipt…')).toBeInTheDocument();
    expect(screen.queryByTestId('receipt-row')).not.toBeInTheDocument();
  });
});

describe('row navigation', () => {
  it('opens the receipt from its chevron, not a row-body tap', () => {
    const onClick = vi.fn();
    render(<ReceiptListItem receipt={makeReceipt()} onClick={onClick} />);
    // Tapping the row body (merchant) must not navigate; the chevron does.
    fireEvent.click(screen.getByText('Walmart'));
    expect(onClick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Open Walmart'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('badge matrix', () => {
  it('an UNLINKED row carries no attachment badge at all', () => {
    // Owner, 2026-08-07: linking is optional (plenty of people scan only for
    // the reports, shopping lists, and recipe costs), so "Not linked" on every
    // row read as a standing warning. No link, no badge.
    render(<ReceiptListItem receipt={makeReceipt()} onClick={vi.fn()} />);
    expect(screen.getByText('Walmart')).toBeInTheDocument();
    expect(screen.getByText(/3 items/)).toBeInTheDocument();
    expect(screen.queryByTestId('badge-attachment')).not.toBeInTheDocument();
    expect(screen.queryByText(/Not linked/)).not.toBeInTheDocument();
    expect(screen.getByText('USD 14.93')).toBeInTheDocument();
    expect(screen.queryByTestId('badge-new')).not.toBeInTheDocument();
    expect(screen.queryByTestId('badge-failed')).not.toBeInTheDocument();
    expect(screen.queryByTestId('badge-review')).not.toBeInTheDocument();
  });

  it('failed parse shows "Scan failed"', () => {
    render(
      <ReceiptListItem
        receipt={makeReceipt({ pst: 'F', review: true })}
        onClick={vi.fn()}
      />,
    );
    expect(screen.getByTestId('badge-failed')).toHaveTextContent('Scan failed');
  });

  it('a needs-review parse carries no badge (the review badge was removed)', () => {
    render(
      <ReceiptListItem
        receipt={makeReceipt({ review: true })}
        onClick={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('badge-review')).not.toBeInTheDocument();
  });

  it('fingerprint-flagged row shows "Possible duplicate"', () => {
    render(
      <ReceiptListItem
        receipt={makeReceipt({ review: true, dupeOf: 'orig-1' })}
        onClick={vi.fn()}
      />,
    );
    expect(screen.getByTestId('badge-duplicate')).toHaveTextContent(
      'Possible duplicate',
    );
  });

  it('isNew shows the New badge (auto-filed until seen, 7.1)', () => {
    render(<ReceiptListItem receipt={makeReceipt()} onClick={vi.fn()} isNew />);
    expect(screen.getByTestId('badge-new')).toHaveTextContent('New');
  });

  it('a linked badge names what the receipt is linked TO', () => {
    const { unmount } = render(
      <ReceiptListItem
        receipt={makeReceipt({ schId: 's-1', pos: 0 })}
        onClick={vi.fn()}
        linkedTo="Groceries"
      />,
    );
    expect(screen.getByTestId('badge-attachment')).toHaveTextContent(
      'Linked to Groceries',
    );
    unmount();
    render(
      <ReceiptListItem
        receipt={makeReceipt({ histId: 'h-1', schId: 's-1', pos: 0 })}
        onClick={vi.fn()}
        linkedTo="Groceries"
      />,
    );
    expect(screen.getByTestId('badge-attachment')).toHaveTextContent(
      'Resolved: Groceries',
    );
  });

  it('falls back to the bare wording when the flow name is unknown', () => {
    // Flows may not have hydrated yet, and a receipt can outlive the flow it
    // was linked to: a miss must read as "Linked", never as an error.
    render(
      <ReceiptListItem
        receipt={makeReceipt({ schId: 's-1', pos: 0 })}
        onClick={vi.fn()}
      />,
    );
    expect(screen.getByTestId('badge-attachment')).toHaveTextContent('Linked');
  });

  it('linked shows "Linked"; a resolved receipt shows "Resolved"', () => {
    const { unmount } = render(
      <ReceiptListItem
        receipt={makeReceipt({ schId: 's-1', pos: 0 })}
        onClick={vi.fn()}
      />,
    );
    expect(screen.getByTestId('badge-attachment')).toHaveTextContent('Linked');
    unmount();
    render(
      <ReceiptListItem
        receipt={makeReceipt({ histId: 'h-1' })}
        onClick={vi.fn()}
      />,
    );
    expect(screen.getByTestId('badge-attachment')).toHaveTextContent(
      'Resolved',
    );
  });

  it('zero lines reads "Not itemized"; missing merchant/date fall back', () => {
    render(
      <ReceiptListItem
        receipt={makeReceipt({ lineCount: 0, mer: undefined, dt: undefined })}
        onClick={vi.fn()}
      />,
    );
    expect(screen.getByText('Unknown merchant')).toBeInTheDocument();
    expect(screen.getByText(/No date/)).toBeInTheDocument();
    expect(screen.getByText(/Not itemized/)).toBeInTheDocument();
  });
});

it('formats the date through the shared formatter and the date-format preference', () => {
  // One formatter for both receipt surfaces (audit P2-6: the list said
  // 6/8/2026 while the detail said 2026-06-08). No provider here, so the
  // preference hook answers its 'medium' default, and the row must show
  // exactly what DateUtils makes of the same instant.
  render(<ReceiptListItem receipt={makeReceipt()} onClick={vi.fn()} />);
  const expected = DateUtils.formatDate(
    new Date('2026-06-08T12:00:00Z'),
    'medium',
  );
  expect(
    screen.getByText(
      new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    ),
  ).toBeInTheDocument();
  expect(screen.queryByText(/6\/8\/2026/)).toBeNull();
});
