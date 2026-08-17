import { z } from 'zod';
import {
  printedProductCodeSchema,
  refineReceiptLineProductCode,
} from '../../utils/receiptProductCode';

/**
 * Receipt schemas - receipt plan 1 section 5 (API layer, abbreviated names).
 *
 * The receipt row exists before the AI parse runs (D8), so every parsed
 * field is optional; `pst` is the parse state machine: 'P' pending,
 * 'C' complete, 'F' failed, 'H' held (Plan 3: a batch-uploaded image that
 * perceptually matches an existing receipt is persisted but NOT parsed -
 * no AI spend, no quota - pending a triage Keep/Discard decision).
 * Attachment is the nullable (schId, pos) pair; `histId` is stamped at
 * resolve (schId/pos retained for undo). Display resolution precedence:
 * histId if set, else (schId, pos), else unattached.
 *
 * All amounts are integer cents, unsigned per app convention.
 */

export const ReceiptParseStatusSchema = z.enum(['P', 'C', 'F', 'H']);
export type ReceiptParseStatus = z.infer<typeof ReceiptParseStatusSchema>;

export const ReceiptAttachModeSchema = z.enum(['A', 'R']); // Annotation | Recorded as transaction
export type ReceiptAttachMode = z.infer<typeof ReceiptAttachModeSchema>;

const isoDate = z.date().or(z.string().transform((val) => new Date(val)));

// Base schema (no server-assigned fields) - used by backups
export const ReceiptBaseSchema = z.object({
  // Attachment
  schId: z.string().optional(), // schedule_id; always paired with pos
  pos: z.number().int().optional(),
  histId: z.string().optional(), // history_id, stamped at resolve
  mode: ReceiptAttachModeSchema.optional(), // attach_mode
  txHash: z.string().max(16).optional(), // matched_transaction_hash
  dismissed: z.array(z.string().max(16)).default([]), // dismissed_reconciliation_hashes
  // Parse state machine (D8)
  pst: ReceiptParseStatusSchema.default('P'),
  perr: z.string().optional(), // parse_error
  // Parsed payload (null until pst = 'C')
  mer: z.string().optional(), // merchant_raw, as printed
  merN: z.string().optional(), // merchant_normalized, for matching
  addr: z.string().optional(), // store_address_raw (D11)
  city: z.string().optional(),
  state: z.string().optional(),
  postal: z.string().max(12).optional(),
  country: z.string().length(2).optional(),
  dt: isoDate.optional(), // receipt_date
  sub: z.number().int().optional(), // subtotal_amount, cents
  tax: z.number().int().optional(),
  tip: z.number().int().optional(),
  tot: z.number().int().optional(), // total_amount
  cur: z.string().length(3).default('USD'),
  // Capture/quality metadata
  img: z.string().optional(), // image_path (Storage object path)
  thumb: z.string().optional(), // thumbnail_path
  phash: z.string().max(16).optional(), // image_phash
  sha: z.string().max(64).optional(), // image_sha256
  lineCount: z.number().int().default(0), // line_item_count (denormalized)
  model: z.string().optional(), // parse_model
  conf: z.number().min(0).max(1).optional(), // parse_confidence
  corrected: z.boolean().default(false), // user_corrected
  fp: z.string().max(32).optional(), // fingerprint
  review: z.boolean().default(false), // needs_review (exception-based review, 7.1 step 5)
  scannedBy: z.string().optional(), // created_by_user_id (quota is the scanner's own, 7.8)
  segs: z.number().int().default(1), // image_segment_count (long receipts)
  src: z.enum(['camera', 'library', 'file', 'share']).default('camera'), // capture_method (electronic receipts: file import / OS share sheet)
});

export const ReceiptSchema = ReceiptBaseSchema.extend({
  id: z.string(),
  bgt: z.string(), // budget_id
  cre: isoDate, // created_at
  upd: isoDate, // updated_at
  ver: z.number().int().positive(), // version (SSE version gating)
  // Plan 3 (bulk backfill). Server-assigned receipt-id references, so NOT
  // in ReceiptBaseSchema (backups are name-based and do not preserve ids).
  batch: z.string().optional(), // upload_batch_id (groups one backfill upload)
  dupeOf: z.string().optional(), // duplicate_of_receipt_id (suspected original, dedup layers 2-3)
  pdf: z.boolean().default(false), // is_pdf: parse source is an original PDF document (electronic receipt)
  // Plan 5 (migration 088): the original receipt this one is a refund/credit
  // for. When set, this receipt's deductible lines SUBTRACT from that
  // original's deductible base in the tax report (decision R1/R2).
  adj: z.string().optional(), // adjusts_receipt_id
});

