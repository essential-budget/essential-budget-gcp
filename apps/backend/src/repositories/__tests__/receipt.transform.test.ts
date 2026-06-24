/**
 * Unit Tests: receipt.transform (receipt plan 1, test plan 10.1 Phase 1:
 * repository transforms + attachment precedence as pure functions).
 */

import { describe, it, expect } from 'bun:test';
import {
  receiptRowToFrontend,
  receiptRowToSummary,
  receiptAttachmentState,
} from '../receipt.transform';
import type { ReceiptRow } from '../receipt.repository';

function makeRow(overrides: Partial<ReceiptRow> = {}): ReceiptRow {
  return {
    id: 'r-1',
    budget_id: 'b-1',
    schedule_id: null,
    position: null,
    history_id: null,
    attach_mode: null,
    matched_transaction_hash: null,
    paid_from_account_id: null,
    dismissed_reconciliation_hashes: [],
    parse_status: 'P',
    parse_error: null,
    merchant_raw: null,
    merchant_normalized: null,
    store_address_raw: null,
    store_city: null,
    store_state: null,
    store_postal: null,
    store_country: null,
    receipt_date: null,
    subtotal_amount: null,
    tax_amount: null,
    tip_amount: null,
    total_amount: null,
    currency: 'USD',
    image_path: null,
    thumbnail_path: null,
    image_phash: null,
    image_sha256: null,
    line_item_count: 0,
    parse_model: null,
    parse_confidence: null,
    user_corrected: false,
    fingerprint: null,
    needs_review: false,
    created_by_user_id: null,
    image_segment_count: 1,
    capture_method: 'camera',
    is_pdf: false,
    upload_batch_id: null,
    duplicate_of_receipt_id: null,
    adjusts_receipt_id: null,
    contribution_exempt: false,
    created_at: new Date('2026-06-01T08:00:00Z'),
    updated_at: new Date('2026-06-01T08:00:00Z'),
    version: 1,
    ...overrides,
  };
}

describe('receiptRowToFrontend', () => {
  it('maps a pending (just-persisted, D8) row with nulls omitted', () => {
    const receipt = receiptRowToFrontend(makeRow());
    expect(receipt.id).toBe('r-1');
    expect(receipt.bgt).toBe('b-1');
    expect(receipt.pst).toBe('P');
    expect(receipt.cur).toBe('USD');
    expect(receipt.lineCount).toBe(0);
    expect(receipt.corrected).toBe(false);
    expect(receipt.ver).toBe(1);
    expect(receipt.schId).toBeUndefined();
    expect(receipt.mer).toBeUndefined();
    expect(receipt.dt).toBeUndefined();
    expect(receipt.dismissed).toEqual([]);
  });

  it('maps a fully parsed row', () => {
    const receipt = receiptRowToFrontend(
      makeRow({
        schedule_id: 's-1',
        position: 3,
        attach_mode: 'A',
        matched_transaction_hash: 'abcdef0123456789',
        paid_from_account_id: 'a-1',
        parse_status: 'C',
        merchant_raw: 'Walmart',
        merchant_normalized: 'WALMART',
        store_city: 'Denver',
        store_country: 'US',
        receipt_date: new Date('2026-06-08T00:00:00Z'), // DATE col: midnight UTC
        subtotal_amount: 1999,
        tax_amount: 160,
        total_amount: 2159,
        line_item_count: 12,
        parse_confidence: '0.97', // numeric comes back as string
        fingerprint: 'fp123',
        version: 4,
      }),
    );
    expect(receipt.schId).toBe('s-1');
    expect(receipt.pos).toBe(3);
    expect(receipt.mode).toBe('A');
    expect(receipt.txHash).toBe('abcdef0123456789');
    expect(receipt.paidFrom).toBe('a-1');
    expect(receipt.pst).toBe('C');
    expect(receipt.mer).toBe('Walmart');
    expect(receipt.merN).toBe('WALMART');
    expect(receipt.country).toBe('US');
    expect(receipt.sub).toBe(1999);
    expect(receipt.tax).toBe(160);
    expect(receipt.tot).toBe(2159);
    expect(receipt.lineCount).toBe(12);
    expect(receipt.conf).toBe(0.97);
    expect(receipt.fp).toBe('fp123');
    expect(receipt.ver).toBe(4);
    // DATE column (midnight UTC) is normalized to noon UTC per the app's
    // date convention (date-patterns.md)
    expect(receipt.dt!.toISOString()).toBe('2026-06-08T12:00:00.000Z');
  });

  it('preserves position 0 (falsy but valid)', () => {
    const receipt = receiptRowToFrontend(
      makeRow({ schedule_id: 's-1', position: 0 }),
    );
    expect(receipt.pos).toBe(0);
  });

  it('trims char(n) column padding', () => {
    const receipt = receiptRowToFrontend(
      makeRow({ attach_mode: 'R', currency: 'USD', store_country: 'US' }),
    );
    expect(receipt.mode).toBe('R');
    expect(receipt.cur).toBe('USD');
  });

  it('maps Plan 3 batch + duplicate fields, omitting nulls', () => {
    const plain = receiptRowToFrontend(makeRow());
    expect(plain.batch).toBeUndefined();
    expect(plain.dupeOf).toBeUndefined();

    const held = receiptRowToFrontend(
      makeRow({
        parse_status: 'H',
        upload_batch_id: 'batch-1',
        duplicate_of_receipt_id: 'orig-1',
      }),
    );
    expect(held.pst).toBe('H');
    expect(held.batch).toBe('batch-1');
    expect(held.dupeOf).toBe('orig-1');
  });
});

