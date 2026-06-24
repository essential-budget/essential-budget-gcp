/**
 * Pure receipt transforms (receipt plan 1, test plan 10.1: transforms and
 * attachment precedence as pure functions). No DB, no I/O - unit-testable
 * without a repository instance.
 */

import { toNoonUtc } from '../services/auto-resolve.deterministic';
import type {
  Receipt,
  ReceiptSummary,
  ReceiptParseStatus,
  ReceiptAttachMode,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { ReceiptRow } from './receipt.repository';

/** PostgreSQL DATE columns parse to midnight UTC; the app convention is
 * noon UTC for date-only values (date-patterns.md). */
function dateColToNoonUtc(value: Date | string): Date {
  return toNoonUtc(typeof value === 'string' ? new Date(value) : value);
}

/** DB row (snake_case) → API shape (abbreviated). */
export function receiptRowToFrontend(row: ReceiptRow): Receipt {
  return {
    id: row.id,
    bgt: row.budget_id,
    ...(row.schedule_id && { schId: row.schedule_id }),
    ...(row.position !== null && { pos: row.position }),
    ...(row.history_id && { histId: row.history_id }),
    ...(row.attach_mode && {
      mode: row.attach_mode.trim() as ReceiptAttachMode,
    }),
    ...(row.matched_transaction_hash && {
      txHash: row.matched_transaction_hash,
    }),
    ...(row.paid_from_account_id && { paidFrom: row.paid_from_account_id }),
    dismissed: row.dismissed_reconciliation_hashes ?? [],
    pst: row.parse_status.trim() as ReceiptParseStatus,
    ...(row.parse_error && { perr: row.parse_error }),
    ...(row.merchant_raw && { mer: row.merchant_raw }),
    ...(row.merchant_normalized && { merN: row.merchant_normalized }),
    ...(row.store_address_raw && { addr: row.store_address_raw }),
    ...(row.store_city && { city: row.store_city }),
    ...(row.store_state && { state: row.store_state }),
    ...(row.store_postal && { postal: row.store_postal }),
    ...(row.store_country && { country: row.store_country.trim() }),
    ...(row.receipt_date && { dt: dateColToNoonUtc(row.receipt_date) }),
    ...(row.subtotal_amount !== null && { sub: Number(row.subtotal_amount) }),
    ...(row.tax_amount !== null && { tax: Number(row.tax_amount) }),
    ...(row.tip_amount !== null && { tip: Number(row.tip_amount) }),
    ...(row.total_amount !== null && { tot: Number(row.total_amount) }),
    cur: row.currency.trim(),
    ...(row.image_path && { img: row.image_path }),
    ...(row.thumbnail_path && { thumb: row.thumbnail_path }),
    ...(row.image_phash && { phash: row.image_phash }),
    ...(row.image_sha256 && { sha: row.image_sha256 }),
    lineCount: Number(row.line_item_count),
    ...(row.parse_model && { model: row.parse_model }),
    ...(row.parse_confidence !== null && {
      conf: Number(row.parse_confidence),
    }),
    corrected: row.user_corrected,
    ...(row.fingerprint && { fp: row.fingerprint }),
    review: row.needs_review,
    ...(row.created_by_user_id && { scannedBy: row.created_by_user_id }),
    segs: Number(row.image_segment_count ?? 1),
    src: (row.capture_method ?? 'camera') as Receipt['src'],
    pdf: row.is_pdf ?? false,
    ...(row.upload_batch_id && { batch: row.upload_batch_id }),
    ...(row.duplicate_of_receipt_id && {
      dupeOf: row.duplicate_of_receipt_id,
    }),
    ...(row.adjusts_receipt_id && { adj: row.adjusts_receipt_id }),
    cre: row.created_at,
    upd: row.updated_at,
    ver: row.version,
  };
}

/** Summary payload for SSE events (plan section 7.5 payload tiering):
 * exactly enough to render or update a list row without a fetch. */
export function receiptRowToSummary(row: ReceiptRow): ReceiptSummary {
  return {
    id: row.id,
    bgt: row.budget_id,
    ver: row.version,
    pst: row.parse_status.trim() as ReceiptParseStatus,
    ...(row.merchant_raw && { mer: row.merchant_raw }),
    ...(row.receipt_date && { dt: dateColToNoonUtc(row.receipt_date) }),
    ...(row.total_amount !== null && { tot: Number(row.total_amount) }),
    ...(row.schedule_id && { schId: row.schedule_id }),
    ...(row.position !== null && { pos: row.position }),
    ...(row.history_id && { histId: row.history_id }),
    ...(row.attach_mode && {
      mode: row.attach_mode.trim() as ReceiptAttachMode,
    }),
    lineCount: Number(row.line_item_count),
    review: row.needs_review,
    ...(row.duplicate_of_receipt_id && {
      dupeOf: row.duplicate_of_receipt_id,
    }),
    ...(row.adjusts_receipt_id && { adj: row.adjusts_receipt_id }),
  };
}

export type ReceiptAttachmentState = 'resolved' | 'attached' | 'unattached';

/**
 * Display resolution precedence (plan section 6): history_id if set, else
 * (schedule_id, position), else unattached.
 */
export function receiptAttachmentState(receipt: {
  histId?: string;
  schId?: string;
  pos?: number;
}): ReceiptAttachmentState {
  if (receipt.histId) return 'resolved';
  if (receipt.schId && receipt.pos !== undefined) return 'attached';
  return 'unattached';
}
