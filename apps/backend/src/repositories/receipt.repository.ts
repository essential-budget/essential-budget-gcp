import { BaseRepository, RepositoryOptions } from './base.repository';
import {
  createReceiptEvent,
  createReceiptBulkEvents,
  createReceiptBatchEvent,
  createReceiptSyncEvent,
  type ReceiptSyncEventData,
} from '../types/events';
import { VersionConflictError } from '../errors/version-conflict.error';
import { ReceiptAdjustLinkError } from '../errors/receipt.errors';
import type {
  Receipt,
  ReceiptLineItem,
  ReceiptSummary,
  ReceiptParseStatus,
  ReceiptAttachMode,
  ReceiptBatchCounts,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptRowToFrontend, receiptRowToSummary } from './receipt.transform';
import {
  receiptImagePaths,
  receiptPdfPath,
  receiptSegmentPaths,
} from '../services/receipt-image.service';
import { enqueueStorageDeletions } from './storage-deletion.repository';
import {
  reverseReceiptPostings,
  queueVacatedEventsComposite,
} from '../services/receipt-posting-reversal';
import { reconcileReceiptTotals } from '../services/receipt-parse.schema';
import {
  encodeReceiptListCursor,
  type ReceiptListCursor,
} from '../utils/receipt-list-cursor';

/**
 * ReceiptRepository - receipt plan 1 sections 5 and 6.
 *
 * Owns the receipts / receipt_line_items tables and the seven lifecycle
 * hooks other repositories call from INSIDE their existing transactions
 * (pass { transactionClient, eventQueue, firebaseUid, correlationId } when
 * constructing this repository there). Hooks publish receipt SSE events
 * through the shared event queue, so they ride the caller's post-commit
 * flush - never a mid-transaction publish.
 *
 * Detachment rule (D4): detach hooks null (schedule_id, position) only
 * where history_id IS NULL - resolved attachments are immune to schedule
 * edits, exactly like history rows themselves.
 */

export interface ReceiptRow {
  id: string;
  budget_id: string;
  schedule_id: string | null;
  position: number | null;
  history_id: string | null;
  attach_mode: string | null;
  matched_transaction_hash: string | null;
  paid_from_account_id: string | null;
  dismissed_reconciliation_hashes: string[];
  parse_status: string;
  parse_error: string | null;
  merchant_raw: string | null;
  merchant_normalized: string | null;
  store_address_raw: string | null;
  store_city: string | null;
  store_state: string | null;
  store_postal: string | null;
  store_country: string | null;
  receipt_date: Date | null;
  subtotal_amount: number | null;
  tax_amount: number | null;
  tip_amount: number | null;
  total_amount: number | null;
  currency: string;
  image_path: string | null;
  thumbnail_path: string | null;
  image_phash: string | null;
  image_sha256: string | null;
  line_item_count: number;
  parse_model: string | null;
  parse_confidence: string | number | null;
  user_corrected: boolean;
  fingerprint: string | null;
  needs_review: boolean;
  created_by_user_id: string | null;
  image_segment_count: number;
  // Migration 087 (electronic receipts): capture source + PDF parse-source flag.
  capture_method: string;
  is_pdf: boolean;
  // Plan 3 (migration 078): bulk backfill grouping + dedup pairing.
  upload_batch_id: string | null;
  duplicate_of_receipt_id: string | null;
  // Plan 5 (migration 088): the original receipt this one is a refund/credit
  // for; NULL on a normal receipt.
  adjusts_receipt_id: string | null;
  // Migration 091 (Fix C): restored/imported receipts are exempt from the
  // shared community price pool (a recovered RECORD, not an original capture).
  contribution_exempt: boolean;
  created_at: Date;
  updated_at: Date;
  version: number;
}

export interface ReceiptLineRow {
  id: string;
  receipt_id: string;
  budget_id: string;
  line_no: number;
  raw_text: string;
  name_normalized: string | null;
  brand: string | null;
  product_canonical: string | null;
  quantity: string | number | null;
  unit: string | null;
  unit_price: number | null;
  total_price: number;
  is_discount: boolean;
  category_hint: string | null;
  is_taxable: boolean | null;
  is_tax_deductible: boolean;
  taxonomy_version: number;
  created_at: Date;
}

/**
 * How long a receipt may sit in parse status 'P' before it counts as stuck.
 *
 * ONE definition, because three places time out the same fact and they must
 * not drift: the quota guard (`freeCapGuardSql`, which stops a stuck parse
 * holding a free-tier scan slot), the write-on-read reaper the receipt list
 * and batch routes call, and `runReceiptParseReaper`'s remaining callers. It
 * previously lived in `receipt-maintenance.job.ts` while both routes passed a
 * bare `10`, which is two copies of a number that has to agree.
 */
export const STUCK_PARSE_TIMEOUT_MINUTES = 10;

/** Fields accepted by create(). Server-assigned fields are excluded. */
export interface CreateReceiptData {
  schId?: string;
  pos?: number;
  histId?: string;
  mode?: ReceiptAttachMode;
  txHash?: string;
  pst?: ReceiptParseStatus;
  perr?: string;
  mer?: string;
  merN?: string;
  addr?: string;
  city?: string;
  state?: string;
  postal?: string;
  country?: string;
  dt?: Date | string;
  sub?: number;
  tax?: number;
  tip?: number;
  tot?: number;
  cur?: string;
  img?: string;
  thumb?: string;
  phash?: string;
  sha?: string;
  lineCount?: number;
  model?: string;
  conf?: number;
  corrected?: boolean;
  fp?: string;
  review?: boolean;
  /** Scanner's pgUserId; quota accounting key (plan 7.8). */
  createdBy?: string;
  /** Photos of ONE long receipt merged into a single parse (default 1). */
  segmentCount?: number;
  /** Plan 3: groups the receipts of one bulk-backfill upload. When set,
   * this row is in the excessive SSE tier - create() suppresses its
   * per-entity event (the batch coordinator emits progress instead). */
  uploadBatchId?: string;
  /** Plan 3 dedup layer 2: the suspected original this row duplicates
   * (set with pst='H' for a held near-duplicate). */
  dupeOf?: string;
  /** Migration 087: capture source (default 'camera' covers camera/library
   * scans; 'file'/'share' are electronic-receipt imports). */
  src?: 'camera' | 'library' | 'file' | 'share';
  /** Migration 087: the parse source is an original PDF document. */
  isPdf?: boolean;
  /** Migration 091 (Fix C): mark a restored/imported receipt exempt from the
   * shared community price pool. Restore/import set this true; a normal scan
   * leaves it false (the DB default). */
  exempt?: boolean;
}

/**
 * Atomic scan-quota guard for create() (plan 7.11: no overspend under
 * parallel scans; v2 pricing D1/D3: lifetime caps from the grant epoch).
 * A pending parse ('P') reserves a scan slot, success ('C') consumes it,
 * failure ('F') releases the scan but still counts as an ATTEMPT - so
 * failures never cost the visible allowance while the attempt cap bounds
 * the real AI spend, and both counts stay raceproof inside the INSERT
 * statement itself.
 */
export interface ReceiptQuotaGuard {
  /** Maximum reserved+consumed scans ('P'/'C') at/after the grant epoch. */
  scanLimit: number;
  /** Maximum parse attempts ('P'/'C'/'F') at/after the grant epoch. */
  attemptLimit: number;
  /** Grant epoch (users.free_scan_grant_at). Null counts every ledger row -
   * the conservative fallback for a missing grant. */
  grantAt: Date | null;
}

/**
 * The dual-cap guard for a parse-(re)entering TRANSITION (keep H->P, retry
 * F->P), bound to the SCANNER whose usage-ledger row the migration-077 sync
 * trigger will flip: receipts.created_by_user_id ("quota is the scanner's
 * own", 7.8), who is not always the caller on a shared budget. Routes
 * resolve the scanner from the receipt, then their tier via getQuotaContext.
 */
export interface ScannerQuotaGuard extends ReceiptQuotaGuard {
  /** Ledger owner (receipts.created_by_user_id). */
  scannerPgUserId: string;
}

/**
 * Batch retry guard set: one entry per distinct scanner among the batch's
 * failed rows. `quota: null` means that scanner has no count cap (premium);
 * rows whose scanner has NO entry are conservatively left untouched.
 */
export interface BatchScannerGuard {
  scannerPgUserId: string;
  quota: ReceiptQuotaGuard | null;
}