export type Receipt = z.infer<typeof ReceiptSchema>;
export type ReceiptBase = z.infer<typeof ReceiptBaseSchema>;

// Line items (D7: dedicated table; D12: per-line tax deductibility)
export const ReceiptLineItemBaseSchema = z.object({
  line: z.number().int(), // line_no
  raw: z.string(), // raw_text, exactly as printed
  // Printed product code (UPC/EAN/GTIN/PLU), digits exactly as printed; absent
  // when the line prints none (restaurants, PDF invoices, weighed produce).
  // The shape is the shared contract, not free text: this column is identity
  // (see utils/receiptProductCode).
  upc: printedProductCodeSchema.optional(),
  // name_normalized. On a READ this is the name to SHOW: the budget's own name
  // for the product where it has one, resolved on the way out of the database
  // (I.5), and the stored column where it does not. It is also the field the
  // line-items editor sends back, so the save inverts that resolution before it
  // touches the record (`withoutDisplayNameEcho`) - an untouched line's stored
  // name survives a save of the line beside it. ABSENT on a save means the user
  // CLEARED the name: the record takes the blank and the memory's answer for
  // that line is withdrawn with it, so the next read cannot re-derive the name
  // that was just deleted (I9).
  nm: z.string().optional(),
  brand: z.string().optional(),
  prod: z.string().optional(), // product_canonical (D9 taxonomy key)
  qty: z.number().optional(), // quantity
  unit: z.string().optional(),
  unitPrice: z.number().int().optional(), // cents
  tot: z.number().int(), // total_price, cents
  disc: z.boolean().default(false), // is_discount
  catHint: z.string().optional(), // category_hint, advisory only
  taxable: z.boolean().nullish(), // is_taxable; null when not printed (D12)
  ded: z.boolean().default(false), // is_tax_deductible, user-set
  taxonomyVer: z.number().int().default(1), // taxonomy_version (D9)
});

export const ReceiptLineItemSchema = ReceiptLineItemBaseSchema.extend({
  id: z.string(),
  rcptId: z.string(), // receipt_id
  bgt: z.string(), // budget_id (denormalized for RLS)
  cre: isoDate,
  /**
   * This name is the one THIS BUDGET gave the product on this line, not the
   * parser's read (scan accuracy S8). Derived on read by comparing the stored
   * name with the budget's remembered name (`receipt_product_names`), so a
   * remembered name is never mistaken for a fresh identification. The product
   * is identified the same way the next scan identifies it (I1): by the printed
   * code `upc` where the register printed one, and by the merchant plus the
   * line's printed wording where it did not - so the flag reaches the five
   * sampled chains in six that print no code. Read-only: it is never sent back
   * on a save, and it says nothing about any other budget - the memory is per
   * budget by construction (D2).
   */
  rem: z.boolean().optional(),
  /**
   * The name shown came from a PAIRED PRODUCT RECORD (photo-first capture P5):
   * the record a barcode scan bound this line to, whose name a package photo
   * was read for or a person confirmed at capture. Derived on read, exactly as
   * `rem` is, by the ONE display resolver that ranks a line's name: this
   * budget's typed name (`rem`) > the paired record's name (`scn`) > the
   * parse's name, so a line carries `rem` or `scn` or neither, never both. Read
   * only and never sent back on a save; a save that echoes the record's name
   * is an echo (no memory row is written), because the resolver that set this
   * flag is the same one the save inverts. Only `true` is a value: a line
   * that shows the parse's name simply omits it, so "not scanned" has one
   * spelling on the wire.
   */
  scn: z.literal(true).optional(),
}).superRefine(refineReceiptLineProductCode);

export type ReceiptLineItem = z.infer<typeof ReceiptLineItemSchema>;
export type ReceiptLineItemBase = z.infer<typeof ReceiptLineItemBaseSchema>;

