/**
 * Unit tests: capture_method -> src and is_pdf -> pdf mapping in
 * receiptRowToFrontend (Plan 4 Milestone A, migration 087).
 */

import { describe, it, expect } from 'bun:test';
import { receiptRowToFrontend } from '../receipt.transform';
import type { ReceiptRow } from '../receipt.repository';

function row(overrides: Partial<ReceiptRow>): ReceiptRow {
  return {
    id: 'r',
    budget_id: 'b',
    schedule_id: null,
    position: null,
    history_id: null,
    attach_mode: null,
    matched_transaction_hash: null,
    paid_from_account_id: null,
    dismissed_reconciliation_hashes: [],
    parse_status: 'C',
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

describe('receiptRowToFrontend capture metadata', () => {
  it('maps capture_method to src and is_pdf to pdf for a PDF import', () => {
    const receipt = receiptRowToFrontend(
      row({ capture_method: 'file', is_pdf: true }),
    );
    expect(receipt.src).toBe('file');
    expect(receipt.pdf).toBe(true);
  });

  it('maps a shared image import', () => {
    const receipt = receiptRowToFrontend(
      row({ capture_method: 'share', is_pdf: false }),
    );
    expect(receipt.src).toBe('share');
    expect(receipt.pdf).toBe(false);
  });

  it('defaults a camera scan', () => {
    const receipt = receiptRowToFrontend(row({}));
    expect(receipt.src).toBe('camera');
    expect(receipt.pdf).toBe(false);
  });
});