export class ReceiptRepository extends BaseRepository<Receipt> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  private transformToFrontend(row: ReceiptRow): Receipt {
    return receiptRowToFrontend(row);
  }

  /** Summary payload for SSE events (plan section 7.5 payload tiering). */
  private toSummary(row: ReceiptRow): ReceiptSummary {
    return receiptRowToSummary(row);
  }

  /**
   * Publish update events for receipts changed by one logical operation,
   * per the section 7.5 delivery tiers: one receipt = a single
   * receipt.updated; two or more = receipt.bulk.updated chunked at
   * MAX_RECEIPT_IDS_PER_EVENT. Queued via publishEvent, so inside a
   * transaction these flush post-commit.
   */
  private async publishReceiptUpdates(
    pgUserId: string,
    budgetId: string,
    rows: ReceiptRow[],
    options?: { includeBatchRows?: boolean },
  ): Promise<void> {
    if (!this.firebaseUid) return;
    // Excessive tier (7.5): batch-backfill rows never emit per-entity
    // events - parse completion/fail for them rides the batch coordinator's
    // throttled progress + terminal complete, not a receipt.updated. The one
    // deliberate exception is bulk-attach (Plan 3 B-3): the user explicitly
    // links a set of batch receipts, so those updates DO ride the bulk tier
    // (chunked receipt.bulk.updated) to refresh the main list live.
    if (!options?.includeBatchRows) {
      rows = rows.filter((r) => !r.upload_batch_id);
    }
    if (rows.length === 0) return;
    const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

    if (rows.length === 1) {
      await this.publishEvent(
        createReceiptEvent(
          'update',
          this.firebaseUid,
          budgetId,
          rows[0].id,
          this.toSummary(rows[0]),
          this.correlationId,
          sharedUsers,
        ),
      );
      return;
    }

    for (const event of createReceiptBulkEvents(
      this.firebaseUid,
      budgetId,
      rows.map((r) => this.toSummary(r)),
      this.correlationId,
      sharedUsers,
    )) {
      await this.publishEvent(event);
    }
  }

  /**
   * The free tier's dual lifetime caps as ONE SQL condition (v2 pricing
   * D1/D3): scans = ledger rows in ('P','C'), attempts = ('P','C','F'), both
   * at/after the grant epoch, each `COUNT(*) < limit`. Embedded in the
   * mutating statement itself so enforcement is atomic with the state change
   * it gates. Used by the upload INSERT and by EVERY parse-(re)entering
   * transition (keep H->P, retry F->P): the migration-077 sync trigger flips
   * those ledger rows to 'P', so an unguarded transition would consume
   * allowance past the caps (a held stockpile or failed retries would become
   * a free bypass of the lifetime grant).
   *
   * **A parse stuck in 'P' past the timeout does not consume a SCAN slot.**
   * This is what replaced the `receipt-parse-reaper` cron. "Stuck" is a pure
   * function of two columns the ledger already carries, so nothing needs to
   * run on a timer to know it: polling every 5 minutes to write a status the
   * reader can derive is work for no information. The write-on-read reaper at
   * the receipt list and batch routes still corrects the stored status for
   * anyone actually looking; this predicate makes the *quota* correct for
   * everyone else, including a user who uploads without ever opening the list
   * (the one path the write-on-read reaper never covered).
   *
   * Two details this depends on, both verified against migration 077 rather
   * than assumed:
   *
   * 1. **`updated_at`, never `created_at`.** The record trigger copies the
   *    RECEIPT's `created_at` into the ledger and the sync trigger never
   *    touches it, so a retried receipt keeps a timestamp from days ago. Aging
   *    on `created_at` would treat every retry of an old receipt as instantly
   *    stale and hand out free scans. `updated_at` is set to `now()` on insert
   *    and on every status change, so for a 'P' row it means "when this parse
   *    attempt started", which is the thing being timed out.
   * 2. **The ATTEMPT cap deliberately does not get this exemption.** 'P' stays
   *    counted there whatever its age, so a user cannot mine free scans by
   *    letting parses hang: each one still burns an attempt. The only slack is
   *    a genuinely slow parse that lands after the timeout and becomes 'C',
   *    briefly counting again, and the attempt cap bounds that too.
   */
  private freeCapGuardSql(scannerPgUserId: string, quota: ReceiptQuotaGuard) {
    return this.sqlClient`(
        SELECT COUNT(*) FROM receipt_scan_usage q
        WHERE q.user_id = ${scannerPgUserId}::uuid
          AND q.status IN ('P', 'C')
          AND NOT (
            q.status = 'P'
            AND q.updated_at < now() - make_interval(mins => ${STUCK_PARSE_TIMEOUT_MINUTES})
          )
          ${quota.grantAt ? this.sqlClient`AND q.created_at >= ${quota.grantAt}` : this.sqlClient``}
      ) < ${quota.scanLimit} AND (
        SELECT COUNT(*) FROM receipt_scan_usage q
        WHERE q.user_id = ${scannerPgUserId}::uuid
          AND q.status IN ('P', 'C', 'F')
          ${quota.grantAt ? this.sqlClient`AND q.created_at >= ${quota.grantAt}` : this.sqlClient``}
      ) < ${quota.attemptLimit}`;
  }

  /**
   * Serialize the scanner's quota writers. The usage ledger is written by
   * AFTER triggers, so under READ COMMITTED a concurrent guarded statement
   * cannot see an uncommitted reservation - two writes at the cap boundary
   * could both pass `COUNT(*) < limit`. Every guarded statement (upload
   * INSERT, keep, retry) takes this transaction-scoped per-scanner advisory
   * lock first, so the second writer blocks until the first commits and then
   * counts its ledger row.
   */
  private async lockScannerQuota(scannerPgUserId: string): Promise<void> {
    await this.sqlClient`
      SELECT pg_advisory_xact_lock(hashtextextended(${scannerPgUserId}::text, 0))
    `;
  }

  /**
   * Create a receipt row. Phase 1 surface for tests and backup restore;
   * the Phase 2 upload route persists through this too (D8: the row exists
   * with pst='P' before any parse).
   */
  async create(
    pgUserId: string,
    budgetId: string,
    data: CreateReceiptData,
    quota?: ReceiptQuotaGuard,
  ): Promise<Receipt | null> {
    const receiptDate = data.dt
      ? (this.normalizeDateToNoonUTC(data.dt) as Date)
      : null;
    // The INSERT carries the atomic RLS check (caller has edit access) and,
    // when a quota is enforced, the embedded `COUNT(*) < limit` guard against
    // the scan-usage ledger. Defined once here; executed directly, or inside a
    // transaction under a per-user advisory lock when a quota applies (below).
    const insertReceipt = () =>
      this.sqlClient<ReceiptRow[]>`
      INSERT INTO receipts (
        budget_id, schedule_id, "position", history_id, attach_mode,
        matched_transaction_hash,
        parse_status, parse_error,
        merchant_raw, merchant_normalized, store_address_raw, store_city,
        store_state, store_postal, store_country, receipt_date,
        subtotal_amount, tax_amount, tip_amount, total_amount, currency,
        image_path, thumbnail_path, image_phash, image_sha256,
        line_item_count, parse_model, parse_confidence, user_corrected,
        fingerprint, needs_review, created_by_user_id, image_segment_count,
        upload_batch_id, duplicate_of_receipt_id,
        capture_method, is_pdf, contribution_exempt
      )
      SELECT
        ${budgetId}::uuid, ${data.schId ?? null}, ${data.pos ?? null},
        ${data.histId ?? null},
        ${data.mode ?? null}, ${data.txHash ?? null},
        ${data.pst ?? 'P'}, ${data.perr ?? null},
        ${data.mer ?? null}, ${data.merN ?? null}, ${data.addr ?? null},
        ${data.city ?? null}, ${data.state ?? null}, ${data.postal ?? null},
        ${data.country ?? null}, ${receiptDate},
        ${data.sub ?? null}, ${data.tax ?? null}, ${data.tip ?? null},
        ${data.tot ?? null}, ${data.cur ?? 'USD'},
        ${data.img ?? null}, ${data.thumb ?? null}, ${data.phash ?? null},
        ${data.sha ?? null}, ${data.lineCount ?? 0}, ${data.model ?? null},
        ${data.conf ?? null}, ${data.corrected ?? false}, ${data.fp ?? null},
        ${data.review ?? false}, ${data.createdBy ?? null},
        ${data.segmentCount ?? 1},
        ${data.uploadBatchId ?? null}, ${data.dupeOf ?? null},
        ${data.src ?? 'camera'}, ${data.isPdf ?? false},
        ${data.exempt ?? false}
      WHERE EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
      ${
        quota
          ? this
              .sqlClient`AND ${this.freeCapGuardSql(data.createdBy ?? pgUserId, quota)}`
          : this.sqlClient``
      }
      RETURNING *
    `;

    // Quota enforcement must be ATOMIC: the embedded guard plus the
    // per-scanner advisory lock (see lockScannerQuota for the trigger
    // visibility race it closes). Non-quota callers (e.g. backup restore)
    // skip the lock entirely.
    const [row] = quota
      ? await this.executeInTransaction(async () => {
          await this.lockScannerQuota(data.createdBy ?? pgUserId);
          return insertReceipt();
        })
      : await insertReceipt();
    if (!row) return null;

    // Excessive tier (7.5): batch-backfill rows emit NO per-entity events.
    // The batch coordinator publishes throttled progress instead, so a
    // 156-receipt backfill never fans out 156 created events per member.
    if (this.firebaseUid && !row.upload_batch_id) {
      const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);
      await this.publishEvent(
        createReceiptEvent(
          'create',
          this.firebaseUid,
          budgetId,
          row.id,
          this.toSummary(row),
          this.correlationId,
          sharedUsers,
        ),
      );
    }
    return this.transformToFrontend(row);
  }

  /**
   * Insert line items for a receipt and refresh the denormalized
   * line_item_count. No SSE publish here: the caller's receipt-level
   * update (parse completion, restore) carries the new count.
   */
  async insertLineItems(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    lines: Array<{
      line: number;
      raw: string;
      nm?: string;
      brand?: string;
      prod?: string;
      qty?: number;
      unit?: string;
      unitPrice?: number;
      tot: number;
      disc?: boolean;
      catHint?: string;
      taxable?: boolean | null;
      ded?: boolean;
      taxonomyVer?: number;
    }>,
  ): Promise<number> {
    if (lines.length === 0) return 0;

    // Per-line inserts: receipts carry tens of lines at most, and the
    // postgres.js driver cannot type-cast boolean/smallint array params
    // for a multi-row unnest. Callers run this inside a transaction.
    let insertedCount = 0;
    for (const line of lines) {
      // toctou-ignore: INSERT...SELECT with atomic EXISTS checks embedded
      const [inserted] = await this.sqlClient<Array<{ id: string }>>`
        INSERT INTO receipt_line_items (
          receipt_id, budget_id, line_no, raw_text, name_normalized, brand,
          product_canonical, quantity, unit, unit_price, total_price,
          is_discount, category_hint, is_taxable, is_tax_deductible,
          taxonomy_version
        )
        SELECT
          ${receiptId}::uuid, ${budgetId}::uuid, ${line.line}, ${line.raw},
          ${line.nm ?? null}, ${line.brand ?? null}, ${line.prod ?? null},
          ${line.qty ?? null}, ${line.unit ?? null},
          ${line.unitPrice ?? null}, ${line.tot}, ${line.disc ?? false},
          ${line.catHint ?? null}, ${line.taxable ?? null},
          ${line.ded ?? false}, ${line.taxonomyVer ?? 1}
        WHERE EXISTS (
          SELECT 1 FROM receipts r
          WHERE r.id = ${receiptId}::uuid AND r.budget_id = ${budgetId}::uuid
        )
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        RETURNING id
      `;
      if (inserted) insertedCount++;
    }

    if (insertedCount > 0) {
      // row-security-ignore: receipt + caller verified by the insert above
      await this.sqlClient`
        UPDATE receipts r
        SET line_item_count = (
          SELECT COUNT(*) FROM receipt_line_items rli
          WHERE rli.receipt_id = r.id
        )
        WHERE r.id = ${receiptId}::uuid AND r.budget_id = ${budgetId}::uuid
      `;
    }
    return insertedCount;
  }

  /**
   * Bulk upsert learned merchant aliases (7.7). On conflict the confirmed
   * count accumulates. Used by backup restore now and by settlement
   * reconciliation confirmation in Phase 3.
   */
  async insertMerchantAliases(
    pgUserId: string,
    budgetId: string,
    aliases: Array<{ mer: string; bank: string; cnt?: number }>,
  ): Promise<number> {
    if (aliases.length === 0) return 0;
    // toctou-ignore: INSERT...SELECT with atomic EXISTS check embedded
    const rows = await this.sqlClient<Array<{ id: string }>>`
      INSERT INTO merchant_aliases (
        budget_id, receipt_merchant, bank_descriptor, confirmed_count
      )
      SELECT
        ${budgetId}::uuid,
        unnest(${aliases.map((a) => a.mer)}::text[]),
        unnest(${aliases.map((a) => a.bank)}::text[]),
        unnest(${aliases.map((a) => a.cnt ?? 1)}::int[])
      WHERE EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
      ON CONFLICT (budget_id, receipt_merchant, bank_descriptor)
      DO UPDATE SET confirmed_count = merchant_aliases.confirmed_count + EXCLUDED.confirmed_count
      RETURNING id
    `;
    return rows.length;
  }

  async findById(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
  ): Promise<Receipt | null> {
    // Defense-in-depth: RLS via INNER JOIN budget_access (read: any member)
    const [row] = await this.sqlClient<ReceiptRow[]>`
      SELECT r.* FROM receipts r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.id = ${receiptId}::uuid
        AND r.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    return row ? this.transformToFrontend(row) : null;
  }

  /**
   * Chronological list for the Receipts tab: receipt date desc, falling
   * back to capture time for still-parsing rows (plan 7.4). Zero joins;
   * line_item_count is denormalized for exactly this query.
   *
   * Paging is keyset-based (`cursor`, receipt plan scale work): the returned
   * `next` token resumes strictly after the page's last row, so it is O(page)
   * at any depth and stable under concurrent inserts/deletes. `offset` remains
   * only for deployed pre-cursor bundles and is ignored when a cursor is
   * given. Tiebreakers (created_at, id) follow the sort direction so one
   * row-value comparison expresses "strictly after the cursor row".
   */
  async listByBudget(
    pgUserId: string,
    budgetId: string,
    opts?: {
      limit?: number;
      offset?: number;
      cursor?: ReceiptListCursor;
      review?: boolean;
      notItemized?: boolean;
      merchant?: string;
      attachment?: 'attached' | 'resolved' | 'unattached';
      sort?: 'date' | 'amount' | 'merchant';
      dir?: 'asc' | 'desc';
    },
  ): Promise<{ receipts: Receipt[]; next: string | null }> {
    // Clamp to non-negative before the values reach SQL: a crafted ?limit=-5
    // or ?offset=-1 (both finite, so the route forwards them) would otherwise
    // become LIMIT/OFFSET -n, which Postgres rejects. limit is also capped.
    const limit = Math.min(Math.max(opts?.limit ?? 100, 0), 500);
    const offset = Math.max(opts?.offset ?? 0, 0);
    const sql = this.sqlClient;

    // Sort field ALLOWLIST (plan 7.4): map to a fixed column expression, never
    // the raw query string, so ORDER BY can never carry injected SQL. Direction
    // is likewise an allowlisted fragment. Default: receipt date, newest first.
    //
    // The date key pins created_at::date to UTC to match
    // idx_receipts_budget_sort_date exactly (the bare cast is
    // session-timezone-dependent and unindexable); COALESCE makes it non-null,
    // so it takes no NULLS qualifier and the one index serves both directions
    // by backward scan. amount/merchant are null until parse completes, so
    // NULLS LAST keeps unparsed rows at the tail (top-N sort, budget-bounded).
    const sort = opts?.sort ?? 'date';
    const desc = opts?.dir !== 'asc';
    const sortColumn =
      sort === 'amount'
        ? sql`r.total_amount`
        : sort === 'merchant'
          ? sql`r.merchant_normalized`
          : sql`COALESCE(r.receipt_date, (r.created_at AT TIME ZONE 'UTC')::date)`;
    const nullableKey = sort !== 'date';
    const dir = desc ? sql`DESC` : sql`ASC`;
    const nulls = nullableKey ? sql`NULLS LAST` : sql``;

    // Keyset boundary: rows strictly after the cursor row in ORDER BY order.
    // With a non-null boundary value, the row-value comparison covers the
    // non-null keys (a NULL key makes the comparison NULL, filtering the row)
    // and the `OR key IS NULL` disjunct re-admits the NULLS LAST tail, which
    // always follows every non-null value. A null boundary means paging is
    // already inside that tail. The date sort is never null, so it uses the
    // bare row-value form, which the planner walks directly on the index.
    // The created_at boundary is bound ::text::timestamptz, NOT ::timestamptz:
    // under prepare:true the server describes a bare $n::timestamptz parameter
    // as oid 1184, and postgres.js then serializes the value through new
    // Date().toISOString(), truncating Postgres's microseconds to JS
    // milliseconds. The truncated boundary sorts before the real row, which
    // re-admits the boundary row on ascending pages (duplicates). Describing
    // the parameter as text makes the driver pass the string through verbatim;
    // the server folds the text -> timestamptz cast at full precision.
    const cursor = opts?.cursor;
    let cursorClause = sql``;
    if (cursor) {
      const bound = sql`(${cursor.c}::text::timestamptz, ${cursor.i}::uuid)`;
      if (cursor.v === null) {
        cursorClause = desc
          ? sql`AND ${sortColumn} IS NULL AND (r.created_at, r.id) < ${bound}`
          : sql`AND ${sortColumn} IS NULL AND (r.created_at, r.id) > ${bound}`;
      } else {
        const v =
          cursor.s === 'amount'
            ? sql`${cursor.v}::integer`
            : cursor.s === 'date'
              ? sql`${cursor.v}::text::date`
              : sql`${cursor.v}::text`;
        const rowCmp = desc
          ? sql`(${sortColumn}, r.created_at, r.id) < (${v}, ${cursor.c}::text::timestamptz, ${cursor.i}::uuid)`
          : sql`(${sortColumn}, r.created_at, r.id) > (${v}, ${cursor.c}::text::timestamptz, ${cursor.i}::uuid)`;
        cursorClause = nullableKey
          ? sql`AND (${rowCmp} OR ${sortColumn} IS NULL)`
          : sql`AND ${rowCmp}`;
      }
    }

    // Attachment state: resolved = filed to History; attached = linked to an
    // open event; unattached = neither.
    const attachmentClause =
      opts?.attachment === 'resolved'
        ? sql`AND r.history_id IS NOT NULL`
        : opts?.attachment === 'attached'
          ? sql`AND r.schedule_id IS NOT NULL AND r.history_id IS NULL`
          : opts?.attachment === 'unattached'
            ? sql`AND r.schedule_id IS NULL AND r.history_id IS NULL`
            : sql``;

    // Defense-in-depth: RLS via INNER JOIN budget_access. All filter values are
    // parameterized; only the allowlisted sort/dir/attachment/cursor fragments
    // above are composed as SQL.
    //
    // cursor_ts/cursor_date carry the last row's boundary values back out in a
    // lossless text form: created_at keeps its microseconds (a JS Date would
    // truncate to ms and the next page would skip rows tying within the lost
    // precision), and the date key is the exact COALESCE the ORDER BY used.
    const rows = await sql<
      Array<ReceiptRow & { cursor_ts: string; cursor_date: string }>
    >`
      SELECT r.*,
        to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts,
        to_char(COALESCE(r.receipt_date, (r.created_at AT TIME ZONE 'UTC')::date), 'YYYY-MM-DD') AS cursor_date
      FROM receipts r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        -- Held near-duplicates (Plan 3) are triage-only until kept/discarded:
        -- never parsed, so they would render as blank rows in the main list.
        AND r.parse_status <> 'H'
        ${opts?.review !== undefined ? sql`AND r.needs_review = ${opts.review}` : sql``}
        ${opts?.notItemized === true ? sql`AND r.line_item_count = 0` : sql``}
        ${opts?.merchant ? sql`AND r.merchant_raw ILIKE ${'%' + opts.merchant + '%'}` : sql``}
        ${attachmentClause}
        ${cursorClause}
      ORDER BY ${sortColumn} ${dir} ${nulls}, r.created_at ${dir}, r.id ${dir}
      LIMIT ${limit} ${cursor ? sql`` : sql`OFFSET ${offset}`}
    `;

    const last = rows[rows.length - 1];
    const tail = last
      ? ({ d: desc ? 'desc' : 'asc', c: last.cursor_ts, i: last.id } as const)
      : null;
    const next =
      last && tail
        ? encodeReceiptListCursor(
            sort === 'amount'
              ? { s: 'amount', v: last.total_amount, ...tail }
              : sort === 'merchant'
                ? { s: 'merchant', v: last.merchant_normalized, ...tail }
                : { s: 'date', v: last.cursor_date, ...tail },
          )
        : null;

    return { receipts: rows.map((r) => this.transformToFrontend(r)), next };
  }

  /**
   * Most-recently-updated receipts across every budget the user can access, for
   * the home "Recent Receipts" card. Cross-budget RLS via budget_access scoped
   * to this user (accepted, unexpired), NO single budget_id filter. Held
   * near-duplicates (parse_status 'H') are excluded, matching listByBudget. Lean
   * projection (id, budgetId, label) where label is the merchant.
   */
  async listRecentAcrossBudgets(
    pgUserId: string,
    limit = 10,
  ): Promise<
    Array<{ id: string; budgetId: string; budgetName: string; label: string }>
  > {
    const clamped = Math.min(Math.max(Math.floor(limit), 1), 50);
    const rows = await this.sqlClient<
      Array<{
        id: string;
        budget_id: string;
        budget_name: string;
        label: string;
      }>
    >`
      SELECT r.id, r.budget_id, b.name AS budget_name,
             COALESCE(r.merchant_raw, r.merchant_normalized, 'Receipt') AS label
      FROM receipts r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      INNER JOIN budgets b ON b.id = r.budget_id
      WHERE ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
        AND r.parse_status <> 'H'
      ORDER BY r.updated_at DESC
      LIMIT ${clamped}
    `;
    return rows.map((r) => ({
      id: r.id,
      budgetId: r.budget_id,
      budgetName: r.budget_name,
      label: r.label,
    }));
  }

  /** Count of receipts awaiting review (pinned chip, plan 7.4). */
  async countNeedsReview(pgUserId: string, budgetId: string): Promise<number> {
    const [row] = await this.sqlClient<Array<{ count: string }>>`
      SELECT COUNT(*) as count FROM receipts r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.budget_id = ${budgetId}::uuid
        AND r.needs_review = true
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    return Number(row?.count ?? 0);
  }

  // ==========================================================================
  // Parse pipeline (plan section 7.1, D8 state machine)
  // ==========================================================================

  /**
   * Reserved + consumed scans for a user ('P' reserves, 'C' consumes),
   * at/after `since` (the lifetime grant epoch; null counts everything).
   * Reads the durable receipt_scan_usage ledger (migration 077,
   * trigger-maintained) so deleting a receipt does NOT refund the
   * allowance - the AI spend already happened, like ai_usage.
   */
  async countQuotaUsage(
    scannerPgUserId: string,
    since: Date | null,
  ): Promise<number> {
    // row-security-ignore: counts only the caller's own ledger rows
    const [row] = await this.sqlClient<Array<{ count: string }>>`
      SELECT COUNT(*) as count FROM receipt_scan_usage q
      WHERE q.user_id = ${scannerPgUserId}::uuid
        AND q.status IN ('P', 'C')
        ${since ? this.sqlClient`AND q.created_at >= ${since}` : this.sqlClient``}
    `;
    return Number(row?.count ?? 0);
  }

  /**
   * Parse ATTEMPTS for a user at/after `since` (v2 pricing D3): every ledger
   * row that reached a parse - pending ('P'), consumed ('C'), or failed
   * ('F'). A failed parse releases its scan slot but keeps costing an
   * attempt, so unreadable-photo loops are bounded. Held rows ('H') never
   * parsed and count as neither.
   */
  async countAttemptUsage(
    scannerPgUserId: string,
    since: Date | null,
  ): Promise<number> {
    // row-security-ignore: counts only the caller's own ledger rows
    const [row] = await this.sqlClient<Array<{ count: string }>>`
      SELECT COUNT(*) as count FROM receipt_scan_usage q
      WHERE q.user_id = ${scannerPgUserId}::uuid
        AND q.status IN ('P', 'C', 'F')
        ${since ? this.sqlClient`AND q.created_at >= ${since}` : this.sqlClient``}
    `;
    return Number(row?.count ?? 0);
  }

  /**
   * Pre-parse duplicate candidates (D8: caught before any AI spend):
   * exact file hash matches plus all phashes in the budget for a hamming
   * comparison in the service layer. Bounded payload: ids + hashes only.
   */
  async findDedupCandidates(
    pgUserId: string,
    budgetId: string,
    sha256: string,
  ): Promise<{
    exactMatchIds: string[];
    phashes: Array<{ id: string; phash: string }>;
  }> {
    const exact = await this.sqlClient<Array<{ id: string }>>`
      SELECT r.id FROM receipts r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.budget_id = ${budgetId}::uuid
        AND r.image_sha256 = ${sha256}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    const phashes = await this.sqlClient<Array<{ id: string; phash: string }>>`
      SELECT r.id, r.image_phash as phash FROM receipts r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.budget_id = ${budgetId}::uuid
        AND r.image_phash IS NOT NULL
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    return {
      exactMatchIds: exact.map((r) => r.id),
      phashes,
    };
  }

  /** Post-parse duplicate warning: another receipt with this fingerprint. */
  async findFingerprintDuplicate(
    pgUserId: string,
    budgetId: string,
    fingerprint: string,
    excludeReceiptId: string,
  ): Promise<string | null> {
    const [row] = await this.sqlClient<Array<{ id: string }>>`
      SELECT r.id FROM receipts r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.budget_id = ${budgetId}::uuid
        AND r.fingerprint = ${fingerprint}
        AND r.id <> ${excludeReceiptId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      LIMIT 1
    `;
    return row?.id ?? null;
  }

  /**
   * Layer-1 dedup precheck (Plan 3 section 4 step 2): given the sha256s of
   * files the client is about to upload, return the subset already present
   * in this budget so the client skips them (no bandwidth, no storage, no
   * parse cost). RLS-scoped; an empty input returns []. Exact-file only -
   * near-duplicates are caught server-side at upload (layer 2).
   */
  async findKnownSha256s(
    pgUserId: string,
    budgetId: string,
    shas: string[],
  ): Promise<string[]> {
    if (shas.length === 0) return [];
    const rows = await this.sqlClient<Array<{ image_sha256: string }>>`
      SELECT DISTINCT r.image_sha256 FROM receipts r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.budget_id = ${budgetId}::uuid
        AND r.image_sha256 = ANY(${shas}::text[])
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    return rows.map((r) => r.image_sha256);
  }

  /**
   * Batch status counts (Plan 3): the excessive-tier progress payload and
   * the triage screen's authoritative source. One grouped query, RLS-scoped.
   * `pending` (pst 'P') reaching 0 means the batch has finished parsing.
   */
  async countBatchStatuses(
    pgUserId: string,
    budgetId: string,
    batchId: string,
  ): Promise<ReceiptBatchCounts> {
    const [row] = await this.sqlClient<
      Array<{
        total: string;
        parsed: string;
        failed: string;
        held: string;
        duplicates: string;
        pending: string;
      }>
    >`
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE r.parse_status = 'C') AS parsed,
        COUNT(*) FILTER (WHERE r.parse_status = 'F') AS failed,
        COUNT(*) FILTER (WHERE r.parse_status = 'H') AS held,
        COUNT(*) FILTER (WHERE r.duplicate_of_receipt_id IS NOT NULL) AS duplicates,
        COUNT(*) FILTER (WHERE r.parse_status = 'P') AS pending
      FROM receipts r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.budget_id = ${budgetId}::uuid
        AND r.upload_batch_id = ${batchId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    return {
      total: Number(row?.total ?? 0),
      parsed: Number(row?.parsed ?? 0),
      failed: Number(row?.failed ?? 0),
      held: Number(row?.held ?? 0),
      duplicates: Number(row?.duplicates ?? 0),
      pending: Number(row?.pending ?? 0),
    };
  }

  /**
   * All receipts in one upload batch (Plan 3 triage screen), newest first.
   * RLS-scoped. Line items are not included - triage groups on summary
   * fields and the review modal fetches detail per receipt as today.
   */
  async listBatchReceipts(
    pgUserId: string,
    budgetId: string,
    batchId: string,
  ): Promise<Receipt[]> {
    const rows = await this.sqlClient<ReceiptRow[]>`
      SELECT r.* FROM receipts r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.budget_id = ${budgetId}::uuid
        AND r.upload_batch_id = ${batchId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY r.created_at DESC, r.id DESC
    `;
    return rows.map((r) => this.transformToFrontend(r));
  }

  /**
   * Publish a batch event (excessive tier, 7.5). Called by the batch
   * coordinator OUTSIDE any transaction, so publishEvent goes straight to
   * Redis and fans out to every instance's connected clients. Routed to
   * all budget members. No-op without a firebaseUid (system/test contexts).
   */
  async publishBatchEvent(
    operation: 'progress' | 'complete',
    pgUserId: string,
    budgetId: string,
    batchId: string,
    counts: ReceiptBatchCounts,
  ): Promise<void> {
    if (!this.firebaseUid) return;
    const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);
    await this.publishEvent(
      createReceiptBatchEvent(
        operation,
        this.firebaseUid,
        budgetId,
        { batchId, counts },
        this.correlationId,
        sharedUsers,
      ),
    );
  }

  /**
   * Publish a sync job event (slice S4). Called by the sync job OUTSIDE any
   * transaction, so publishEvent goes straight to Redis and fans out to
   * every instance's connected clients. Routed to all budget members.
   * No-op without a firebaseUid (system/test contexts).
   */
  async publishSyncEvent(
    operation: 'progress' | 'complete',
    pgUserId: string,
    budgetId: string,
    data: ReceiptSyncEventData,
  ): Promise<void> {
    if (!this.firebaseUid) return;
    const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);
    await this.publishEvent(
      createReceiptSyncEvent(
        operation,
        this.firebaseUid,
        budgetId,
        data,
        this.correlationId,
        sharedUsers,
      ),
    );
  }

  /**
   * Parse completion: ONE transaction transitions the row to 'C', writes
   * parsed fields, replaces line items, and refreshes the denormalized
   * count (7.11: line items write only with a 'C' transition, never
   * partially). Publishes the receipt.updated SSE post-commit.
   */
  async completeParse(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    parsed: {
      mer?: string;
      merN?: string;
      addr?: string;
      city?: string;
      state?: string;
      postal?: string;
      country?: string;
      dt?: string; // YYYY-MM-DD
      sub?: number;
      tax?: number;
      tip?: number;
      tot?: number;
      cur?: string;
      model: string;
      conf: number;
      fp: string;
      review: boolean;
      /** Plan 3 layer 3: suspected original when the post-parse fingerprint
       * matches an existing receipt (null clears any prior flag, e.g. after
       * a held row is kept and re-parsed). */
      dupeOf?: string;
    },
    lines: Array<{
      line: number;
      raw: string;
      nm?: string;
      brand?: string;
      prod?: string;
      qty?: number;
      unit?: string;
      unitPrice?: number;
      tot: number;
      disc?: boolean;
      catHint?: string;
      taxable?: boolean | null;
      taxonomyVer?: number;
    }>,
  ): Promise<Receipt | null> {
    return this.executeInTransaction(async () => {
      const receiptDate = parsed.dt
        ? (this.normalizeDateToNoonUTC(parsed.dt) as Date)
        : null;
      // toctou-ignore: UPDATE with atomic EXISTS + state-machine guard embedded
      const [row] = await this.sqlClient<ReceiptRow[]>`
        UPDATE receipts r
        SET parse_status = 'C',
            parse_error = NULL,
            merchant_raw = ${parsed.mer ?? null},
            merchant_normalized = ${parsed.merN ?? null},
            store_address_raw = ${parsed.addr ?? null},
            store_city = ${parsed.city ?? null},
            store_state = ${parsed.state ?? null},
            store_postal = ${parsed.postal ?? null},
            store_country = ${parsed.country ?? null},
            receipt_date = ${receiptDate},
            subtotal_amount = ${parsed.sub ?? null},
            tax_amount = ${parsed.tax ?? null},
            tip_amount = ${parsed.tip ?? null},
            total_amount = ${parsed.tot ?? null},
            currency = ${parsed.cur ?? 'USD'},
            parse_model = ${parsed.model},
            parse_confidence = ${parsed.conf},
            fingerprint = ${parsed.fp},
            needs_review = ${parsed.review},
            duplicate_of_receipt_id = ${parsed.dupeOf ?? null},
            version = r.version + 1
        WHERE r.id = ${receiptId}::uuid
          AND r.budget_id = ${budgetId}::uuid
          AND r.parse_status IN ('P', 'F')
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = r.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
        RETURNING r.*
      `;
      if (!row) return null;

      // Replace lines (retry path may have stale rows from a prior attempt)
      // row-security-ignore: receipt verified by the guarded UPDATE above
      await this.sqlClient`
        DELETE FROM receipt_line_items WHERE receipt_id = ${receiptId}::uuid
      `;
      await this.insertLineItems(pgUserId, budgetId, receiptId, lines);
      // row-security-ignore: receipt verified by the guarded UPDATE above
      const [counted] = await this.sqlClient<ReceiptRow[]>`
        SELECT * FROM receipts WHERE id = ${receiptId}::uuid
      `;

      await this.publishReceiptUpdates(pgUserId, budgetId, [counted]);
      return this.transformToFrontend(counted);
    });
  }

  /** Parse failure: P -> F. Failures release the quota reservation and
   * keep the image for a no-reupload retry (D8). */
  async failParse(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    error: string,
  ): Promise<void> {
    // toctou-ignore: UPDATE with atomic EXISTS + state-machine guard embedded
    const rows = await this.sqlClient<ReceiptRow[]>`
      UPDATE receipts r
      SET parse_status = 'F',
          parse_error = ${error.slice(0, 500)},
          version = r.version + 1
      WHERE r.id = ${receiptId}::uuid
        AND r.budget_id = ${budgetId}::uuid
        AND r.parse_status = 'P'
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = r.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING r.*
    `;
    await this.publishReceiptUpdates(pgUserId, budgetId, rows);
  }

  /**
   * Discard a failed scan: a scan the user cannot use should never be saved.
   * Transitions P -> F first so the durable scan-usage ledger releases the quota
   * slot (trg_receipt_scan_usage_sync fires on the status change; a failed scan
   * must not count against the allowance), then removes the receipt row in the
   * SAME transaction. The ledger row survives because receipt_scan_usage.receipt_id
   * is ON DELETE SET NULL, so it stays at 'F' (released). Publishes ONE receipt
   * 'delete' event (no intermediate 'F' flash) and enqueues the image for Storage
   * cleanup. Returns the image paths, or null if the row already settled / vanished
   * (the stuck-parse reaper raced us).
   */
  async discardFailedScan(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    error: string,
  ): Promise<{ imagePaths: string[] } | null> {
    return this.executeInTransaction(async () => {
      // toctou-ignore: UPDATE with atomic EXISTS + 'P' state-machine guard.
      const [receipt] = await this.sqlClient<ReceiptRow[]>`
        UPDATE receipts r
        SET parse_status = 'F',
            parse_error = ${error.slice(0, 500)},
            version = r.version + 1
        WHERE r.id = ${receiptId}::uuid
          AND r.budget_id = ${budgetId}::uuid
          AND r.parse_status = 'P'
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = r.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
        RETURNING r.*
      `;
      if (!receipt) return null;

      // Remove the row; the ledger row stays at 'F' via ON DELETE SET NULL.
      // toctou-ignore: DELETE scoped by id + budget; state fixed by the UPDATE above.
      await this.sqlClient`
        DELETE FROM receipts r
        WHERE r.id = ${receiptId}::uuid
          AND r.budget_id = ${budgetId}::uuid
      `;

      // One removal event, so the list drops the "Reading receipt…" card cleanly.
      // Batch-backfill rows stay silent (the batch coordinator owns their progress).
      if (this.firebaseUid && !receipt.upload_batch_id) {
        const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);
        await this.publishEvent(
          createReceiptEvent(
            'delete',
            this.firebaseUid,
            budgetId,
            receiptId,
            this.toSummary(receipt),
            this.correlationId,
            sharedUsers,
          ),
        );
      }

      // Derive from the receipt's own (budget_id, receipt_id), never a stored path.
      const imagePaths =
        receipt.image_path || receipt.thumbnail_path
          ? this.deriveReceiptObjectPaths([
              {
                id: receiptId,
                budget_id: budgetId,
                image_segment_count: receipt.image_segment_count,
                is_pdf: receipt.is_pdf,
              },
            ])
          : [];
      await enqueueStorageDeletions(this.sqlClient, imagePaths);
      return { imagePaths };
    });
  }

  /**
   * Retry affordance: F -> P (image already in Storage; no re-upload).
   *
   * A failed row RELEASED its scan slot ('F'), so flipping it back to 'P'
   * re-reserves one on the scanner's ledger (migration-077 sync trigger).
   * For a free scanner the caller MUST pass `quota` so both lifetime caps
   * (D1/D3) gate the flip atomically - unguarded, failed attempts could be
   * converted into successful scans past the caps. Null result = the row is
   * not 'F' anymore OR the guard refused (the route disambiguates by
   * re-counting).
   */
  async resetForRetry(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    quota?: ScannerQuotaGuard,
  ): Promise<Receipt | null> {
    // toctou-ignore: UPDATE with atomic EXISTS + state-machine + cap guards embedded
    const flip = () => this.sqlClient<ReceiptRow[]>`
      UPDATE receipts r
      SET parse_status = 'P', parse_error = NULL, version = r.version + 1
      WHERE r.id = ${receiptId}::uuid
        AND r.budget_id = ${budgetId}::uuid
        AND r.parse_status = 'F'
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = r.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        ${
          quota
            ? this
                .sqlClient`AND r.created_by_user_id = ${quota.scannerPgUserId}::uuid
        AND ${this.freeCapGuardSql(quota.scannerPgUserId, quota)}`
            : this.sqlClient``
        }
      RETURNING r.*
    `;
    const [row] = quota
      ? await this.executeInTransaction(async () => {
          await this.lockScannerQuota(quota.scannerPgUserId);
          return flip();
        })
      : await flip();
    if (!row) return null;
    await this.publishReceiptUpdates(pgUserId, budgetId, [row]);
    return this.transformToFrontend(row);
  }

  /**
   * Triage "Keep" for a held near-duplicate (Plan 3 B-2): H -> P and clear
   * the duplicate flag, so the row enters parsing as a real scan (the
   * ledger sync trigger reserves quota only now). Because that flip is the
   * moment a held row FIRST consumes allowance (a fresh scan AND attempt),
   * the caller MUST pass `quota` for a free scanner so both lifetime caps
   * (D1/D3) gate it atomically - unguarded, batch-held duplicates would be a
   * cap-free stockpile convertible into unlimited parses. Null result = not
   * held anymore OR the guard refused (the route disambiguates by
   * re-counting). The post-parse fingerprint check re-evaluates duplicate_of
   * from scratch. Per-entity SSE stays suppressed (batch row); the route
   * emits batch progress.
   */
  async keepHeldReceipt(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    quota?: ScannerQuotaGuard,
  ): Promise<Receipt | null> {
    // toctou-ignore: UPDATE with atomic EXISTS + state-machine + cap guards embedded
    const flip = () => this.sqlClient<ReceiptRow[]>`
      UPDATE receipts r
      SET parse_status = 'P',
          parse_error = NULL,
          duplicate_of_receipt_id = NULL,
          version = r.version + 1
      WHERE r.id = ${receiptId}::uuid
        AND r.budget_id = ${budgetId}::uuid
        AND r.parse_status = 'H'
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = r.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        ${
          quota
            ? this
                .sqlClient`AND r.created_by_user_id = ${quota.scannerPgUserId}::uuid
        AND ${this.freeCapGuardSql(quota.scannerPgUserId, quota)}`
            : this.sqlClient``
        }
      RETURNING r.*
    `;
    const [row] = quota
      ? await this.executeInTransaction(async () => {
          await this.lockScannerQuota(quota.scannerPgUserId);
          return flip();
        })
      : await flip();
    if (!row) return null;
    return this.transformToFrontend(row);
  }

  /**
   * Distinct scanners (created_by_user_id) among a batch's failed rows, so
   * the retry route can resolve each scanner's quota context BEFORE the
   * guarded F -> P flips. Restored NULL-creator rows have no ledger row and
   * need no guard, so they are not listed.
   */
  async listBatchFailedScanners(
    pgUserId: string,
    budgetId: string,
    batchId: string,
  ): Promise<string[]> {
    const rows = await this.sqlClient<Array<{ created_by_user_id: string }>>`
      SELECT DISTINCT r.created_by_user_id FROM receipts r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.budget_id = ${budgetId}::uuid
        AND r.upload_batch_id = ${batchId}::uuid
        AND r.parse_status = 'F'
        AND r.created_by_user_id IS NOT NULL
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND ba.permission IN ('edit', 'owner')
    `;
    return rows.map((r) => r.created_by_user_id);
  }

  /**
   * Triage "Retry all" for a batch (Plan 3 B-2): failed rows F -> P.
   * Returns the reset rows (with image paths) so the caller re-enqueues the
   * parses. Per-entity SSE suppressed (batch rows); route emits progress.
   *
   * Each F -> P flip re-reserves that row's SCANNER's scan slot (D1/D3), so
   * the route passes `scannerGuards` - one entry per distinct scanner among
   * the failed rows (see listBatchFailedScanners), `quota: null` for a
   * premium scanner. Free scanners' rows are flipped ONE STATEMENT AT A TIME
   * with the dual-cap guard embedded: the ledger sync trigger fires when each
   * statement completes, so every next guard counts the previous flip and a
   * nearly-full cap admits only as many retries as slots remain (a single
   * multi-row UPDATE would let a whole batch through one remaining slot,
   * because all its AFTER triggers fire at statement end). Rows whose scanner
   * has no guard entry (mid-flight race) are conservatively left untouched.
   * Omitting `scannerGuards` skips quota enforcement entirely (test-only
   * surface; the route always passes the resolved guards).
   */
  async resetBatchFailedForRetry(
    pgUserId: string,
    budgetId: string,
    batchId: string,
    scannerGuards?: BatchScannerGuard[],
  ): Promise<Receipt[]> {
    if (!scannerGuards) {
      // toctou-ignore: UPDATE with atomic EXISTS + state-machine guard embedded
      const rows = await this.sqlClient<ReceiptRow[]>`
        UPDATE receipts r
        SET parse_status = 'P', parse_error = NULL, version = r.version + 1
        WHERE r.budget_id = ${budgetId}::uuid
          AND r.upload_batch_id = ${batchId}::uuid
          AND r.parse_status = 'F'
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = r.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
        RETURNING r.*
      `;
      return rows.map((r) => this.transformToFrontend(r));
    }

    const quotaByScanner = new Map(
      scannerGuards.map((g) => [g.scannerPgUserId, g.quota]),
    );
    return this.executeInTransaction(async () => {
      // Deterministic lock order so concurrent guarded writers cannot
      // deadlock; only capped (free) scanners need serializing.
      const guarded = scannerGuards
        .filter((g) => g.quota !== null)
        .map((g) => g.scannerPgUserId)
        .sort();
      for (const scannerPgUserId of guarded) {
        await this.lockScannerQuota(scannerPgUserId);
      }

      // The batch's failed rows, RLS-scoped, oldest first (deterministic
      // partial fills at the cap boundary).
      const failed = await this.sqlClient<
        Array<{ id: string; created_by_user_id: string | null }>
      >`
        SELECT r.id, r.created_by_user_id FROM receipts r
        INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
        WHERE r.budget_id = ${budgetId}::uuid
          AND r.upload_batch_id = ${batchId}::uuid
          AND r.parse_status = 'F'
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        ORDER BY r.created_at, r.id
      `;

      const rows: ReceiptRow[] = [];
      for (const row of failed) {
        // NULL creator (restored rows): no ledger row, nothing to cap.
        // Unresolved creator (raced in after the route's scanner listing):
        // skip rather than flip unguarded.
        const quota =
          row.created_by_user_id === null
            ? null
            : quotaByScanner.get(row.created_by_user_id);
        if (quota === undefined) continue;
        // toctou-ignore: UPDATE with atomic EXISTS + state-machine + cap guards embedded
        const [reset] = await this.sqlClient<ReceiptRow[]>`
          UPDATE receipts r
          SET parse_status = 'P', parse_error = NULL, version = r.version + 1
          WHERE r.id = ${row.id}::uuid
            AND r.budget_id = ${budgetId}::uuid
            AND r.parse_status = 'F'
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = r.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
            ${
              quota
                ? this
                    .sqlClient`AND ${this.freeCapGuardSql(row.created_by_user_id!, quota)}`
                : this.sqlClient``
            }
          RETURNING r.*
        `;
        if (reset) rows.push(reset);
      }
      return rows.map((r) => this.transformToFrontend(r));
    });
  }

  /**
   * Triage "Discard all duplicates" for a batch (Plan 3 B-2): delete every
   * row in the batch flagged as a duplicate (held or fingerprint-matched).
   * Restricted to unlinked, unresolved rows - duplicates are never attached,
   * so this can never touch a Record-mode transaction or a resolved receipt.
   * No per-entity SSE (batch rows); returns image paths for storage cleanup.
   */
  async deleteBatchDuplicates(
    pgUserId: string,
    budgetId: string,
    batchId: string,
  ): Promise<{ deletedCount: number; imagePaths: string[] }> {
    // Wrap the delete + outbox enqueue in one transaction (Fix A) so the
    // to-delete records and the row removals commit or roll back together.
    return this.executeInTransaction(async () => {
      // toctou-ignore: DELETE with atomic EXISTS (RLS) + duplicate/unlinked guard
      const rows = await this.sqlClient<
        Array<{
          id: string;
          budget_id: string;
          image_segment_count: number;
          is_pdf: boolean;
          has_image: boolean;
        }>
      >`
        DELETE FROM receipts r
        WHERE r.budget_id = ${budgetId}::uuid
          AND r.upload_batch_id = ${batchId}::uuid
          AND r.duplicate_of_receipt_id IS NOT NULL
          AND r.history_id IS NULL
          AND r.matched_transaction_hash IS NULL
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = r.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
        RETURNING r.id, r.budget_id, r.image_segment_count, r.is_pdf,
          (r.image_path IS NOT NULL OR r.thumbnail_path IS NOT NULL) AS has_image
      `;
      // Derive paths from each row's own ids (never the stored image_path).
      const imagePaths = this.deriveReceiptObjectPaths(
        rows.filter((r) => r.has_image),
      );
      await enqueueStorageDeletions(this.sqlClient, imagePaths);
      return { deletedCount: rows.length, imagePaths };
    });
  }

  /**
   * Stuck-parse reaper (plan 7.11): rows stuck in 'P' longer than the
   * timeout flip to 'F' so the client never shows an eternal spinner.
   * System-context operation (cron + lazy check): no user RLS; returns the
   * flipped rows grouped by budget so the caller can publish SSE updates.
   */
  async failStaleParses(
    olderThanMinutes: number,
    budgetId?: string,
  ): Promise<Map<string, ReceiptRow[]>> {
    // row-security-ignore: system maintenance over aged rows; no user data returned beyond summaries
    const rows = await this.sqlClient<ReceiptRow[]>`
      UPDATE receipts r
      SET parse_status = 'F',
          parse_error = 'Parse timed out',
          version = r.version + 1
      WHERE r.parse_status = 'P'
        AND r.created_at < NOW() - make_interval(mins => ${olderThanMinutes})
        ${budgetId ? this.sqlClient`AND r.budget_id = ${budgetId}::uuid` : this.sqlClient``}
      RETURNING r.*
    `;
    const byBudget = new Map<string, ReceiptRow[]>();
    for (const row of rows) {
      const list = byBudget.get(row.budget_id) ?? [];
      list.push(row);
      byBudget.set(row.budget_id, list);
    }
    return byBudget;
  }

  /** Summaries for SSE publishing by system jobs (reaper). */
  rowsToSummaries(rows: ReceiptRow[]): ReceiptSummary[] {
    return rows.map((r) => this.toSummary(r));
  }

  /** Stamp Storage paths after the post-insert upload (D8 ordering: row
   * first, object second). Quiet update: the upload response carries it. */
  async setImagePaths(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    imagePath: string,
    thumbnailPath: string,
  ): Promise<Receipt | null> {
    // toctou-ignore: UPDATE with atomic EXISTS check embedded
    const [row] = await this.sqlClient<ReceiptRow[]>`
      UPDATE receipts r
      SET image_path = ${imagePath}, thumbnail_path = ${thumbnailPath}
      WHERE r.id = ${receiptId}::uuid
        AND r.budget_id = ${budgetId}::uuid
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = r.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING r.*
    `;
    return row ? this.transformToFrontend(row) : null;
  }

  /**
   * SSE publishing for SYSTEM-context changes (stuck-parse reaper): no
   * acting user, so recipients come straight from budget_access. Routed
   * with the member list as sharedUserIds; the synthetic 'system' userId
   * has no SSE connection and is harmless.
   */
  async publishSystemReceiptUpdates(
    budgetId: string,
    rows: ReceiptRow[],
  ): Promise<void> {
    if (rows.length === 0) return;
    // row-security-ignore: recipient lookup for system SSE routing only
    const members = await this.sqlClient<Array<{ firebase_uid: string }>>`
      SELECT DISTINCT u.firebase_uid
      FROM budget_access ba
      INNER JOIN users u ON u.id = ba.shared_with_user_id
      WHERE ba.budget_id = ${budgetId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    const uids = members.map((m) => m.firebase_uid);
    if (uids.length === 0) return;

    if (rows.length === 1) {
      await this.publishEvent(
        createReceiptEvent(
          'update',
          'system',
          budgetId,
          rows[0].id,
          this.toSummary(rows[0]),
          this.correlationId,
          uids,
        ),
      );
      return;
    }
    for (const event of createReceiptBulkEvents(
      'system',
      budgetId,
      rows.map((r) => this.toSummary(r)),
      this.correlationId,
      uids,
    )) {
      await this.publishEvent(event);
    }
  }

  // ==========================================================================
  // User edits (review screen + line-items editor, plan 7.4/7.9)
  // ==========================================================================

  /**
   * Whether an edit leaves the receipt still needing review: it does when the
   * resulting line items + money totals do NOT reconcile (line sum != subtotal,
   * or subtotal + tax (+ tip) != total, beyond RECONCILE_TOLERANCE_CENTS). This
   * mirrors the parse path's `validateParseResult` -> `reconcileReceiptTotals`
   * guard so a user edit that leaves the receipt un-summable (e.g. the
   * d585d0c6 under-parse: 3 lines summing $12.64 against a $157.83 subtotal)
   * stays flagged for review instead of silently clearing the flag.
   */
  private editLeavesReviewNeeded(
    totals: {
      subtotal_amount: number | null;
      tax_amount: number | null;
      tip_amount: number | null;
      total_amount: number | null;
    },
    lineItems: Array<{ totalPriceCents: number; isDiscount: boolean }>,
  ): boolean {
    return !reconcileReceiptTotals({
      subtotalCents: totals.subtotal_amount,
      taxCents: totals.tax_amount,
      tipCents: totals.tip_amount,
      totalCents: totals.total_amount,
      lineItems,
    });
  }

  /**
   * Edit parsed receipt fields. The caller passes recomputed merN/fp when
   * merchant/date/total changed (deterministic recompute, no AI re-parse).
   * Saving an edit marks user_corrected. A money-field edit (subtotal / tax /
   * tip / total) re-runs the reconciliation guard so an edit into a state that
   * does not sum keeps its review flag; a pure-metadata edit (rename / date
   * only) clears review as before (a confirmed-correct rename is not a math
   * change).
   */
  async updateReceiptFields(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    patch: {
      mer?: string | null;
      merN?: string | null;
      dt?: string | null;
      sub?: number | null;
      tax?: number | null;
      tip?: number | null;
      tot?: number | null;
      cur?: string;
      fp?: string | null;
    },
    expectedVersion?: number,
  ): Promise<Receipt | null> {
    return this.executeInTransaction(async () => {
      const [current] = await this.sqlClient<ReceiptRow[]>`
        SELECT r.* FROM receipts r
        INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
        WHERE r.id = ${receiptId}::uuid
          AND r.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF r
      `;
      if (!current) return null;
      if (
        expectedVersion !== undefined &&
        current.version !== expectedVersion
      ) {
        throw new VersionConflictError(
          'Receipt was modified by another user. Please refresh and try again.',
          current.version,
          this.transformToFrontend(current),
        );
      }

      const receiptDate =
        patch.dt !== undefined
          ? patch.dt
            ? (this.normalizeDateToNoonUTC(patch.dt) as Date)
            : null
          : current.receipt_date;

      const nextSubtotal =
        patch.sub !== undefined ? patch.sub : current.subtotal_amount;
      const nextTax = patch.tax !== undefined ? patch.tax : current.tax_amount;
      const nextTip = patch.tip !== undefined ? patch.tip : current.tip_amount;
      const nextTotal =
        patch.tot !== undefined ? patch.tot : current.total_amount;

      // A money-field edit re-runs the parse path's reconciliation guard on the
      // resulting totals + the receipt's current line items, so an edit that
      // leaves the receipt un-summable keeps its review flag. A pure-metadata
      // edit (rename / date only) is not a math change and clears review.
      const touchesMoney =
        patch.sub !== undefined ||
        patch.tax !== undefined ||
        patch.tip !== undefined ||
        patch.tot !== undefined;
      let needsReview = false;
      if (touchesMoney) {
        // row-security-ignore: receipt locked above with RLS in this transaction
        const lineRows = await this.sqlClient<
          { total_price: number; is_discount: boolean }[]
        >`
          SELECT total_price, is_discount FROM receipt_line_items
          WHERE receipt_id = ${receiptId}::uuid
        `;
        needsReview = this.editLeavesReviewNeeded(
          {
            subtotal_amount: nextSubtotal,
            tax_amount: nextTax,
            tip_amount: nextTip,
            total_amount: nextTotal,
          },
          lineRows.map((r) => ({
            totalPriceCents: Number(r.total_price),
            isDiscount: r.is_discount,
          })),
        );
      }

      // toctou-ignore: row locked above in the same transaction
      const [row] = await this.sqlClient<ReceiptRow[]>`
        UPDATE receipts r
        SET merchant_raw = ${patch.mer !== undefined ? patch.mer : current.merchant_raw},
            merchant_normalized = ${patch.merN !== undefined ? patch.merN : current.merchant_normalized},
            receipt_date = ${receiptDate},
            subtotal_amount = ${nextSubtotal},
            tax_amount = ${nextTax},
            tip_amount = ${nextTip},
            total_amount = ${nextTotal},
            currency = ${patch.cur ?? current.currency},
            fingerprint = ${patch.fp !== undefined ? patch.fp : current.fingerprint},
            user_corrected = true,
            needs_review = ${needsReview},
            version = r.version + 1
        WHERE r.id = ${receiptId}::uuid AND r.budget_id = ${budgetId}::uuid
        RETURNING r.*
      `;
      await this.publishReceiptUpdates(pgUserId, budgetId, [row]);
      return this.transformToFrontend(row);
    });
  }

  /**
   * Replace all line items (the line-items editor's save). One transaction;
   * bumps the receipt version and refreshes the denormalized count. Marks
   * user_corrected and re-runs the reconciliation guard on the NEW lines
   * against the receipt's money totals: an edit whose lines still do not sum to
   * the subtotal keeps its review flag rather than silently clearing it.
   */
  async replaceLineItems(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    lines: Array<{
      line: number;
      raw: string;
      nm?: string;
      brand?: string;
      prod?: string;
      qty?: number;
      unit?: string;
      unitPrice?: number;
      tot: number;
      disc?: boolean;
      catHint?: string;
      taxable?: boolean | null;
      ded?: boolean;
      taxonomyVer?: number;
    }>,
    expectedVersion?: number,
  ): Promise<Receipt | null> {
    return this.executeInTransaction(async () => {
      const [current] = await this.sqlClient<ReceiptRow[]>`
        SELECT r.* FROM receipts r
        INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
        WHERE r.id = ${receiptId}::uuid
          AND r.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF r
      `;
      if (!current) return null;
      if (
        expectedVersion !== undefined &&
        current.version !== expectedVersion
      ) {
        throw new VersionConflictError(
          'Receipt was modified by another user. Please refresh and try again.',
          current.version,
          this.transformToFrontend(current),
        );
      }

      // row-security-ignore: receipt locked above with RLS in this transaction
      await this.sqlClient`
        DELETE FROM receipt_line_items WHERE receipt_id = ${receiptId}::uuid
      `;
      await this.insertLineItems(pgUserId, budgetId, receiptId, lines);

      // The new lines are the resulting rows; reconcile them against the
      // receipt's (unchanged) money totals so an under-parse edit stays flagged.
      const needsReview = this.editLeavesReviewNeeded(
        current,
        lines.map((l) => ({
          totalPriceCents: l.tot,
          isDiscount: !!l.disc,
        })),
      );

      // toctou-ignore: row locked above in the same transaction
      const [row] = await this.sqlClient<ReceiptRow[]>`
        UPDATE receipts r
        SET user_corrected = true, needs_review = ${needsReview},
            version = r.version + 1,
            line_item_count = (
              SELECT COUNT(*) FROM receipt_line_items rli
              WHERE rli.receipt_id = r.id
            )
        WHERE r.id = ${receiptId}::uuid AND r.budget_id = ${budgetId}::uuid
        RETURNING r.*
      `;
      await this.publishReceiptUpdates(pgUserId, budgetId, [row]);
      return this.transformToFrontend(row);
    });
  }

  /**
   * Clear the needs-review flag without any correction: the user looked at
   * the parse from the review page and saved it as-is. Deliberately does NOT
   * set user_corrected - a confirmed-correct parse stays eligible for
   * community contribution. Idempotent: re-saving an already-reviewed receipt
   * returns the current row unchanged (no version bump, no SSE).
   */
  async markReviewed(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
  ): Promise<Receipt | null> {
    const [row] = await this.sqlClient<ReceiptRow[]>`
      UPDATE receipts r
      SET needs_review = false, version = r.version + 1
      WHERE r.id = ${receiptId}::uuid
        AND r.budget_id = ${budgetId}::uuid
        AND r.needs_review = true
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = r.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING r.*
    `;
    if (!row) {
      // Nothing to clear (already reviewed) - or not accessible. Distinguish
      // via a read so the route can 404 honestly on the latter.
      return this.findById(pgUserId, budgetId, receiptId);
    }
    await this.publishReceiptUpdates(pgUserId, budgetId, [row]);
    return this.transformToFrontend(row);
  }

  /**
   * Plan 5 (R1/R5): link this receipt as a refund/credit for `targetId` (the
   * original it adjusts), or unlink with `targetId = null`. Atomic + RLS: both
   * receipts must be in this budget under edit/owner permission; they must
   * share a currency (we never net across currencies, section 6); and the link
   * must not form a direct cycle (the target cannot already be a refund of this
   * receipt). The link is always the user's confirmed action; the tax report
   * nets at query time, so only the changed (refund) row is published.
   */
  async setReceiptAdjustsTarget(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    targetId: string | null,
    expectedVersion?: number,
  ): Promise<Receipt | null> {
    return this.executeInTransaction(async () => {
      const [current] = await this.sqlClient<ReceiptRow[]>`
        SELECT r.* FROM receipts r
        INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
        WHERE r.id = ${receiptId}::uuid
          AND r.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF r
      `;
      if (!current) return null;
      if (
        expectedVersion !== undefined &&
        current.version !== expectedVersion
      ) {
        throw new VersionConflictError(
          'Receipt was modified by another user. Please refresh and try again.',
          current.version,
          this.transformToFrontend(current),
        );
      }

      if (targetId !== null) {
        if (targetId === receiptId) {
          throw new ReceiptAdjustLinkError(
            'A receipt cannot be a refund for itself.',
          );
        }
        // Validate the target under the SAME RLS scope (same budget, edit
        // access). A target in another budget or one the user cannot edit is
        // indistinguishable from "not found" here, which is the intent.
        const [target] = await this.sqlClient<
          Array<Pick<ReceiptRow, 'id' | 'currency' | 'adjusts_receipt_id'>>
        >`
          SELECT r.id, r.currency, r.adjusts_receipt_id FROM receipts r
          INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
          WHERE r.id = ${targetId}::uuid
            AND r.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        `;
        if (!target) {
          throw new ReceiptAdjustLinkError(
            'The purchase you are linking to was not found in this budget.',
          );
        }
        if (target.currency.trim() !== current.currency.trim()) {
          throw new ReceiptAdjustLinkError(
            'A refund can only be linked to a purchase in the same currency.',
          );
        }
        if (target.adjusts_receipt_id === receiptId) {
          throw new ReceiptAdjustLinkError(
            'Those two receipts already adjust each other.',
          );
        }
      }

      // toctou-ignore: row locked above in the same transaction
      const [row] = await this.sqlClient<ReceiptRow[]>`
        UPDATE receipts r
        SET adjusts_receipt_id = ${targetId}::uuid,
            version = r.version + 1
        WHERE r.id = ${receiptId}::uuid AND r.budget_id = ${budgetId}::uuid
        RETURNING r.*
      `;
      await this.publishReceiptUpdates(pgUserId, budgetId, [row]);
      return this.transformToFrontend(row);
    });
  }

  async getLineItems(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
  ): Promise<ReceiptLineItem[]> {
    const rows = await this.sqlClient<ReceiptLineRow[]>`
      SELECT rli.* FROM receipt_line_items rli
      INNER JOIN budget_access ba ON ba.budget_id = rli.budget_id
      WHERE rli.receipt_id = ${receiptId}::uuid
        AND rli.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY rli.line_no
    `;
    return rows.map((row) => ({
      id: row.id,
      rcptId: row.receipt_id,
      bgt: row.budget_id,
      line: row.line_no,
      raw: row.raw_text,
      ...(row.name_normalized && { nm: row.name_normalized }),
      ...(row.brand && { brand: row.brand }),
      ...(row.product_canonical && { prod: row.product_canonical }),
      ...(row.quantity !== null && { qty: Number(row.quantity) }),
      ...(row.unit && { unit: row.unit }),
      ...(row.unit_price !== null && { unitPrice: Number(row.unit_price) }),
      tot: Number(row.total_price),
      disc: row.is_discount,
      ...(row.category_hint && { catHint: row.category_hint }),
      taxable: row.is_taxable,
      ded: row.is_tax_deductible,
      taxonomyVer: row.taxonomy_version,
      cre: row.created_at,
    }));
  }

  // ==========================================================================
  // Attach / detach (plan sections 7.3, 7.5, D5)
  // ==========================================================================

  /**
   * Attach a receipt to an event. One ACID transaction; the schedule
   * existence check is EMBEDDED in the UPDATE's WHERE (TOCTOU rule, 7.11:
   * a schedule edit committed between candidate generation and attach
   * fails the attach cleanly - 0 rows, never a dangling reference).
   *
   * Record mode (D5): generates a `transactions` row for the event
   * (merchant as description, total as amount, hash like TransactionHasher)
   * in the same transaction, and stores that hash on the receipt.
   * Annotation mode stores the matched bank hash when the suggestion
   * carried one.
   */
  async attachReceipt(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    target: {
      schId: string;
      pos: number;
      mode: 'A'; // Annotation only; Record-mode posting retired in Step 3b
      histId?: string;
      txHash?: string;
    },
    expectedVersion?: number,
  ): Promise<Receipt | null> {
    return this.executeInTransaction(async () => {
      const [current] = await this.sqlClient<ReceiptRow[]>`
        SELECT r.* FROM receipts r
        INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
        WHERE r.id = ${receiptId}::uuid
          AND r.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF r
      `;
      if (!current) return null;
      if (
        expectedVersion !== undefined &&
        current.version !== expectedVersion
      ) {
        throw new VersionConflictError(
          'Receipt was modified by another user. Please refresh and try again.',
          current.version,
          this.transformToFrontend(current),
        );
      }
      if (current.schedule_id || current.history_id) {
        throw new Error('Receipt is already linked: unlink it first');
      }

      // Record-mode posting (creating one whole-receipt transaction) is retired
      // (Step 3b): actuals post the itemized way, on user confirm
      // (receipt-association.service `confirmAssociation`). Attach is now
      // annotation only - it links the receipt to an event/history row (and, for a
      // bank match, the bank hash), without generating spend.

      // D8 mutual-exclusivity guard (itemized-association slice 3c): a receipt is
      // EITHER cash/unsynced (its itemized post moved the bank balance) OR
      // bank-matched (balance-inert; the Plaid feed owns the balance) - never both,
      // or the balance double-counts. So a bank-match attach (txHash present) is
      // refused while this receipt has ANY receipt_id-tagged transaction (open OR
      // already resolved into history - the rule holds across every history state,
      // not just open postings). Reversal soundness no longer depends on this guard
      // (each posted row records its own balance_applied at apply time, migration
      // 097), so it is purely the no-double-count business rule now. An
      // annotation-only attach (no txHash) is unaffected.
      const isBankMatch = target.txHash != null;

      // toctou-ignore: schedule existence + RLS + the bank-match exclusivity guard
      // are all embedded in the UPDATE WHERE (atomic against a concurrent confirm).
      const [row] = await this.sqlClient<ReceiptRow[]>`
        UPDATE receipts r
        SET schedule_id = ${target.schId}::uuid,
            "position" = ${target.pos},
            history_id = ${target.histId ?? null},
            attach_mode = ${target.mode},
            matched_transaction_hash = ${target.txHash ?? null},
            version = r.version + 1
        WHERE r.id = ${receiptId}::uuid
          AND r.budget_id = ${budgetId}::uuid
          AND EXISTS (
            SELECT 1 FROM schedules s
            INNER JOIN flows i ON i.id = s.flow_id
            WHERE s.id = ${target.schId}::uuid
              AND i.budget_id = ${budgetId}::uuid
          )
          AND (
            ${!isBankMatch}
            OR NOT EXISTS (
              SELECT 1 FROM transactions t
              WHERE t.budget_id = ${budgetId}::uuid
                AND t.receipt_id = ${receiptId}::uuid
            )
          )
        RETURNING r.*
      `;
      if (!row) {
        // The atomic guard rejected for one of two reasons; disambiguate for a
        // clear error. A bank-match attach blocked by existing itemized postings
        // (open or resolved) is the D8 exclusivity rule; otherwise the schedule
        // vanished between suggestion and attach (a clean failure that rolls back
        // any generated transaction too).
        if (isBankMatch) {
          const [posting] = await this.sqlClient<Array<{ one: number }>>`
            SELECT 1 AS one FROM transactions t
            WHERE t.budget_id = ${budgetId}::uuid
              AND t.receipt_id = ${receiptId}::uuid
              AND EXISTS (
                SELECT 1 FROM budget_access ba
                WHERE ba.budget_id = t.budget_id
                  AND ba.shared_with_user_id = ${pgUserId}::uuid
                  AND ba.accepted_at IS NOT NULL
                  AND ba.permission IN ('edit', 'owner')
              )
            LIMIT 1
          `;
          if (posting) {
            throw new Error(
              'Receipt already has itemized postings and cannot also be bank-matched: reverse the association first',
            );
          }
        }
        throw new Error('Event no longer exists');
      }

      await this.publishReceiptUpdates(pgUserId, budgetId, [row]);
      return this.transformToFrontend(row);
    });
  }

  /**
   * Bulk-attach (Plan 3 B-3): link many parsed backfill receipts to events in
   * one RLS-atomic transaction, Annotation mode only (the auto-file rules: no
   * generated transaction, undo-anytime). Each target uses the same embedded
   * schedule-existence + RLS check `attachReceipt` does, so two concurrent
   * links cannot both win and a vanished schedule fails cleanly. A target that
   * is already linked, not in a parsed state, or whose schedule no longer
   * exists is SKIPPED (its id returned in `skipped`) rather than failing the
   * rest of the set. A bank-match target (txHash present) for a receipt that
   * already has ANY itemized postings (open or resolved) is likewise SKIPPED (the
   * D8 mutual-exclusivity guard, same reasoning as `attachReceipt`). The linked rows
   * publish as chunked receipt.bulk.updated
   * (50 ids/event) - the one path where batch-tagged rows DO emit per-entity
   * events, because the user explicitly chose to link them.
   */
  async bulkAttachReceipts(
    pgUserId: string,
    budgetId: string,
    targets: Array<{
      receiptId: string;
      schId: string;
      pos: number;
      histId?: string;
      txHash?: string;
    }>,
  ): Promise<{ attached: Receipt[]; skipped: string[] }> {
    if (targets.length === 0) return { attached: [], skipped: [] };
    return this.executeInTransaction(async () => {
      const attachedRows: ReceiptRow[] = [];
      const skipped: string[] = [];
      for (const target of targets) {
        // toctou-ignore: schedule existence + RLS + not-already-linked + the D8
        // bank-match exclusivity guard all embedded in the UPDATE WHERE.
        const skipExclusivityGuard = target.txHash == null;
        const [row] = await this.sqlClient<ReceiptRow[]>`
          UPDATE receipts r
          SET schedule_id = ${target.schId}::uuid,
              "position" = ${target.pos},
              history_id = ${target.histId ?? null},
              attach_mode = 'A',
              matched_transaction_hash = ${target.txHash ?? null},
              version = r.version + 1
          WHERE r.id = ${target.receiptId}::uuid
            AND r.budget_id = ${budgetId}::uuid
            AND r.schedule_id IS NULL
            AND r.history_id IS NULL
            AND r.parse_status = 'C'
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = r.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
            AND EXISTS (
              SELECT 1 FROM schedules s
              INNER JOIN flows i ON i.id = s.flow_id
              WHERE s.id = ${target.schId}::uuid
                AND i.budget_id = ${budgetId}::uuid
            )
            AND (
              ${skipExclusivityGuard}
              OR NOT EXISTS (
                SELECT 1 FROM transactions t
                WHERE t.budget_id = ${budgetId}::uuid
                  AND t.receipt_id = ${target.receiptId}::uuid
              )
            )
          RETURNING r.*
        `;
        if (row) attachedRows.push(row);
        else skipped.push(target.receiptId);
      }
      await this.publishReceiptUpdates(pgUserId, budgetId, attachedRows, {
        includeBatchRows: true,
      });
      return {
        attached: attachedRows.map((r) => this.transformToFrontend(r)),
        skipped,
      };
    });
  }

  /**
   * Detach (unlink) a receipt. Record-mode receipts also remove their
   * generated transaction in the same transaction (equal-and-opposite of
   * the attach; active partition only - a resolved Record receipt must be
   * un-resolved first, like deletion).
   */
  async detachReceipt(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    expectedVersion?: number,
  ): Promise<{ receipt: Receipt; removedTransaction: boolean } | null> {
    return this.executeInTransaction(async () => {
      const [current] = await this.sqlClient<ReceiptRow[]>`
        SELECT r.* FROM receipts r
        INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
        WHERE r.id = ${receiptId}::uuid
          AND r.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF r
      `;
      if (!current) return null;
      if (
        expectedVersion !== undefined &&
        current.version !== expectedVersion
      ) {
        throw new VersionConflictError(
          'Receipt was modified by another user. Please refresh and try again.',
          current.version,
          this.transformToFrontend(current),
        );
      }

      const isRecordMode = current.attach_mode?.trim() === 'R';
      if (isRecordMode && current.history_id) {
        throw new Error(
          'Cannot unlink a resolved Record-mode receipt: undo the resolve first',
        );
      }

      let removedTransaction = false;
      if (isRecordMode && current.matched_transaction_hash) {
        // toctou-ignore: DELETE with atomic EXISTS check; receipt locked above
        const deleted = await this.sqlClient<Array<{ flow_id: string }>>`
          DELETE FROM transactions t
          WHERE t.budget_id = ${budgetId}
            AND t.hash = ${current.matched_transaction_hash}
            AND t.in_history = false
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = t.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
          RETURNING t.flow_id
        `;
        if (deleted.length > 0) {
          removedTransaction = true;
          const flowIds = [...new Set(deleted.map((t) => t.flow_id))];
          // row-security-ignore: item ids come from rows deleted under RLS above
          await this.sqlClient`
            DELETE FROM transaction_hashes th
            WHERE th.flow_id = ANY(${flowIds}::uuid[])
              AND th.hash = ${current.matched_transaction_hash}
          `;
        }
      }

      // Also reverse any itemized receipt postings (Step 3): the open-event
      // transactions this receipt posted (resolved ones are immutable).
      const reversed = await reverseReceiptPostings({
        pgUserId,
        budgetId,
        receiptId,
        sql: this.sqlClient,
        // Slice 7b-3 / D9: broadcast the reversed balance (money comes back) so the
        // before/after toast shows it; queued into this transaction, own-action only.
        firebaseUid: this.firebaseUid,
        correlationId: this.correlationId,
        eventQueue: this.eventQueue,
      });
      if (reversed.removed > 0) removedTransaction = true;
      // A detach re-posts nothing, so EVERY reversed event is vacated: refresh
      // their change records so clients drop the removed transactions.
      await queueVacatedEventsComposite({
        pgUserId,
        budgetId,
        receiptId,
        sql: this.sqlClient,
        firebaseUid: this.firebaseUid,
        correlationId: this.correlationId,
        eventQueue: this.eventQueue,
        vacated: reversed.reversedEvents,
      });

      // toctou-ignore: row locked above in this transaction
      const [row] = await this.sqlClient<ReceiptRow[]>`
        UPDATE receipts r
        SET schedule_id = NULL, "position" = NULL, history_id = NULL,
            attach_mode = NULL, matched_transaction_hash = NULL,
            version = r.version + 1
        WHERE r.id = ${receiptId}::uuid AND r.budget_id = ${budgetId}::uuid
        RETURNING r.*
      `;
      await this.publishReceiptUpdates(pgUserId, budgetId, [row]);
      return {
        receipt: this.transformToFrontend(row),
        removedTransaction,
      };
    });
  }

  /**
   * Settlement reconciliation apply (7.7 confirm, "It's the Same Purchase").
   * The receipt already posted its actuals the itemized way (Step 3), so the
   * matching bank charge must NOT add spend again: mark the bank hash processed
   * (deep double-count protection - it leaves the match pool), record the pairing
   * on the receipt so it is never re-proposed, and learn the merchant alias. No
   * transaction is created or deleted.
   */
  async applySettlement(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    bank: {
      hash: string;
      date: string; // ISO YYYY-MM-DD
      description: string;
      amount: number; // cents
    },
  ): Promise<Receipt | null> {
    return this.executeInTransaction(async () => {
      const [current] = await this.sqlClient<ReceiptRow[]>`
        SELECT r.* FROM receipts r
        INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
        WHERE r.id = ${receiptId}::uuid
          AND r.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF r
      `;
      if (!current) return null;

      // The bank charge is the same purchase as this receipt, which already
      // posted its actuals the itemized way (Step 3). Find a Flow it posted to,
      // used to key the processed-hash below.
      // row-security-ignore: false positive (independent review 2026-06-21). The
      // query filters t.budget_id = the authorized budgetId, and budgetId is already
      // gated above by the FOR UPDATE on receipts joined to budget_access (RLS); a
      // co-located budget_access JOIN is intentionally not repeated here.
      const [posted] = await this.sqlClient<Array<{ flow_id: string }>>`
        SELECT t.flow_id FROM transactions t
        WHERE t.budget_id = ${budgetId}::uuid AND t.receipt_id = ${receiptId}::uuid
        LIMIT 1
      `;
      if (!posted) {
        throw new Error('Receipt has not posted any tracked flows');
      }

      // Deep double-count protection: mark the bank charge processed (no new
      // spend) so matching / auto-resolve never offer it again - it is already
      // accounted for by the receipt's itemized posts.
      const { createTransactionRepository } = await import(
        './transaction.repository'
      );
      const transactionRepo = createTransactionRepository({
        transactionClient: this.transactionClient,
        firebaseUid: this.firebaseUid,
        correlationId: this.correlationId,
        eventQueue: this.eventQueue,
        suppressEvents: true,
      });
      await transactionRepo.bulkInsertHashes(pgUserId, budgetId, [
        { flowId: posted.flow_id, hash: bank.hash, date: bank.date },
      ]);

      // Record the pairing on the receipt (so detection never re-surfaces it),
      // idempotently. toctou-ignore: row locked above in this transaction.
      const [row] = await this.sqlClient<ReceiptRow[]>`
        UPDATE receipts r
        SET dismissed_reconciliation_hashes =
              array_append(r.dismissed_reconciliation_hashes, ${bank.hash}),
            version = r.version + 1
        WHERE r.id = ${receiptId}::uuid AND r.budget_id = ${budgetId}::uuid
          AND NOT (${bank.hash} = ANY(r.dismissed_reconciliation_hashes))
        RETURNING r.*
      `;
      const finalRow = row ?? current;

      // Learn the alias for future stage-1 suggestions and detection.
      if (current.merchant_normalized) {
        await this.insertMerchantAliases(pgUserId, budgetId, [
          {
            mer: current.merchant_normalized,
            bank: bank.description.toUpperCase().replace(/\s+/g, ' ').trim(),
          },
        ]);
      }

      await this.publishReceiptUpdates(pgUserId, budgetId, [finalRow]);
      return this.transformToFrontend(finalRow);
    });
  }

  /** Settlement dismiss ("Keep Both", 7.7): the pair is never proposed
   * again. Idempotent. */
  async dismissSettlement(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    bankHash: string,
  ): Promise<Receipt | null> {
    // toctou-ignore: UPDATE with atomic EXISTS + idempotency guard embedded
    const [row] = await this.sqlClient<ReceiptRow[]>`
      UPDATE receipts r
      SET dismissed_reconciliation_hashes =
            array_append(r.dismissed_reconciliation_hashes, ${bankHash}),
          version = r.version + 1
      WHERE r.id = ${receiptId}::uuid
        AND r.budget_id = ${budgetId}::uuid
        AND NOT (${bankHash} = ANY(r.dismissed_reconciliation_hashes))
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = r.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING r.*
    `;
    if (!row) {
      // Already dismissed (idempotent success) or not found/permitted
      return this.findById(pgUserId, budgetId, receiptId);
    }
    await this.publishReceiptUpdates(pgUserId, budgetId, [row]);
    return this.transformToFrontend(row);
  }

  /** Receipts that a schedule deletion would unlink ("N receipts will be
   * unlinked" in ScheduleDeleteConfirmDialog, plan section 6). */
  async countAttachedToSchedules(
    pgUserId: string,
    budgetId: string,
    scheduleIds: string[],
  ): Promise<number> {
    if (scheduleIds.length === 0) return 0;
    const [row] = await this.sqlClient<Array<{ count: string }>>`
      SELECT COUNT(*) as count FROM receipts r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.budget_id = ${budgetId}::uuid
        AND r.schedule_id = ANY(${scheduleIds}::uuid[])
        AND r.history_id IS NULL
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    return Number(row?.count ?? 0);
  }

  /** Receipts attached at one event or resolved into one history row
   * (reciprocal visibility: event modal + History detail, plan 7.4). */
  async listForAttachment(
    pgUserId: string,
    budgetId: string,
    where: { schId?: string; pos?: number; histId?: string },
  ): Promise<Receipt[]> {
    if (!where.histId && (!where.schId || where.pos === undefined)) return [];
    const rows = await this.sqlClient<ReceiptRow[]>`
      SELECT r.* FROM receipts r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND ${
          where.histId
            ? this.sqlClient`r.history_id = ${where.histId}::uuid`
            : this
                .sqlClient`r.schedule_id = ${where.schId!}::uuid AND r."position" = ${where.pos!}`
        }
      ORDER BY r.created_at
    `;
    return rows.map((r) => this.transformToFrontend(r));
  }

  // ==========================================================================
  // Lifecycle hooks (plan section 6) - call INSIDE the caller's transaction
  // ==========================================================================

  /**
   * Hook: schedule timing edit / schedule delete (smart cascade) and item
   * delete. Detaches every unresolved receipt attached to the given
   * schedules. Resolved attachments (history_id set) are immune.
   */
  async detachReceiptsForSchedules(
    pgUserId: string,
    budgetId: string,
    scheduleIds: string[],
  ): Promise<ReceiptSummary[]> {
    if (scheduleIds.length === 0) return [];
    // toctou-ignore: UPDATE with atomic EXISTS check embedded
    const rows = await this.sqlClient<ReceiptRow[]>`
      UPDATE receipts r
      SET schedule_id = NULL, "position" = NULL, version = r.version + 1
      WHERE r.budget_id = ${budgetId}::uuid
        AND r.schedule_id = ANY(${scheduleIds}::uuid[])
        AND r.history_id IS NULL
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = r.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING r.*
    `;
    await this.publishReceiptUpdates(pgUserId, budgetId, rows);
    return rows.map((r) => this.toSummary(r));
  }

  /**
   * Hook: single event deleted. Detaches unresolved receipts at that exact
   * (schedule_id, position).
   */
  async detachReceiptsAtPosition(
    pgUserId: string,
    budgetId: string,
    scheduleId: string,
    position: number,
  ): Promise<ReceiptSummary[]> {
    // toctou-ignore: UPDATE with atomic EXISTS check embedded
    const rows = await this.sqlClient<ReceiptRow[]>`
      UPDATE receipts r
      SET schedule_id = NULL, "position" = NULL, version = r.version + 1
      WHERE r.budget_id = ${budgetId}::uuid
        AND r.schedule_id = ${scheduleId}::uuid
        AND r."position" = ${position}
        AND r.history_id IS NULL
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = r.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING r.*
    `;
    await this.publishReceiptUpdates(pgUserId, budgetId, rows);
    return rows.map((r) => this.toSummary(r));
  }

  /**
   * Hook: event resolved. Stamps history_id on receipts attached at
   * (schedule_id, position); schId/pos are retained for undo (D4).
   */
  async stampHistoryId(
    pgUserId: string,
    budgetId: string,
    scheduleId: string,
    position: number,
    historyId: string,
  ): Promise<ReceiptSummary[]> {
    // toctou-ignore: UPDATE with atomic EXISTS check embedded
    const rows = await this.sqlClient<ReceiptRow[]>`
      UPDATE receipts r
      SET history_id = ${historyId}::uuid, version = r.version + 1
      WHERE r.budget_id = ${budgetId}::uuid
        AND r.schedule_id = ${scheduleId}::uuid
        AND r."position" = ${position}
        AND r.history_id IS NULL
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = r.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING r.*
    `;
    await this.publishReceiptUpdates(pgUserId, budgetId, rows);
    return rows.map((r) => this.toSummary(r));
  }

  /**
   * Hook: undo resolve. Nulls history_id; the (schedule_id, position)
   * attachment remains valid, so the receipt is attached to the re-opened
   * event again.
   */
  async unstampHistoryId(
    pgUserId: string,
    budgetId: string,
    historyId: string,
  ): Promise<ReceiptSummary[]> {
    // toctou-ignore: UPDATE with atomic EXISTS check embedded
    const rows = await this.sqlClient<ReceiptRow[]>`
      UPDATE receipts r
      SET history_id = NULL, version = r.version + 1
      WHERE r.budget_id = ${budgetId}::uuid
        AND r.history_id = ${historyId}::uuid
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = r.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING r.*
    `;
    await this.publishReceiptUpdates(pgUserId, budgetId, rows);
    return rows.map((r) => this.toSummary(r));
  }

  /**
   * Every Storage object path a set of receipts OWNS, DERIVED from each row's
   * own (budget_id, receipt_id) - NEVER the stored `image_path` string.
   *
   * SECURITY: `image_path` is user-controllable via backup restore (the import
   * stores it verbatim), so trusting it for delete/read is a cross-tenant
   * injection vector - a restored row could carry
   * `receipts/{victimBudget}/{victimReceipt}`. The canonical path is fully
   * determined by the row's own ids, so we derive it and the injected string is
   * never used. Pass only rows that actually have objects (the has-image gate)
   * so we do not enumerate paths for imageless (e.g. restored) receipts.
   */
  private deriveReceiptObjectPaths(
    rows: Array<{
      id: string;
      budget_id: string;
      image_segment_count: number;
      is_pdf: boolean;
    }>,
  ): string[] {
    const paths: string[] = [];
    for (const row of rows) {
      // image .jpg + _seg{n}.jpg for multi-photo receipts
      paths.push(
        ...receiptSegmentPaths(
          row.budget_id,
          row.id,
          row.image_segment_count || 1,
        ),
      );
      paths.push(receiptImagePaths(row.budget_id, row.id).thumbnailPath);
      // Electronic receipts also store the original PDF document.
      if (row.is_pdf) paths.push(receiptPdfPath(row.budget_id, row.id));
    }
    return paths;
  }

  /**
   * Hook support: budget delete. Collects Storage object paths BEFORE the
   * budget cascade removes the rows, so the caller can enqueue image
   * cleanup after commit. Read-level RLS only; the delete itself is
   * authorized by fn_delete_budget.
   */
  async listImagePaths(pgUserId: string, budgetId: string): Promise<string[]> {
    const rows = await this.sqlClient<
      Array<{
        id: string;
        budget_id: string;
        image_segment_count: number;
        is_pdf: boolean;
      }>
    >`
      SELECT r.id, r.budget_id, r.image_segment_count, r.is_pdf
      FROM receipts r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND (r.image_path IS NOT NULL OR r.thumbnail_path IS NOT NULL)
    `;
    return this.deriveReceiptObjectPaths(rows);
  }

  /**
   * Account-deletion hook: collect Storage object paths for receipts in the
   * budgets the user solely owns, which cascade-delete with the account
   * (mirrors fn_cleanup_private_content_on_user_delete, migration 006). The
   * caller enqueues image cleanup after fn_delete_user commits. Receipts in a
   * budget shared with another owner survive and are intentionally excluded.
   */
  async listImagePathsForSoleOwnedBudgets(pgUserId: string): Promise<string[]> {
    const rows = await this.sqlClient<
      Array<{
        id: string;
        budget_id: string;
        image_segment_count: number;
        is_pdf: boolean;
      }>
    >`
      SELECT r.id, r.budget_id, r.image_segment_count, r.is_pdf
      FROM receipts r
      WHERE r.budget_id IN (
        SELECT ba.budget_id
        FROM budget_access ba
        WHERE ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.permission = 'owner'
          AND NOT EXISTS (
            SELECT 1 FROM budget_access ba2
            WHERE ba2.budget_id = ba.budget_id
              AND ba2.permission = 'owner'
              AND ba2.shared_with_user_id != ${pgUserId}::uuid
          )
      )
      AND (r.image_path IS NOT NULL OR r.thumbnail_path IS NOT NULL)
    `;
    return this.deriveReceiptObjectPaths(rows);
  }

  /**
   * Hook: receipt deleted by the user. One ACID transaction: when the
   * receipt was Record-mode ('R'), the generated active transaction
   * (matched by stored hash) and its dedup hash entry are removed with it.
   * Active transactions carry no balance impact (balances apply at resolve
   * through history), so removal here is the equal-and-opposite of the
   * Record-mode insert. Resolved (history-stamped) Record receipts cannot
   * be deleted - resolved history is immutable; the user must undo the
   * resolve first (surfaced by the Phase 2 route as a 409).
   *
   * Returns the Storage paths for post-commit image cleanup, or null when
   * the receipt was not found / not permitted.
   */
  async delete(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    expectedVersion?: number,
    opts?: { keepTransactions?: boolean },
  ): Promise<{ imagePaths: string[] } | null> {
    // keepTransactions (receipt-delete UX): when true, the receipt's posted
    // budget transactions survive as standalone records (balance untouched);
    // when false (default) they are reversed and the balance is restored.
    const keepTransactions = opts?.keepTransactions === true;
    return this.executeInTransaction(async () => {
      const [receipt] = await this.sqlClient<ReceiptRow[]>`
        SELECT r.* FROM receipts r
        INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
        WHERE r.id = ${receiptId}::uuid
          AND r.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF r
      `;
      if (!receipt) return null;

      if (
        expectedVersion !== undefined &&
        receipt.version !== expectedVersion
      ) {
        throw new Error(
          `Receipt was modified by another user (version ${receipt.version}, expected ${expectedVersion})`,
        );
      }

      const isRecordMode = receipt.attach_mode?.trim() === 'R';
      if (isRecordMode && receipt.history_id) {
        throw new Error(
          'Cannot delete a resolved Record-mode receipt: undo the resolve first',
        );
      }

      if (keepTransactions) {
        // Keep the receipt's transactions as standalone budget records: detach
        // the OPEN ones (null their receipt_id - transactions.receipt_id has no
        // FK, so this is explicit) so they do not dangle on a deleted receipt, and
        // leave the bank balance and dedup hashes untouched. Scoped to
        // in_history = false so this never writes to a resolved (history) row -
        // those keep a dangling receipt_id exactly as the reverse path leaves
        // them, so neither delete path mutates history. The per-line composition
        // snapshots (receipt_transaction_lines) cascade with the receipt below.
        // toctou-ignore: UPDATE with atomic RLS EXISTS; receipt locked above.
        const unlinked = await this.sqlClient<
          Array<{ flow_id: string; position: number }>
        >`
          UPDATE transactions t
          SET receipt_id = NULL
          WHERE t.budget_id = ${budgetId}::uuid
            AND t.receipt_id = ${receiptId}::uuid
            AND t.in_history = false
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = t.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
          RETURNING t.flow_id, t.position
        `;
        // The kept transactions just lost their receipt link (rcptId): refresh
        // their change records so clients unlock the rows in the event editor
        // instead of still linking to the deleted receipt.
        await queueVacatedEventsComposite({
          pgUserId,
          budgetId,
          receiptId,
          sql: this.sqlClient,
          firebaseUid: this.firebaseUid,
          correlationId: this.correlationId,
          eventQueue: this.eventQueue,
          vacated: unlinked.map((u) => ({
            flowId: u.flow_id,
            position: u.position,
          })),
        });
      } else {
        if (isRecordMode && receipt.matched_transaction_hash) {
          // Remove the receipt-generated transaction (active partition only)
          // and its dedup hash so the slot is clean for future matching.
          // toctou-ignore: DELETE with atomic EXISTS check; receipt locked above
          const deletedTxs = await this.sqlClient<Array<{ flow_id: string }>>`
            DELETE FROM transactions t
            WHERE t.budget_id = ${budgetId}
              AND t.hash = ${receipt.matched_transaction_hash}
              AND t.in_history = false
              AND EXISTS (
                SELECT 1 FROM budget_access ba
                WHERE ba.budget_id = t.budget_id
                  AND ba.shared_with_user_id = ${pgUserId}::uuid
                  AND ba.accepted_at IS NOT NULL
                  AND ba.permission IN ('edit', 'owner')
              )
            RETURNING t.flow_id
          `;
          if (deletedTxs.length > 0) {
            const flowIds = [...new Set(deletedTxs.map((t) => t.flow_id))];
            // row-security-ignore: item ids come from rows deleted under the RLS check above
            await this.sqlClient`
              DELETE FROM transaction_hashes th
              WHERE th.flow_id = ANY(${flowIds}::uuid[])
                AND th.hash = ${receipt.matched_transaction_hash}
            `;
          }
        }

        // Reverse any itemized receipt postings (Step 3): this receipt's
        // open-event transactions + hash guards (resolved ones are immutable).
        // reverseReceiptPostings also reverses the bank-balance impact (D8) unless
        // the receipt is bank-matched, reading each posting's balance_applied flag.
        // receipt_id has no FK, so this must be explicit, not a cascade.
        const reversed = await reverseReceiptPostings({
          pgUserId,
          budgetId,
          receiptId,
          sql: this.sqlClient,
          // Slice 7b-3 / D9: broadcast the restored balance so the before/after toast
          // fires on delete; queued into this transaction, own-action only.
          firebaseUid: this.firebaseUid,
          correlationId: this.correlationId,
          eventQueue: this.eventQueue,
        });
        // A delete re-posts nothing, so EVERY reversed event is vacated:
        // refresh their change records so clients drop the removed rows.
        await queueVacatedEventsComposite({
          pgUserId,
          budgetId,
          receiptId,
          sql: this.sqlClient,
          firebaseUid: this.firebaseUid,
          correlationId: this.correlationId,
          eventQueue: this.eventQueue,
          vacated: reversed.reversedEvents,
        });
      }

      // Line items go via ON DELETE CASCADE.
      // toctou-ignore: DELETE after FOR UPDATE lock with RLS in the same transaction
      await this.sqlClient`
        DELETE FROM receipts r
        WHERE r.id = ${receiptId}::uuid
          AND r.budget_id = ${budgetId}::uuid
      `;

      if (this.firebaseUid) {
        const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);
        await this.publishEvent(
          createReceiptEvent(
            'delete',
            this.firebaseUid,
            budgetId,
            receiptId,
            this.toSummary(receipt),
            this.correlationId,
            sharedUsers,
          ),
        );
      }

      // Derive from the receipt's own (budget_id, receipt_id), never the stored
      // image_path (a restore-injected foreign path must not be deletable).
      const imagePaths =
        receipt.image_path || receipt.thumbnail_path
          ? this.deriveReceiptObjectPaths([
              {
                id: receiptId,
                budget_id: budgetId,
                image_segment_count: receipt.image_segment_count,
                is_pdf: receipt.is_pdf,
              },
            ])
          : [];
      // Durable image-deletion outbox (Fix A): enqueue in the same transaction
      // as the row delete so an aborted delete never loses the to-delete record.
      await enqueueStorageDeletions(this.sqlClient, imagePaths);
      return { imagePaths };
    });
  }
}

/**
 * Factory function to create a ReceiptRepository instance with options
 */
export function createReceiptRepository(
  options?: RepositoryOptions,
): ReceiptRepository {
  return new ReceiptRepository(options);
}