// Merchant aliases (7.7 learning loop; server-side matching input, no SSE)
export const MerchantAliasBaseSchema = z.object({
  mer: z.string(), // receipt_merchant (normalized printed merchant)
  bank: z.string(), // bank_descriptor (normalized settled descriptor)
  cnt: z.number().int().default(1), // confirmed_count
});

export const MerchantAliasSchema = MerchantAliasBaseSchema.extend({
  id: z.string(),
  bgt: z.string(),
  cre: isoDate,
  upd: isoDate,
});

export type MerchantAlias = z.infer<typeof MerchantAliasSchema>;
export type MerchantAliasBase = z.infer<typeof MerchantAliasBaseSchema>;

/**
 * Summary shape carried by receipt SSE events (plan 1 section 7.5 payload
 * tiering): exactly enough to render or update a list row without a fetch.
 * Line items never travel over SSE.
 */
export const ReceiptSummarySchema = z.object({
  id: z.string(),
  bgt: z.string(),
  ver: z.number().int(),
  pst: ReceiptParseStatusSchema,
  mer: z.string().optional(),
  dt: isoDate.optional(),
  tot: z.number().int().optional(),
  schId: z.string().optional(),
  pos: z.number().int().optional(),
  histId: z.string().optional(),
  mode: ReceiptAttachModeSchema.optional(),
  lineCount: z.number().int(),
  review: z.boolean().default(false),
  // Non-batch receipts that the post-parse fingerprint check (layer 3)
  // flags travel their suspected original over SSE so the list can badge
  // the pair without a refetch. Batch rows are suppressed from per-entity
  // events entirely (excessive tier), so this is for single scans.
  dupeOf: z.string().optional(),
  // Plan 5: a refund/credit link change travels over SSE so the list can show
  // "Refund for ..." without a refetch.
  adj: z.string().optional(),
});

export type ReceiptSummary = z.infer<typeof ReceiptSummarySchema>;

/**
 * SSE delivery tiering constants (plan 1 section 7.5).
 * Bulk events chunk receipt ids at MAX_RECEIPT_IDS_PER_EVENT per event
 * (a 120-receipt detach = 3 chunked events). Operations past
 * RECEIPT_BULK_EVENT_MAX_IDS emit no per-entity events at all - only
 * throttled batch progress plus a terminal complete (excessive tier).
 */
export const MAX_RECEIPT_IDS_PER_EVENT = 50;
export const RECEIPT_BULK_EVENT_MAX_IDS = 200;

/**
 * Excessive-tier batch progress payload (plan 1 section 7.5; Plan 3 bulk
 * backfill). A backfill batch emits NO per-entity receipt events; instead
 * the server pushes throttled `receipt-batch` progress (counts only, one
 * event per few seconds, transient and lossy by design) and the client
 * triggers one terminal `receipt-batch` complete that refetches the list.
 * These counts are also the authoritative source the triage screen polls.
 */
export const ReceiptBatchCountsSchema = z.object({
  total: z.number().int(), // all rows tagged with this upload_batch_id
  parsed: z.number().int(), // pst 'C'
  failed: z.number().int(), // pst 'F'
  held: z.number().int(), // pst 'H' (dedup layer 2 hold-without-parse)
  duplicates: z.number().int(), // duplicate_of_receipt_id set (layers 2-3)
  pending: z.number().int(), // pst 'P' (still parsing / queued)
});
export type ReceiptBatchCounts = z.infer<typeof ReceiptBatchCountsSchema>;

export const ReceiptBatchProgressSchema = z.object({
  batchId: z.string(),
  counts: ReceiptBatchCountsSchema,
});
export type ReceiptBatchProgress = z.infer<typeof ReceiptBatchProgressSchema>;

/**
 * Server-side parse concurrency for backfill (Plan 3 section 6): backfill
 * parses run at most this many at once per process so interactive scans
 * (which bypass the queue) keep priority and AI spend stays smooth.
 */
export const BACKFILL_PARSE_CONCURRENCY = 3;

/** Max sha256 hashes accepted by one layer-1 precheck call. */
export const RECEIPT_PRECHECK_MAX_HASHES = 400;