describe('receiptRowToSummary', () => {
  it('carries exactly the list-row fields', () => {
    const summary = receiptRowToSummary(
      makeRow({
        merchant_raw: 'Target',
        receipt_date: new Date('2026-06-05T00:00:00Z'),
        total_amount: 4321,
        schedule_id: 's-9',
        position: 2,
        history_id: 'h-1',
        attach_mode: 'A',
        line_item_count: 5,
        parse_status: 'C',
        version: 7,
      }),
    );
    expect(summary).toEqual({
      id: 'r-1',
      bgt: 'b-1',
      ver: 7,
      pst: 'C',
      mer: 'Target',
      dt: new Date('2026-06-05T12:00:00.000Z'),
      tot: 4321,
      schId: 's-9',
      pos: 2,
      histId: 'h-1',
      mode: 'A',
      lineCount: 5,
      review: false,
    });
  });

  it('never includes line items or image paths (payload tiering)', () => {
    const summary = receiptRowToSummary(
      makeRow({ image_path: 'receipts/b-1/r-1.jpg' }),
    ) as Record<string, unknown>;
    expect(summary.img).toBeUndefined();
    expect(summary.image_path).toBeUndefined();
    expect(summary.lines).toBeUndefined();
  });

  it('carries a fingerprint-duplicate pairing (layer 3) for single scans', () => {
    const summary = receiptRowToSummary(
      makeRow({ duplicate_of_receipt_id: 'orig-9' }),
    );
    expect(summary.dupeOf).toBe('orig-9');
    // Batch grouping is not part of the SSE summary (batch rows are
    // suppressed from per-entity events entirely).
    expect(summary as Record<string, unknown>).not.toHaveProperty('batch');
  });

  it('maps adjusts_receipt_id to adj on the frontend shape and summary (Plan 5)', () => {
    const full = receiptRowToFrontend(
      makeRow({ adjusts_receipt_id: 'original-7' }),
    );
    expect(full.adj).toBe('original-7');
    const summary = receiptRowToSummary(
      makeRow({ adjusts_receipt_id: 'original-7' }),
    );
    expect(summary.adj).toBe('original-7');
    // A normal receipt omits adj entirely (not null).
    expect(
      receiptRowToFrontend(makeRow({})) as Record<string, unknown>,
    ).not.toHaveProperty('adj');
  });
});

describe('receiptAttachmentState (display precedence, plan section 6)', () => {
  it('histId wins over (schId, pos)', () => {
    expect(
      receiptAttachmentState({ histId: 'h-1', schId: 's-1', pos: 1 }),
    ).toBe('resolved');
  });
  it('histId alone is resolved (undo keeps sch/pos, but resolve wins)', () => {
    expect(receiptAttachmentState({ histId: 'h-1' })).toBe('resolved');
  });
  it('(schId, pos) without histId is attached', () => {
    expect(receiptAttachmentState({ schId: 's-1', pos: 0 })).toBe('attached');
  });
  it('neither is unattached', () => {
    expect(receiptAttachmentState({})).toBe('unattached');
  });
});
