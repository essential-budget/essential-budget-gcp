/**
 * Receipt routes (receipt plan 1, Phase 2: capture + parse pipeline).
 *
 * Upload is persist-first (D8): the row exists with parse_status 'P' and
 * the image is in Storage before any AI call; the parse itself runs
 * fire-and-forget and lands via SSE. Images travel THROUGH the backend in
 * both directions (no direct-to-Storage paths, no CSP changes - plan 7.1
 * step 2): upload as base64 JSON under the 2MB middleware cap, display via
 * the streaming GET endpoints below.
 */

import { Hono } from 'hono';
import { z } from 'zod';
import { authMiddleware, requirePremium } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { jsonValidator } from '../utils/validation-helpers';
import { createReceiptRepository } from '../repositories';
import { createReceiptProductRecordRepository } from '../repositories/receipt-product-record.repository';
import type { RepositoryOptions } from '../repositories/base.repository';
import type { ScannerQuotaGuard } from '../repositories/receipt.repository';
import { STUCK_PARSE_TIMEOUT_MINUTES } from '../repositories/receipt.repository';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { isVersionConflictError } from '../errors/version-conflict.error';
import {
  isReceiptAdjustLinkError,
  isReceiptProposalApplyError,
} from '../errors/receipt.errors';
import { normalizeMerchantString } from '../services/compare-budget.deterministic';
import {
  computeReceiptFingerprint,
  findLineMathFailures,
} from '../services/receipt-parse.schema';
import {
  rankScanHints,
  type ScanHint,
  type ScanHintLine,
} from '../services/receipt-product-identity';
import {
  productNameAndSizeOf,
  readFrontOfPackage,
  type FrontOfPackageAssessment,
  type ProductNameAndSizeFacts,
} from '../services/receipt-front-of-package.service';
import {
  processReceiptImage,
  processReceiptPdf,
  validateReceiptPdf,
  receiptImagePaths,
  receiptPdfPath,
  receiptSegmentPaths,
  receiptSegmentObjectPath,
  uploadReceiptImages,
  uploadReceiptObject,
  downloadReceiptImage,
  dHashDistance,
  PHASH_DUPLICATE_DISTANCE,
  storeFrontOfPackagePhoto,
  productPhotoPaths,
  type ProcessedReceiptImage,
} from '../services/receipt-image.service';
import { enqueueReceiptParse } from '../services/receipt-parse-queue';
import { buildReceiptParseJobSource } from './receipt-upload.helpers';
import { getQuotaContext } from '../services/receipt-quota-context';
import { freeScanRefusal } from '../services/receipt-quota';
import {
  RECEIPT_SCAN_CAP_MESSAGE,
  RECEIPT_SCAN_ATTEMPT_CAP_MESSAGE,
  RECEIPT_SYNC_EST_CREDITS,
  RECEIPT_SYNC_CREDITS_MESSAGE,
  CENTS_PER_AI_CREDIT,
  printedProductCodeSchema,
  refineReceiptLineProductCode,
} from '@my-eb-app/shared';
import {
  decodeReceiptListCursor,
  type ReceiptListCursor,
} from '../utils/receipt-list-cursor';
import {
  buildOverviewReport,
  buildSpendingReport,
  buildPricesReport,
  buildPriceDetailReport,
  buildStoresReport,
  buildAreaReport,
  buildAreaSeries,
  buildReceiptRecap,
} from '../services/receipt-reports.service';
import type {
  CommunityGeoLevel,
  ReceiptLineItem,
  ReceiptProductRecord,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  getReceiptSyncStatus,
  triggerReceiptSync,
} from '../services/receipt-budget-sync.service';
import { applyReceiptSyncProposal } from '../services/receipt-budget-sync-apply.service';
import {
  emitBatchComplete,
  recordBatchProgress,
} from '../services/receipt-batch.coordinator';
import { scheduleReceiptImageCleanup } from '../services/receipt-storage.service';
import { recordReceiptMatchEvent } from '../services/compare-budget.telemetry';
import {
  computeProposedAssociation,
  confirmAssociation,
} from '../services/receipt/receipt-association.service';
import {
  recordMerchantRuleFromAttach,
  recordMerchantSkipFromItemize,
} from '../services/receipt-sync-rule-hooks';
import { checkRateLimit, RATE_LIMITS } from '../utils/rate-limiter';
import { createAIUsageRepository } from '../repositories/ai-usage.repository';
import { MONTHLY_AI_BUDGET_CENTS } from '../lib/config/ai-pricing.config';
import {
  RECEIPT_PRECHECK_MAX_HASHES,
  RECEIPT_BULK_EVENT_MAX_IDS,
  receiptProductRecordFactsFields,
  refineReceiptProductRecordFacts,
  ConfirmAssociationRequestSchema,
  ProposedAssociationPreviewRequestSchema,
  ApplyReceiptSyncProposalRequestSchema,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { DecodedIdToken } from 'firebase-admin/auth';

// Scan allowance (v2 pricing D1/D3): FREE users hold ONE lifetime grant - 10
// scans and 20 parse attempts from the sign-up grant epoch - enforced
// atomically in the upload INSERT (getQuotaContext + ReceiptQuotaGuard).
// Nothing refreshes monthly. PREMIUM has no count cap; premium scanning is
// bounded by the shared monthly AI credit budget (MONTHLY_AI_BUDGET_CENTS,
// presented to users as credits, 1 credit = 1 cent - D7), which receipt
// scans, recipe scans, and general AI all draw from. The credit gate below
// applies to both tiers and blocks once there is not enough budget left to
// finish one scan.

/** Estimated cost of one scan, for the pre-spend AI-budget check. */
const RECEIPT_SCAN_EST_COST_CENTS = 2;

/**
 * Estimated cost of one Sync build call (S4), for the pre-spend check: a
 * pro-tier call (gemini-3.1-pro-preview, $2/MTok in, $12/MTok out) with a
 * chart+residue prompt of a few thousand tokens, ~2.5k output tokens (the
 * benchmark matrix estimate), and 'high' reasoning. ~15 cents bounds the
 * realistic worst case without blocking users who can still afford a build.
 * DERIVED from the shared credits constant (S7): the number the review flow
 * discloses before a model-calling sync is by construction the number this
 * gate enforces (1 credit = 1 cent, D7).
 */
const RECEIPT_SYNC_EST_COST_CENTS =
  RECEIPT_SYNC_EST_CREDITS * CENTS_PER_AI_CREDIT;

/**
 * Pre-spend AI-budget gate shared by the metered receipt AI calls: blocks
 * (with the given credits-speak refusal) when the user's remaining unified
 * monthly AI budget cannot cover one more call of the estimated size.
 */
async function aiCreditCostGate(
  pgUserId: string,
  estCostCents: number,
  refusal: string,
): Promise<string | null> {
  const budget = await createAIUsageRepository().checkMonthlyBudget(
    pgUserId,
    MONTHLY_AI_BUDGET_CENTS,
  );
  return budget.remainingCents < estCostCents ? refusal : null;
}

/**
 * The scan gate: blocks when the remaining budget cannot cover one more
 * scan. For a free user the lifetime scan/attempt caps bite first; for
 * premium this is the real limit. Exported for integration tests.
 * Blocked copy speaks credits, never dollars (v2 pricing D7); the client
 * pairs the refusal with the "Add 500 AI Credits" button (D8), so the copy
 * names both ways forward.
 */
export async function receiptScanCostGate(
  pgUserId: string,
): Promise<string | null> {
  return aiCreditCostGate(
    pgUserId,
    RECEIPT_SCAN_EST_COST_CENTS,
    'Out of AI credits. Add more credits to keep scanning, or wait for your next billing cycle.',
  );
}

/**
 * The Sync build gate (S4): same contract as the scan gate, sized for the
 * pro-tier build call. Exported for integration tests. The refusal is the
 * SHARED constant (S7): the mobile sync flow matches it byte-for-byte to
 * pair the failure with the "Add 500 AI Credits" purchase surface (D8).
 */
export async function receiptSyncCostGate(
  pgUserId: string,
): Promise<string | null> {
  return aiCreditCostGate(
    pgUserId,
    RECEIPT_SYNC_EST_COST_CENTS,
    RECEIPT_SYNC_CREDITS_MESSAGE,
  );
}

/**
 * The free-tier cap 429 payload, identical for the cheap pre-check and the
 * atomic-guard race re-check so the client sees ONE contract. `refusal`
 * picks the user-facing reason (scan cap = the conversion surface; attempt
 * cap = the failure-loop backstop, D3).
 */
function freeCapBody(
  refusal: 'scans' | 'attempts',
  scansUsed: number,
  attemptsUsed: number,
  guard: { scanLimit: number; attemptLimit: number },
) {
  return {
    error:
      refusal === 'scans'
        ? RECEIPT_SCAN_CAP_MESSAGE
        : RECEIPT_SCAN_ATTEMPT_CAP_MESSAGE,
    quota: {
      used: scansUsed,
      limit: guard.scanLimit,
      attemptsUsed,
      attemptLimit: guard.attemptLimit,
      isPremium: false,
    },
  };
}

/**
 * The free-tier cap guard for a receipt's SCANNER (v2 pricing D1/D3). Keep
 * (H->P) and retry (F->P) re-enter parsing, and the migration-077 sync
 * trigger flips the SCANNER's usage-ledger row to 'P' - so the lifetime caps
 * apply to those transitions exactly like to an upload, guarded against the
 * receipt's created_by_user_id ("quota is the scanner's own", 7.8), who is
 * not always the caller on a shared budget. Undefined = no count cap
 * (premium scanner).
 */
async function scannerFreeGuard(
  scannerPgUserId: string,
): Promise<ScannerQuotaGuard | undefined> {
  const quota = await getQuotaContext(scannerPgUserId);
  return quota.limit !== null && quota.attemptLimit !== null
    ? {
        scanLimit: quota.limit,
        attemptLimit: quota.attemptLimit,
        grantAt: quota.grantAt,
        scannerPgUserId,
      }
    : undefined;
}

/**
 * The dual-cap refusal as the shared 429 body, or null while under both
 * caps. Serves the upload pre-check AND the re-check after any guarded
 * statement matched nothing (atomic guard refused vs. state raced away):
 * ONE count + message contract for every cap surface, so the mobile paywall
 * router can never drift.
 */
async function freeCapRefusalBody(
  receiptRepository: ReturnType<typeof createReceiptRepository>,
  guard: ScannerQuotaGuard,
) {
  const [scansUsed, attemptsUsed] = await Promise.all([
    receiptRepository.countQuotaUsage(guard.scannerPgUserId, guard.grantAt),
    receiptRepository.countAttemptUsage(guard.scannerPgUserId, guard.grantAt),
  ]);
  const refusal = freeScanRefusal(scansUsed, attemptsUsed);
  return refusal ? freeCapBody(refusal, scansUsed, attemptsUsed, guard) : null;
}

// ~2MB binary becomes ~2.7MB base64; the client downscales to 300-500KB,
// so cap the field guard well below the middleware body cap.
const UploadReceiptSchema = z
  .object({
    imageBase64: z.string().min(100).max(1_900_000),
    mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/heic']),
    // Electronic receipt: the original PDF document, parsed natively by the
    // model. imageBase64 then carries the client-rendered first page (the
    // display image + dedup). Bounded so pdf + rendered page stay under the
    // combined cap below (which keeps the request under the 2MB middleware cap).
    pdfBase64: z.string().min(100).max(1_800_000).optional(),
    // How the receipt entered the app (migration 087). Defaults to 'camera'.
    src: z.enum(['camera', 'library', 'file', 'share']).optional(),
    // Long receipts: up to 2 additional overlapping photos of the SAME
    // receipt, in top-to-bottom order, merged by one parse call
    additionalImagesBase64: z
      .array(z.string().min(100).max(1_200_000))
      .max(2)
      .optional(),
    // 'distinct' marks additionalImages as sequential, NON-overlapping pages
    // (the oversized-PDF rasterization fallback) rather than overlapping photos.
    segmentMode: z.enum(['overlap', 'distinct']).optional(),
    // Entry-point attachment (plan 7.2: scan from an event pre-sets it;
    // a scan from History detail lands as a history_id attachment)
    schId: z.string().uuid().optional(),
    pos: z.number().int().optional(),
    histId: z.string().uuid().optional(),
    // Plan 3: client-generated id grouping the receipts of one bulk
    // backfill upload. Tagged rows are in the excessive SSE tier (no
    // per-entity events) and drive the triage screen.
    uploadBatchId: z.string().uuid().optional(),
  })
  .refine(
    (body) =>
      body.imageBase64.length +
        (body.additionalImagesBase64 ?? []).reduce(
          (sum, segment) => sum + segment.length,
          0,
        ) +
        (body.pdfBase64?.length ?? 0) <=
      1_900_000,
    {
      message:
        'Combined upload is too large. Use a smaller file or fewer parts.',
    },
  );

const UpdateReceiptSchema = z.object({
  mer: z.string().max(200).nullable().optional(),
  dt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  sub: z.number().int().nullable().optional(),
  tax: z.number().int().nullable().optional(),
  tip: z.number().int().nullable().optional(),
  tot: z.number().int().nullable().optional(),
  cur: z.string().length(3).optional(),
  ver: z.number().int().positive().optional(),
});

const LineItemInputSchema = z
  .object({
    line: z.number().int().min(1),
    raw: z.string().min(1).max(200),
    // The printed product code round-trips through the editor: the save replaces
    // every line, so a payload without it would erase what the scan captured.
    // Shape-checked here with the same contract the parse layer applies, because
    // this column is product identity: arbitrary text written by a client is a
    // false identity for everything keyed on it.
    upc: printedProductCodeSchema.optional(),
    nm: z.string().max(200).optional(),
    brand: z.string().max(100).optional(),
    prod: z.string().max(60).optional(),
    qty: z.number().optional(),
    unit: z.string().max(20).optional(),
    unitPrice: z.number().int().optional(),
    tot: z.number().int(),
    disc: z.boolean().optional(),
    catHint: z.string().max(60).optional(),
    taxable: z.boolean().nullable().optional(),
    ded: z.boolean().optional(),
    taxonomyVer: z.number().int().optional(),
  })
  .superRefine(refineReceiptLineProductCode);

const ReplaceLinesSchema = z.object({
  lines: z.array(LineItemInputSchema).max(200),
  ver: z.number().int().positive().optional(),
  // The name answers this payload was DRAWN from (I.5, D-I5-c). The editor
  // renders resolved names and sends every line back, so a save made against a
  // read older than the last correction would present untouched lines as
  // renames. Opaque and only ever echoed: the client is handed it by the detail
  // read and returns it here, exactly as it does the receipt version.
  nameToken: z.string().max(128).optional(),
});

// Plan 5 (R1/R5): link this receipt as a refund/credit for the original it
// adjusts, or unlink (adj: null). The target id comes from the picker or an
// auto-detect suggestion; the link is always the user's confirmed action.
const SetReceiptAdjustsSchema = z.object({
  adj: z.string().uuid().nullable(),
  ver: z.number().int().positive().optional(),
});

// Plan 3 layer-1 dedup precheck: the sha256s of files the client is about
// to upload. Server returns the subset already present so the client skips
// them (no bandwidth, no storage, no parse cost).
const PrecheckSchema = z.object({
  shas: z
    .array(z.string().regex(/^[0-9a-f]{64}$/))
    .min(1)
    .max(RECEIPT_PRECHECK_MAX_HASHES),
});

// Plan 3 B-3 bulk-attach: the accepted "Matched events" links. Annotation
// mode only (set server-side). Capped at the bulk-tier ceiling so one call
// stays chunked receipt.bulk.updated rather than spilling into excessive tier.
const BulkAttachSchema = z.object({
  targets: z
    .array(
      z.object({
        receiptId: z.string().uuid(),
        schId: z.string().uuid(),
        pos: z.number().int(),
        histId: z.string().uuid().optional(),
        txHash: z.string().max(16).optional(),
        /** Telemetry only: which suggestion stage produced this match. */
        stage: z.enum(['transaction', 'merchant', 'matcher']).optional(),
      }),
    )
    .min(1)
    .max(RECEIPT_BULK_EVENT_MAX_IDS),
});

const receiptsApp = new Hono<{
  Variables: {
    user: DecodedIdToken;
    pgUserId: string;
    budgetId: string;
    isPublic: boolean;
    usePublicPath: boolean;
  };
}>();
receiptsApp.use('*', authMiddleware);

// POST /api/budgets/:budgetId/receipts - upload (persist-first, D8)
receiptsApp.post(
  '/budgets/:budgetId/receipts',
  requireBudgetAccess('edit'),
  jsonValidator(UploadReceiptSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId') as string;
    const user = c.get('user') as DecodedIdToken;
    const body = c.req.valid('json');
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    try {
      // Cost guards FIRST, before any image processing burns CPU.
      // Order: daily rate limit (bounds burst loops for both tiers), then a
      // cheap lifetime scan/attempt pre-check (v2 pricing D1/D3; premium has
      // no count cap). The atomic INSERT guard below stays authoritative,
      // and the shared AI-budget gate caps real scan spend across both tiers.
      const quota = await getQuotaContext(pgUserId);
      // Free tier's atomic guard: both lifetime caps, counted from the grant
      // epoch. undefined for premium (no count guard). The uploader IS the
      // scanner here (create() persists createdBy = pgUserId).
      const freeGuard: ScannerQuotaGuard | undefined =
        quota.limit !== null && quota.attemptLimit !== null
          ? {
              scanLimit: quota.limit,
              attemptLimit: quota.attemptLimit,
              grantAt: quota.grantAt,
              scannerPgUserId: pgUserId,
            }
          : undefined;
      // Backfill uploads use a separate, higher daily counter so a legit
      // bulk import is not blocked by the interactive cap (Plan 3); the
      // lifetime caps and scan-cost gate below still bound real spend.
      const isBatch = body.uploadBatchId !== undefined;
      const rate = await checkRateLimit(
        isBatch
          ? `receipt-batch-upload:${pgUserId}`
          : `receipt-upload:${pgUserId}`,
        isBatch ? RATE_LIMITS.RECEIPT_BATCH_UPLOAD : RATE_LIMITS.RECEIPT_UPLOAD,
      );
      if (!rate.allowed) {
        return c.json(
          { error: 'Too many scans today. Please try again tomorrow.' },
          429,
        );
      }
      // Free tier: enforce the lifetime scan cap (D1) and the lifetime parse
      // attempt cap (D3 - failed parses release the scan slot but still
      // consumed an AI call). Premium has no count cap and is bounded by the
      // shared AI dollar budget below.
      if (freeGuard) {
        const capBody = await freeCapRefusalBody(receiptRepository, freeGuard);
        if (capBody) return c.json(capBody, 429);
      }
      // Shared AI-budget gate (both tiers): blocks when the remaining unified
      // AI budget cannot cover one more scan.
      const budgetError = await receiptScanCostGate(pgUserId);
      if (budgetError) return c.json({ error: budgetError }, 429);

      // Electronic receipt (PDF): validate the document, then take the display
      // image / thumbnail / perceptual hash from the client-rendered first page
      // while the exact-dup sha256 is over the PDF bytes. Otherwise the upload
      // is one image plus optional long-receipt / distinct-page segments.
      const isPdf = body.pdfBase64 !== undefined;
      let processed: ProcessedReceiptImage;
      let pdfBuffer: Buffer | undefined;
      if (isPdf) {
        pdfBuffer = Buffer.from(body.pdfBase64!, 'base64');
        const pdfCheck = await validateReceiptPdf(pdfBuffer);
        if (!pdfCheck.ok) return c.json({ error: pdfCheck.error }, 400);
        processed = await processReceiptPdf(
          pdfBuffer,
          Buffer.from(body.imageBase64, 'base64'),
        );
      } else {
        processed = await processReceiptImage(
          Buffer.from(body.imageBase64, 'base64'),
        );
      }
      // Long receipts / rasterized PDF pages: normalize the extra segments too
      // (a PDF document carries none - it is parsed whole).
      const extraSegments = isPdf
        ? []
        : await Promise.all(
            (body.additionalImagesBase64 ?? []).map((segment) =>
              processReceiptImage(Buffer.from(segment, 'base64')),
            ),
          );
      const segmentCount = 1 + extraSegments.length;

      // Pre-parse dedup (D8: before any AI spend). Exact file or near
      // perceptual match. The matched original's id pairs the receipt for
      // triage; for SINGLE scans the receipt still parses and lands in
      // review (two real purchases can look alike). For BATCH backfill it is
      // HELD (layer 2): persisted but not parsed - no AI spend, no quota -
      // pending a triage Keep/Discard decision.
      const dedup = await receiptRepository.findDedupCandidates(
        pgUserId,
        budgetId,
        processed.sha256,
      );
      const dupeOfId =
        dedup.exactMatchIds[0] ??
        dedup.phashes.find(
          (p) =>
            dHashDistance(p.phash, processed.phash) <= PHASH_DUPLICATE_DISTANCE,
        )?.id;
      const phashDuplicate = dupeOfId !== undefined;
      // Layer 2 hold applies only inside a backfill batch.
      const isHeld = isBatch && phashDuplicate;

      const receipt = await receiptRepository.create(
        pgUserId,
        budgetId,
        {
          pst: isHeld ? 'H' : 'P',
          phash: processed.phash,
          sha: processed.sha256,
          createdBy: pgUserId,
          segmentCount,
          src: body.src ?? 'camera',
          ...(isPdf && { isPdf: true }),
          ...(body.uploadBatchId && { uploadBatchId: body.uploadBatchId }),
          ...(isHeld && dupeOfId && { dupeOf: dupeOfId }),
          ...(body.schId !== undefined &&
            body.pos !== undefined && {
              schId: body.schId,
              pos: body.pos,
              mode: 'A' as const, // entry-point attach is financially inert
              ...(body.histId && { histId: body.histId }),
            }),
        },
        // A held row spends nothing, so it never consumes a quota slot; premium
        // (no count cap, freeGuard undefined) likewise skips the atomic count
        // guard and is bounded by the shared AI dollar budget instead.
        isHeld ? undefined : freeGuard,
      );

      if (!receipt) {
        // A null insert under an enforced count guard means a cap raced to
        // full (free tier only; premium has no count guard).
        if (freeGuard) {
          const capBody = await freeCapRefusalBody(
            receiptRepository,
            freeGuard,
          );
          if (capBody) return c.json(capBody, 429);
        }
        return c.json({ error: 'Failed to create receipt' }, 403);
      }

      // Storage write AFTER the row exists; if the write fails, remove the
      // row so the client retries cleanly (plan 7.11 row 1/2: the client
      // keeps the photo either way).
      const paths = receiptImagePaths(budgetId, receipt.id);
      const segmentPaths = receiptSegmentPaths(
        budgetId,
        receipt.id,
        segmentCount,
      );
      try {
        await uploadReceiptImages(
          paths,
          processed.imageBuffer,
          processed.thumbnailBuffer,
        );
        await Promise.all(
          extraSegments.map((segment, index) =>
            uploadReceiptObject(segmentPaths[index + 1], segment.imageBuffer),
          ),
        );
        if (isPdf && pdfBuffer) {
          await uploadReceiptObject(
            receiptPdfPath(budgetId, receipt.id),
            pdfBuffer,
            'application/pdf',
          );
        }
      } catch (storageError) {
        console.error('[Receipts] Storage write failed:', storageError);
        await receiptRepository.delete(pgUserId, budgetId, receipt.id);
        // A partial write (e.g. image succeeded, thumbnail failed) would
        // orphan the written object once the row is gone. The row has not
        // stored its paths yet (setImagePaths runs below), so sweep the
        // deterministic targets we attempted; a never-written object no-ops
        // in both storage drivers.
        scheduleReceiptImageCleanup([
          paths.imagePath,
          paths.thumbnailPath,
          ...segmentPaths.slice(1),
          ...(isPdf ? [receiptPdfPath(budgetId, receipt.id)] : []),
        ]);
        return c.json({ error: 'Image upload failed. Please try again.' }, 503);
      }

      // row-level image paths
      const withPaths = await receiptRepository.setImagePaths(
        pgUserId,
        budgetId,
        receipt.id,
        paths.imagePath,
        paths.thumbnailPath,
      );

      if (isHeld) {
        // Layer 2 hold: no parse, no AI spend. Held rows are terminal, so
        // reflect them in the batch counter now (the parse worker, which
        // normally emits progress on settle, never runs for them).
        void recordBatchProgress(
          receiptRepository,
          pgUserId,
          budgetId,
          body.uploadBatchId!,
        ).catch(() => undefined);
      } else {
        // D8 step 3: interactive scans run immediately; backfill parses go
        // through the bounded priority queue. Reaper covers a crash here.
        enqueueReceiptParse({
          receiptId: receipt.id,
          budgetId,
          pgUserId,
          firebaseUid: user.uid,
          correlationId: options.correlationId,
          imagePath: paths.imagePath,
          imageSha256: processed.sha256,
          ...buildReceiptParseJobSource({
            isPdf,
            pdfBase64: isPdf && pdfBuffer ? pdfBuffer.toString('base64') : '',
            pdfPath: receiptPdfPath(budgetId, receipt.id),
            imageBase64: processed.imageBuffer.toString('base64'),
            additionalImagesBase64: extraSegments.map((segment) =>
              segment.imageBuffer.toString('base64'),
            ),
            additionalImagePaths: segmentPaths.slice(1),
            segmentMode: body.segmentMode,
          }),
          phashDuplicate,
          ...(body.uploadBatchId && { uploadBatchId: body.uploadBatchId }),
        });
      }

      const used = await receiptRepository.countQuotaUsage(
        pgUserId,
        quota.grantAt,
      );
      return c.json(
        {
          receipt: withPaths ?? receipt,
          duplicateWarning: phashDuplicate,
          held: isHeld,
          quota: { used, limit: quota.limit, isPremium: quota.isPremium },
        },
        201,
      );
    } catch (error) {
      console.error('[Receipts] Upload failed:', error);
      return c.json({ error: 'Failed to process receipt image' }, 500);
    }
  },
);

// GET /api/budgets/:budgetId/receipts - chronological list (+ review filter)
receiptsApp.get(
  '/budgets/:budgetId/receipts',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId') as string;
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    // Lazy stuck-parse check (plan 7.11): aged 'P' rows flip to 'F' on
    // read so a missed event can never leave an eternal spinner.
    const stale = await receiptRepository.failStaleParses(
      STUCK_PARSE_TIMEOUT_MINUTES,
      budgetId,
    );
    for (const [staleBudgetId, rows] of stale) {
      await publishReaperUpdates(receiptRepository, staleBudgetId, rows);
    }

    const limit = Number(c.req.query('limit') ?? 50);
    const offset = Number(c.req.query('offset') ?? 0);
    const reviewParam = c.req.query('review');
    const notItemizedParam = c.req.query('notItemized');
    // Filters + sort (plan 7.4). Enums are allowlisted (unknown -> default);
    // merchant is capped to keep the ILIKE bounded.
    const merchant = c.req.query('merchant')?.trim().slice(0, 100) || undefined;
    const attachmentParam = c.req.query('attachment');
    const attachment =
      attachmentParam === 'attached' ||
      attachmentParam === 'resolved' ||
      attachmentParam === 'unattached'
        ? attachmentParam
        : undefined;
    const sortParam = c.req.query('sort');
    const sort =
      sortParam === 'amount' || sortParam === 'merchant' || sortParam === 'date'
        ? sortParam
        : undefined;
    const dirParam = c.req.query('dir');
    const dir =
      dirParam === 'asc' || dirParam === 'desc' ? dirParam : undefined;

    // Keyset paging: the client echoes the `next` token from the previous
    // page verbatim. A token is bound to its ordering (sort + dir embedded),
    // so a decode failure or an ordering mismatch is a client bug or a
    // crafted value, never a state the list can page from: reject it rather
    // than silently serving page 1 again. Deployed pre-cursor bundles keep
    // using offset and never send the param.
    const cursorParam = c.req.query('cursor');
    let cursor: ReceiptListCursor | undefined;
    if (cursorParam) {
      const decoded = decodeReceiptListCursor(cursorParam);
      if (
        !decoded ||
        decoded.s !== (sort ?? 'date') ||
        decoded.d !== (dir ?? 'desc')
      ) {
        return c.json({ error: 'Invalid cursor' }, 400);
      }
      cursor = decoded;
    }

    const { receipts, next } = await receiptRepository.listByBudget(
      pgUserId,
      budgetId,
      {
        limit: Number.isFinite(limit) ? limit : 50,
        offset: Number.isFinite(offset) ? offset : 0,
        ...(cursor && { cursor }),
        ...(reviewParam !== undefined && { review: reviewParam === 'true' }),
        ...(notItemizedParam === 'true' && { notItemized: true }),
        ...(merchant && { merchant }),
        ...(attachment && { attachment }),
        ...(sort && { sort }),
        ...(dir && { dir }),
      },
    );
    const reviewCount = await receiptRepository.countNeedsReview(
      pgUserId,
      budgetId,
    );
    return c.json({ receipts, reviewCount, next });
  },
);

// GET /api/budgets/:budgetId/receipts/quota - scanner's remaining allowance
receiptsApp.get(
  '/budgets/:budgetId/receipts/quota',
  requireBudgetAccess('view'),
  async (c) => {
    const pgUserId = c.get('pgUserId') as string;
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);
    const quota = await getQuotaContext(pgUserId);
    // Shared AI-budget headroom: null means there's enough left for a scan.
    const dollarOk = (await receiptScanCostGate(pgUserId)) === null;

    // Premium (no count cap): no allowance line in the UI; the scan button is
    // disabled only when the shared AI budget can't cover one more scan.
    if (quota.limit === null || quota.attemptLimit === null) {
      return c.json({
        isPremium: true,
        used: null,
        limit: null,
        remaining: null,
        attemptsRemaining: null,
        canScan: dollarOk,
      });
    }

    // Free tier: the visible "X of N scans left" lifetime allowance (D1),
    // plus the attempt headroom (D3) so an attempt-capped user's scan button
    // converts instead of uploading into a guaranteed 429.
    const [used, attemptsUsed] = await Promise.all([
      receiptRepository.countQuotaUsage(pgUserId, quota.grantAt),
      receiptRepository.countAttemptUsage(pgUserId, quota.grantAt),
    ]);
    const remaining = Math.max(0, quota.limit - used);
    const attemptsRemaining = Math.max(0, quota.attemptLimit - attemptsUsed);
    return c.json({
      isPremium: false,
      used,
      limit: quota.limit,
      remaining,
      attemptsRemaining,
      canScan: dollarOk && remaining > 0 && attemptsRemaining > 0,
    });
  },
);

// ============================================================================
// Plan 3 (bulk backfill): layer-1 precheck, batch status, batch complete.
// Registered before the /receipts/:receiptId{uuid} detail route; the static
// "precheck" / "batch" segments cannot match the UUID-constrained param.
// ============================================================================

// POST /receipts/precheck - layer-1 dedup: which of these shas already exist?
receiptsApp.post(
  '/budgets/:budgetId/receipts/precheck',
  requireBudgetAccess('edit'),
  jsonValidator(PrecheckSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId') as string;
    const { shas } = c.req.valid('json');
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    // Precheck only makes sense as a scan precursor; the per-user rate limit
    // stops free-tier probing without a tier gate (scanning is free up to the
    // monthly cap - Plan 2 decision 10).
    const rate = await checkRateLimit(
      `receipt-precheck:${pgUserId}`,
      RATE_LIMITS.RECEIPT_PRECHECK,
    );
    if (!rate.allowed) {
      return c.json({ error: 'Too many requests. Try again later.' }, 429);
    }

    const known = await receiptRepository.findKnownSha256s(
      pgUserId,
      budgetId,
      shas,
    );
    return c.json({ known });
  },
);

// GET /receipts/batch/:batchId - authoritative batch counts + receipts.
// Drives the triage screen and is the poll fallback for lossy progress SSE.
receiptsApp.get(
  '/budgets/:budgetId/receipts/batch/:batchId{[0-9a-fA-F-]{36}}',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const batchId = c.req.param('batchId');
    const pgUserId = c.get('pgUserId') as string;
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    // A missed parse-completion event must never leave a batch receipt
    // spinning; flip aged 'P' rows to 'F' on read, exactly like the list.
    const stale = await receiptRepository.failStaleParses(
      STUCK_PARSE_TIMEOUT_MINUTES,
      budgetId,
    );
    for (const [staleBudgetId, rows] of stale) {
      await publishReaperUpdates(receiptRepository, staleBudgetId, rows);
    }

    const counts = await receiptRepository.countBatchStatuses(
      pgUserId,
      budgetId,
      batchId,
    );
    const receipts = await receiptRepository.listBatchReceipts(
      pgUserId,
      budgetId,
      batchId,
    );
    return c.json({ batchId, counts, receipts });
  },
);

// POST /receipts/batch/:batchId/complete - client-triggered terminal signal.
// Emits ONE receipt.batch.complete (exactly-once by construction: one client
// call per finished batch) so every connected member refetches once.
receiptsApp.post(
  '/budgets/:budgetId/receipts/batch/:batchId/complete',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const batchId = c.req.param('batchId');
    const pgUserId = c.get('pgUserId') as string;
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    const { counts } = await emitBatchComplete(
      receiptRepository,
      pgUserId,
      budgetId,
      batchId,
    );
    return c.json({ batchId, counts });
  },
);

// POST /receipts/batch/:batchId/discard-duplicates - triage bulk action.
// Deletes every duplicate-flagged (held or fingerprint-matched) row in the
// batch. Spends no AI, so no budget gate - just edit access.
receiptsApp.post(
  '/budgets/:budgetId/receipts/batch/:batchId/discard-duplicates',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const batchId = c.req.param('batchId');
    const pgUserId = c.get('pgUserId') as string;
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    const { deletedCount, imagePaths } =
      await receiptRepository.deleteBatchDuplicates(
        pgUserId,
        budgetId,
        batchId,
      );
    if (imagePaths.length > 0) scheduleReceiptImageCleanup(imagePaths);

    // Counts changed; nudge connected clients (batch rows have no per-entity
    // events). The acting client's triage screen also refetches on success.
    const counts = await receiptRepository.countBatchStatuses(
      pgUserId,
      budgetId,
      batchId,
    );
    await receiptRepository
      .publishBatchEvent('progress', pgUserId, budgetId, batchId, counts)
      .catch(() => undefined);
    return c.json({ deletedCount, counts });
  },
);

// POST /receipts/batch/:batchId/retry-failed - triage bulk action: every
// failed row F -> P and re-enqueued (bounded backfill queue).
receiptsApp.post(
  '/budgets/:budgetId/receipts/batch/:batchId/retry-failed',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const batchId = c.req.param('batchId');
    const pgUserId = c.get('pgUserId') as string;
    const user = c.get('user') as DecodedIdToken;
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    // Re-parsing spends tokens: bounded by the per-user retry rate limit and
    // the scan-cost gate. Each F -> P flip also RE-RESERVES that row's
    // scanner's scan slot (the failed row released it), so free scanners'
    // lifetime caps (D1/D3) gate the flips below.
    const rate = await checkRateLimit(
      `receipt-retry:${pgUserId}`,
      RATE_LIMITS.RECEIPT_RETRY_PARSE,
    );
    if (!rate.allowed) {
      return c.json(
        { error: 'Too many retries today. Please try again tomorrow.' },
        429,
      );
    }
    const budgetError = await receiptScanCostGate(pgUserId);
    if (budgetError) return c.json({ error: budgetError }, 429);

    // Resolve every failed row's scanner and their tier so the repository
    // can flip free scanners' rows under the atomic dual-cap guard (per-row:
    // a nearly-full cap admits only as many retries as slots remain; the
    // rest stay failed and a later "Retry all" converts to the paywall 429).
    const scanners = await receiptRepository.listBatchFailedScanners(
      pgUserId,
      budgetId,
      batchId,
    );
    const scannerGuards = await Promise.all(
      scanners.map(async (scannerPgUserId) => ({
        scannerPgUserId,
        quota: (await scannerFreeGuard(scannerPgUserId)) ?? null,
      })),
    );
    const reset = await receiptRepository.resetBatchFailedForRetry(
      pgUserId,
      budgetId,
      batchId,
      scannerGuards,
    );
    if (reset.length === 0) {
      // Nothing flipped: when a free scanner sits at a lifetime cap, surface
      // the shared 429 (the mobile router converts it to the upgrade paywall)
      // instead of a silent zero-retry success.
      for (const g of scannerGuards) {
        if (!g.quota) continue;
        const capBody = await freeCapRefusalBody(receiptRepository, {
          ...g.quota,
          scannerPgUserId: g.scannerPgUserId,
        });
        if (capBody) return c.json(capBody, 429);
      }
    }
    for (const receipt of reset) {
      if (!receipt.img) continue;
      enqueueReceiptParse({
        receiptId: receipt.id,
        budgetId,
        pgUserId,
        firebaseUid: user.uid,
        correlationId: options.correlationId,
        imagePath: receiptImagePaths(budgetId, receipt.id).imagePath,
        imageSha256: receipt.sha ?? null,
        ...(receipt.pdf && { pdfPath: receiptPdfPath(budgetId, receipt.id) }),
        additionalImagePaths: receiptSegmentPaths(
          budgetId,
          receipt.id,
          receipt.segs ?? 1,
        ).slice(1),
        uploadBatchId: batchId,
      });
    }
    const counts = await receiptRepository.countBatchStatuses(
      pgUserId,
      budgetId,
      batchId,
    );
    await receiptRepository
      .publishBatchEvent('progress', pgUserId, budgetId, batchId, counts)
      .catch(() => undefined);
    return c.json({ retried: reset.length, counts });
  },
);

// GET /receipts/batch/:batchId/matched-events - bulk-link candidates (B-3).
// The v1 suggestion engine per unlinked parsed receipt; the triage screen
// shows these as the "Matched events" group. Computed on demand (not in the
// status poll) because suggestions are far more expensive than the count SQL.
receiptsApp.get(
  '/budgets/:budgetId/receipts/batch/:batchId/matched-events',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const batchId = c.req.param('batchId');
    const pgUserId = c.get('pgUserId') as string;
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    const receipts = await receiptRepository.listBatchReceipts(
      pgUserId,
      budgetId,
      batchId,
    );
    const { computeBatchMatchedEvents } = await import(
      '../services/receipt-suggest.service'
    );
    const candidates = await computeBatchMatchedEvents(
      pgUserId,
      budgetId,
      receipts,
    );
    return c.json({ candidates });
  },
);

// POST /receipts/batch/:batchId/bulk-attach - link the accepted matches in
// one RLS-atomic transaction, Annotation only (no AI, no quota). Already-
// linked / vanished targets are skipped, never failing the rest. The linked
// rows ride the bulk SSE tier (chunked receipt.bulk.updated, 50 ids/event).
receiptsApp.post(
  '/budgets/:budgetId/receipts/batch/:batchId/bulk-attach',
  requireBudgetAccess('edit'),
  jsonValidator(BulkAttachSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId') as string;
    const body = c.req.valid('json');
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    const { attached, skipped } = await receiptRepository.bulkAttachReceipts(
      pgUserId,
      budgetId,
      body.targets.map((t) => ({
        receiptId: t.receiptId,
        schId: t.schId,
        pos: t.pos,
        ...(t.histId && { histId: t.histId }),
        ...(t.txHash && { txHash: t.txHash }),
      })),
    );
    // Telemetry per accepted match (7.3 tuning signal); skipped ones never
    // linked, so they are not "accepted".
    const skippedSet = new Set(skipped);
    for (const t of body.targets) {
      if (skippedSet.has(t.receiptId)) continue;
      recordReceiptMatchEvent({
        event: 'suggestion_accepted',
        stage: t.stage,
        correlationId: options.correlationId,
      });
      // Durable sync rule (E8) per accepted link, exactly like single attach.
      // Non-fatal; a same-merchant repeat is an idempotent upsert.
      await recordMerchantRuleFromAttach(
        { pgUserId, budgetId },
        t.receiptId,
        t.schId,
        options,
      );
    }
    return c.json({ attached: attached.length, skipped: skipped.length });
  },
);

/**
 * The lines of one STORED receipt, ranked by how much a scan would be worth on
 * each (barcode identity D.5; requirement R16, strategy 6.5/6.6).
 *
 * The ranking itself is `rankScanHints` and stays where it is - pure, in
 * `receipt-product-identity.ts`. What lives here is the one thing a route can
 * supply: the translation from the rows this read already holds into the facts
 * that ranking is allowed to see. It is exported so it can be exercised
 * directly, and it reads nothing but its arguments.
 *
 * IT NEVER READS THE MODEL'S SELF-REPORTED CONFIDENCE (R16). `receipts.conf`
 * is on the receipt this handler just loaded and it is not passed here, not
 * consulted here, and not consultable from here: the only receipt-level value
 * this function receives is the pairing map. The rule is the ranking's and this
 * caller does not get to relax it.
 *
 * TWO OF THE EIGHT SIGNALS CANNOT FIRE AT THIS CALLER, and both are silent by
 * the ranking's own documented contract rather than by omission:
 *
 *   - `field-withdrawn` is a PARSE-TIME record. `repairReceiptParseOutput`
 *     reports what it took back (D.4) and nothing stores it, so a read of the
 *     saved rows cannot see it and passes the empty list the contract names.
 *     That is a caller that cannot see a withdrawal, never a line that had none.
 *     RE-CHECKED IN C.7, and it is a storage gap rather than a wiring one: a
 *     withdrawal nulls the field it took back, so a line whose category was
 *     withdrawn and a line that never claimed one are byte-identical in
 *     `receipt_line_items` (`name_normalized` null, `product_canonical` null),
 *     and the same holds for a withdrawn pack count. Nothing this handler can
 *     read distinguishes them, and no repository, route or schema change
 *     recovers a value that was deliberately discarded before the row was
 *     written. Making the signal fire needs the record PERSISTED with the line
 *     - a migration adding it to `receipt_line_items`, written by
 *     `replaceLineItems` and returned by `getLineItemsView` - which is a schema
 *     change and belongs with the schema, not here.
 *   - `recurring` needs how many EARLIER receipts in this budget carried the
 *     same identity, which is a query no repository exposes today. Zero is the
 *     honest answer from a caller that cannot count them.
 *
 * WHY THE PAIRING READ IS WORTH ITS QUERY. `hasMemoryEntry` and `humanVerified`
 * both come from the same two answers here: this budget's remembered name for
 * the line (`rem`, already resolved by the lines read) and a recorded barcode
 * pairing. They move together at this caller because those two answers are the
 * only producers it can see, and both are acts a PERSON performed - a name
 * typed into the line-items editor, or a package held up to a scanner. Dropping
 * the pairing half to save a query would make an already-scanned line report
 * `abbreviation-only` and `never-verified`, which is the ranking telling someone
 * to go and scan a package they have already scanned (R4 says never twice). The
 * query runs CONCURRENTLY with the lines read, so it costs no added latency.
 */
export function rankStoredLineScanHints(
  lines: readonly ReceiptLineItem[],
  /** Trade item by line number; only PRESENCE is read, never the record. */
  pairedByLine: ReadonlyMap<number, unknown>,
): ScanHint[] {
  const mathFailures = new Set(
    findLineMathFailures(
      lines.map((l) => ({
        lineNo: l.line,
        quantity: l.qty ?? null,
        unitPriceCents: l.unitPrice ?? null,
        totalPriceCents: l.tot,
        isDiscount: l.disc,
      })),
    ),
  );
  return rankScanHints(
    lines.map((l): ScanHintLine => {
      const memory = l.rem === true || pairedByLine.has(l.line);
      return {
        lineNo: l.line,
        rawText: l.raw,
        name: l.nm ?? null,
        upc: l.upc ?? null,
        totalCents: l.tot,
        isDiscount: l.disc,
        withdrawn: [],
        arithmeticFailed: mathFailures.has(l.line),
        hasMemoryEntry: memory,
        humanVerified: memory,
        priorReceipts: 0,
      };
    }),
  );
}

// GET /api/budgets/:budgetId/receipts/:receiptId - detail incl. line items
// The param is constrained to a UUID so this route (registered first)
// cannot swallow the static /receipts/tax-report* paths registered
// further down.
//
// It also carries `scanHints`: which of those lines a barcode scan would pay
// for, most worth it first (D.5, R16). It rides THIS read rather than a route
// of its own because it is a property of the lines this read already returns,
// and a second request for it would be a page-load waterfall for a value the
// server can compute from rows it is holding.
//
// THE HINT GUIDES EFFORT AND NEVER GATES IT (strategy 6.6). Every line is
// returned, in the receipt's own order, exactly as before; the ranking is a
// SEPARATE list beside them, so nothing a client renders can be hidden,
// disabled or reordered by it, and a line the ranking omits is not "trusted" -
// it is one nothing fired on.
receiptsApp.get(
  '/budgets/:budgetId/receipts/:receiptId{[0-9a-fA-F-]{36}}',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId') as string;
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    const receipt = await receiptRepository.findById(
      pgUserId,
      budgetId,
      receiptId,
    );
    if (!receipt) return c.json({ error: 'Receipt not found' }, 404);
    // The lines PLUS the token for the memory answers they were resolved
    // through, which the line-items save presents back (I.5, D-I5-c) - and,
    // concurrently, the trade items those lines already resolve to. The two
    // reads have no dependency on each other, so they are started together:
    // the hint costs one indexed query in parallel, not a second round trip.
    const [{ lines, nameToken }, pairedByLine] = await Promise.all([
      receiptRepository.getLineItemsView(pgUserId, budgetId, receiptId),
      // A FAILED PAIRING READ MUST NOT COST THE PAGE ITS RECEIPT. The hint is
      // an accessory to this response, so it degrades to a weaker ranking (the
      // memory-fed signals go quiet) rather than turning a receipt anyone can
      // open into a 500. Logged, because a persistent failure here is a defect
      // and silence would hide it.
      createReceiptProductRecordRepository(options)
        .findPairedProductsForReceipt(pgUserId, budgetId, receiptId)
        .catch((error: unknown) => {
          console.error('[Receipts] Scan-hint pairing read failed:', error);
          return new Map<number, unknown>();
        }),
    ]);
    return c.json({
      receipt,
      lines,
      nameToken,
      scanHints: rankStoredLineScanHints(lines, pairedByLine),
    });
  },
);

// GET /api/budgets/:budgetId/receipts/:receiptId/proposed-association - the
// itemized split PREVIEW (slice 3a). Read-only: groups the receipt's product
// lines by their mapped Item, defaults each to its open event for the receipt
// date, allocates tax/fees proportionally, and flags any unmapped real product
// line. Commits NOTHING (plan D1: scanning + previewing post no transactions);
// the confirm/commit is a separate step. 404 when the receipt is not accessible.
receiptsApp.get(
  '/budgets/:budgetId/receipts/:receiptId{[0-9a-fA-F-]{36}}/proposed-association',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId') as string;
    const options = getRepositoryOptions(c);
    const proposal = await computeProposedAssociation(
      { pgUserId, budgetId, receiptId },
      options,
    );
    if (!proposal) return c.json({ error: 'Receipt not found' }, 404);
    return c.json({ proposal });
  },
);

// POST .../proposed-association - the same PREVIEW computed with the caller's
// un-saved draft mapping picks overlaid on the persisted rules, so the page's
// edit mode can show the split its drafts would produce WITHOUT persisting
// anything. Still read-only (nothing is written; 'view' access suffices); the
// drafts persist later through the bulk mapping save when the user hits Save,
// and the confirm commit always recomputes from persisted rules.
receiptsApp.post(
  '/budgets/:budgetId/receipts/:receiptId{[0-9a-fA-F-]{36}}/proposed-association',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId') as string;
    const options = getRepositoryOptions(c);

    const parsed = ProposedAssociationPreviewRequestSchema.safeParse(
      await c.req.json().catch(() => ({})),
    );
    if (!parsed.success) return c.json({ error: 'Invalid request body' }, 400);

    const proposal = await computeProposedAssociation(
      { pgUserId, budgetId, receiptId, draftRules: parsed.data.draft },
      options,
    );
    if (!proposal) return c.json({ error: 'Receipt not found' }, 404);
    return c.json({ proposal });
  },
);

// POST /api/budgets/:budgetId/receipts/:receiptId/confirm-association - COMMIT the
// itemized split (slice 3b). Posts one transaction per mapped Item toward its
// chosen event, turns tracking ON for every involved Item (D4), and is rejected
// (400) until every real product line is mapped. The server recomputes the
// proposal authoritatively; the body carries only the user's per-bucket event
// overrides. Re-confirming reverses then reposts (idempotent). 404 when the
// receipt is not accessible. Balance movement is slice 3c.
receiptsApp.post(
  '/budgets/:budgetId/receipts/:receiptId{[0-9a-fA-F-]{36}}/confirm-association',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId') as string;
    const options = getRepositoryOptions(c);

    const parsed = ConfirmAssociationRequestSchema.safeParse(
      await c.req.json().catch(() => ({})),
    );
    if (!parsed.success) return c.json({ error: 'Invalid request body' }, 400);

    const result = await confirmAssociation(
      { pgUserId, budgetId, receiptId, overrides: parsed.data.events },
      options,
    );
    if (!result) return c.json({ error: 'Receipt not found' }, 404);
    if (result.status === 'rejected') {
      return c.json(
        {
          error: 'This receipt cannot be confirmed yet',
          reason: result.reason,
        },
        400,
      );
    }
    // Durable sync rule (E8): confirming the itemized split says this
    // merchant routes per product (mixed basket) - a merchant SKIP verdict.
    // Non-fatal; never fails the confirm.
    await recordMerchantSkipFromItemize(
      { pgUserId, budgetId },
      receiptId,
      options,
    );
    return c.json(result.response);
  },
);

// GET image/thumbnail - streamed through the backend (auth + RLS; no CSP
// change, no signed URLs). Cacheable: the object content is immutable.
function makeImageStreamHandler(variant: 'image' | 'thumbnail') {
  return async (c: {
    req: {
      param: (key: string) => string;
      query: (key: string) => string | undefined;
    };
    get: (key: 'pgUserId') => string;
    json: (body: unknown, status: 404) => Response;
    body: (
      data: Uint8Array,
      status: 200,
      headers: Record<string, string>,
    ) => Response;
  }) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId');
    const receiptRepository = createReceiptRepository();

    const receipt = await receiptRepository.findById(
      pgUserId,
      budgetId,
      receiptId,
    );
    // Presence only from the row; the PATH is DERIVED from the authorized
    // (budgetId, receiptId), never the stored image_path string. A backup
    // restore can inject a foreign path (receipts/{victimBudget}/...); deriving
    // means we can only ever read this receipt's own object.
    const has = variant === 'image' ? receipt?.img : receipt?.thumb;
    if (!receipt || !has) return c.json({ error: 'Image not found' }, 404);

    // A long receipt stores each captured photo as its own object; the image
    // variant serves any 1-based segment up to the stored count (segment 1 is
    // the canonical image_path). Thumbnails exist only for segment 1. The
    // segment path is DERIVED from the count too, so it can only ever address
    // this receipt's own objects (same guarantee as the primary above).
    const path =
      variant === 'image'
        ? receiptSegmentObjectPath(
            budgetId,
            receiptId,
            receipt.segs,
            c.req.query('segment'),
          )
        : receiptImagePaths(budgetId, receiptId).thumbnailPath;
    try {
      const buffer = await downloadReceiptImage(path);
      return c.body(new Uint8Array(buffer), 200, {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, max-age=86400, immutable',
      });
    } catch {
      // Plan 7.11: missing object renders as a placeholder client-side
      return c.json({ error: 'Image unavailable' }, 404);
    }
  };
}

receiptsApp.get(
  '/budgets/:budgetId/receipts/:receiptId/image',
  requireBudgetAccess('view'),
  makeImageStreamHandler('image'),
);
receiptsApp.get(
  '/budgets/:budgetId/receipts/:receiptId/thumbnail',
  requireBudgetAccess('view'),
  makeImageStreamHandler('thumbnail'),
);

// PATCH /api/budgets/:budgetId/receipts/:receiptId - edit parsed fields
receiptsApp.patch(
  '/budgets/:budgetId/receipts/:receiptId',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateReceiptSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId') as string;
    const body = c.req.valid('json');
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    try {
      const current = await receiptRepository.findById(
        pgUserId,
        budgetId,
        receiptId,
      );
      if (!current) return c.json({ error: 'Receipt not found' }, 404);

      // Deterministic recompute when identity fields change (plan 7.4):
      // merchant_normalized + fingerprint, never an AI re-parse.
      const merchant =
        body.mer !== undefined ? body.mer : (current.mer ?? null);
      const dateStr =
        body.dt !== undefined
          ? body.dt
          : current.dt
            ? new Date(current.dt).toISOString().split('T')[0]
            : null;
      const total = body.tot !== undefined ? body.tot : (current.tot ?? null);
      const merN = merchant ? normalizeMerchantString(merchant) : null;
      const fp = computeReceiptFingerprint(merN, dateStr, total);

      const updated = await receiptRepository.updateReceiptFields(
        pgUserId,
        budgetId,
        receiptId,
        { ...body, merN, fp },
        body.ver,
      );
      if (!updated) return c.json({ error: 'Receipt not found' }, 404);

      // Parse-quality telemetry (plan section 8): which fields the user
      // corrected at review. This is the eval dataset for prompt/model
      // upgrades and the auto-attach threshold's evidence base.
      const changedFields = (
        ['mer', 'dt', 'sub', 'tax', 'tip', 'tot', 'cur'] as const
      ).filter((field) => body[field] !== undefined);
      if (changedFields.length > 0) {
        console.log(
          '[receipt.telemetry] correction_diff',
          JSON.stringify({
            fields: changedFields,
            parseModel: current.model,
            parseConfidence: current.conf,
            correlationId: options.correlationId,
          }),
        );
      }
      return c.json({ receipt: updated });
    } catch (error) {
      if (isVersionConflictError(error)) throw error;
      console.error('[Receipts] Update failed:', error);
      return c.json({ error: 'Failed to update receipt' }, 500);
    }
  },
);

// PUT /api/budgets/:budgetId/receipts/:receiptId/lines - line-items editor save
receiptsApp.put(
  '/budgets/:budgetId/receipts/:receiptId/lines',
  requireBudgetAccess('edit'),
  jsonValidator(ReplaceLinesSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId') as string;
    const { lines, ver, nameToken } = c.req.valid('json');
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    try {
      const updated = await receiptRepository.replaceLineItems(
        pgUserId,
        budgetId,
        receiptId,
        lines,
        ver,
        nameToken,
      );
      if (!updated) return c.json({ error: 'Receipt not found' }, 404);
      return c.json({ receipt: updated });
    } catch (error) {
      if (isVersionConflictError(error)) throw error;
      console.error('[Receipts] Line replace failed:', error);
      return c.json({ error: 'Failed to update line items' }, 500);
    }
  },
);

/**
 * The front-of-package photograph a scan carries, as BYTES (barcode identity
 * C.5, R11/R13).
 *
 * NEVER A PATH. `productPhotoPaths` derives the object path from the
 * PostgreSQL user id and the trade item, and neither of those is a value a
 * client holds: `pgUserId` never leaves the server, and a client that could
 * name an object path could name somebody else's. So the wire carries the
 * photograph and the handler derives where it goes, which is why `photo` and
 * `photoSrc` are omitted from the request below rather than merely ignored.
 *
 * The base64 cap is `UploadReceiptSchema`'s, for its reason: the security
 * middleware refuses a request over 2MB outright, so a field guard well under
 * it answers with a message instead of a severed connection.
 */
const ScannedProductPhotoSchema = z.object({
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/heic']),
  base64: z.string().min(100).max(1_900_000),
});

/**
 * What a scan may send: the product-record contract's own fields, minus the
 * two the client cannot know, plus the photograph itself.
 *
 * Built FROM the shared fields rather than beside them, so a field added to
 * the contract arrives here without an edit, and the same `superRefine` runs:
 * a name carrying a size, a size with no unit and a fact with no provenance
 * are all refused at the boundary with a message.
 */
const RecordProductScanSchema = z
  .object(receiptProductRecordFactsFields)
  .omit({ photo: true, photoSrc: true })
  .extend({ photoData: ScannedProductPhotoSchema.optional() })
  .superRefine(refineReceiptProductRecordFacts);

// GET /api/budgets/:budgetId/receipts/product-records/:gtin - has the front of
// this package already been photographed, for this scanner (barcode identity
// C.5, R11)?
//
// THIS IS THE ASK THAT HAS TO COME BEFORE THE WRITE, and it is a separate
// request for exactly that reason: the client needs the answer while the
// camera is open and the package is in the user's hand, to decide whether to
// ask them to turn it around. A new product asks for the front photo; one
// already visible to the scanner is decode only, no flip and no second
// capture.
//
// ASKING AFTER THE WRITE WOULD ANSWER WRONGLY, which is why no design that
// folds this into the POST is available. `findPairedProductsForReceipt` and
// `findStoredPhoto` both resolve the person's row BEFORE the budget's, so once
// a second household member has recorded a decode-only scan, their own
// photo-less row outranks the budget's photographed one and a product that was
// known reads as new. The order of the two requests is the guarantee.
//
// WHAT "ALREADY VISIBLE" MEANS HERE, precisely: a front-of-package photograph
// is stored and readable by this caller, from their own record row or from
// their shared budget's, the person's first. A record with no photograph is
// NOT visible in this sense, and that is deliberate: the flip exists only to
// obtain that photograph, so a trade item somebody recorded without one (B8,
// where a photo is the price of contributing and never a condition of using)
// is still worth asking about. `findStoredPhoto` is the authority for both
// this answer and the storage decision that follows, so the two cannot drift.
//
// Edit-gated, matching the repository read's own embedded check: the only use
// of this answer is deciding whether to write bytes on a scan, and a member who
// may not record a scan is told nothing.
receiptsApp.get(
  '/budgets/:budgetId/receipts/product-records/:gtin{[0-9]+}',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const gtin = c.req.param('gtin');
    const pgUserId = c.get('pgUserId') as string;
    const productRecords = createReceiptProductRecordRepository(
      getRepositoryOptions(c),
    );

    try {
      const stored = await productRecords.findStoredPhoto(
        pgUserId,
        budgetId,
        gtin,
      );
      // The path itself is never returned. The client's whole question is
      // whether to ask for a photograph, and an object path it cannot fetch is
      // a private address handed out for nothing.
      return c.json({ photographed: stored !== null });
    } catch (error) {
      console.error('[Receipts] Product photo lookup failed:', error);
      return c.json({ error: 'Failed to look up the product' }, 500);
    }
  },
);

/**
 * The ONE object a product-photo request may read, or null (C.6, narrowed to
 * the thumbnail in C.7).
 *
 * `findStoredPhoto` decides WHETHER this caller may see the photograph. This
 * decides WHICH bytes that permission names, and they are separate questions
 * on purpose. `photo_object_path` is a string in a row, and the receipt image
 * stream above already documents why a stored path is not a path this app will
 * fetch: a restored backup can carry one pointing anywhere in the bucket.
 *
 * THERE THE FIX IS TO DERIVE THE PATH OUTRIGHT, AND HERE THAT IS NOT
 * AVAILABLE. The object lives under the PHOTOGRAPHER'S prefix (B6), and a
 * household member inheriting a photograph does not know whose - that is the
 * whole point of inheriting it. So the stored path is CHECKED AGAINST C.2's
 * OWN DERIVER rather than against a second copy of the convention:
 * `productPhotoPaths` builds the path this very trade item would have under
 * the CALLER'S prefix, and the only difference the stored one is allowed is
 * whose user id sits in the middle. Another tree, another trade item, a
 * traversal, an empty segment or a deeper key all refuse, and the caller is
 * told exactly what a caller with no photograph is told.
 *
 * WHAT COMES BACK IS THE THUMBNAIL, and that is C.7's correction. C.2 writes
 * BOTH objects on every capture - `{gtin}.jpg` at up to 2000px and
 * `{gtin}_thumb.jpg` at 320px - and the only thing that renders one is R17's
 * small leading row thumbnail, so serving the full-size image downloaded a
 * 2000px JPEG per product every time a receipt was opened. The thumbnail's
 * address is DERIVED from the validated one through the same deriver, so it is
 * as unnameable by a caller as the full-size path is: the checks above run
 * against the stored value first, and only a stored path that passed every one
 * of them is allowed to name its own sibling.
 *
 * Exported for the test that drives it against a real Postgres row rather than
 * a stub, alongside `rankStoredLineScanHints`.
 */
const PRODUCT_PHOTO_OWNER_SEGMENT =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function authorizedProductThumbnailPath(
  pgUserId: string,
  gtin: string,
  storedPath: string,
): string | null {
  const derived = productPhotoPaths(pgUserId, gtin).imagePath.split('/');
  const stored = storedPath.split('/');
  if (stored.length !== derived.length) return null;
  // The same tree, and the same trade item's object within it. Only the owner
  // segment may differ, and only into another user id.
  if (stored[0] !== derived[0]) return null;
  if (stored[2] !== derived[2]) return null;
  const owner = stored[1] ?? '';
  if (!PRODUCT_PHOTO_OWNER_SEGMENT.test(owner)) return null;
  // The sibling of the object that passed, through C.2's deriver rather than
  // by editing the string: the owner is the segment just validated and the
  // trade item is the one the caller asked about.
  return productPhotoPaths(owner, gtin).thumbnailPath;
}

// GET /api/budgets/:budgetId/receipts/product-photos/:gtin - the BYTES of the
// front-of-package photograph held for this trade item (C.6; R17, R13, B6).
//
// THE THUMBNAIL, NOT THE FULL-SIZE IMAGE (C.7). C.2 files both on every
// capture and the only thing that renders either is R17's small leading row
// thumbnail, so serving the 2000px original meant a receipt with eight scanned
// products downloading eight full-size JPEGs to draw eight 40px squares. The
// address is still derived and still unnameable by a caller: see
// `authorizedProductThumbnailPath`, which validates the STORED path exactly as
// before and only then names its sibling.
//
// THE AUTHORIZATION IS THE WHOLE ROUTE, because the object path embeds the
// PHOTOGRAPHER's user id and B6 has a household member inherit their budget's
// photograph: this serves an object under another person's prefix on the
// strength of budget membership. `findStoredPhoto` returning non-null for this
// caller IS "this caller may see this photograph", precedence and all - the
// same predicate the ask before a capture uses, reused rather than restated,
// so the two can never come to different answers about one photograph.
//
// NULL MEANS 404 AND NOTHING ELSE IS SAID: not the path, not whether the object
// exists, not whether somebody else has one. A missing object answers the same
// way, so "gone" and "never yours" are one answer.
//
// NO PATH COMES FROM THE CALLER. The trade item is the key, and the address is
// derived from it and from the person the middleware authenticated. A client
// that could name an object path could name somebody else's.
//
// GATED ON VIEW, while the predicate underneath requires EDIT: nothing is
// loosened by that (the SQL is what answers, and it demands edit or owner), and
// it means a member who may not see this photograph is refused the way a
// stranger to the photograph is - 404, revealing nothing - instead of a 403
// that reports the route exists and names the reason. NOTE the consequence,
// which is the predicate's and not this route's to change: a `view` member of a
// shared budget gets no product thumbnails today.
//
// NOT RATE LIMITED, matching the two image streams above and unlike the scan
// write beside it: the limit in this file is on the requests that write BYTES,
// and reading an immutable object the caller is already authorized for is the
// same class of request as reading a receipt image.
receiptsApp.get(
  '/budgets/:budgetId/receipts/product-photos/:gtin{[0-9]+}',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const gtin = c.req.param('gtin');
    const pgUserId = c.get('pgUserId') as string;
    const productRecords = createReceiptProductRecordRepository(
      getRepositoryOptions(c),
    );

    let path: string | null;
    try {
      const stored = await productRecords.findStoredPhoto(
        pgUserId,
        budgetId,
        gtin,
      );
      path =
        stored === null
          ? null
          : authorizedProductThumbnailPath(pgUserId, gtin, stored.path);
    } catch (error) {
      console.error('[Receipts] Product photo lookup failed:', error);
      return c.json({ error: 'Failed to look up the product' }, 500);
    }
    if (path === null) return c.json({ error: 'Photo not found' }, 404);

    try {
      const buffer = await downloadReceiptImage(path);
      // Always JPEG: C.2 normalizes every capture to one before it stores it,
      // and re-encodes the thumbnail from that same normalized image.
      // Cacheable for the same reason the receipt image is - the object at this
      // address never changes, because a second capture of the same package by
      // the same person is refused rather than stored.
      // A thumbnail that is not there answers 404 like any other missing
      // object: C.2 uploads the pair before the record write, so a row holding
      // a path is a row whose thumbnail was filed, and a fallback to the
      // full-size image would quietly restore the download this route just
      // stopped making.
      return c.body(new Uint8Array(buffer), 200, {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, max-age=86400, immutable',
      });
    } catch {
      return c.json({ error: 'Photo not found' }, 404);
    }
  },
);

/**
 * Read the front of the package a scan just filed, and decide the pairing
 * (barcode identity C.7; requirement R12, locked decision B11).
 *
 * WHY THIS RUNS INLINE, on a request a person is waiting on. The verdict
 * decides whether the pairing is written AT ALL, and a pairing is not a row
 * about one receipt: it resolves the same printed abbreviation on every future
 * receipt from that merchant with no scan at all (R4). Deferring the read to a
 * job would mean writing the pairing first and retracting it afterwards, which
 * is precisely the permanent wrong answer B11 exists to prevent. So the wait is
 * the requirement, and it is bounded instead of removed:
 * `FRONT_OF_PACKAGE_REQUEST_TIMEOUT_MS` caps it and the provider's retry is off,
 * and a call that does not answer inside it records the scan with no camera
 * read rather than holding the request open.
 *
 * IT IS ALSO THE RAREST REQUEST THERE IS. The caller reaches this only when
 * `storeFrontOfPackagePhoto` reports it WROTE bytes, which is the first scan of
 * a trade item nobody in the budget had photographed. A shopper resolving a
 * forty-line receipt makes forty decode-only writes and none of them arrives
 * here; a second household member scanning a package the first one photographed
 * inherits the object (B6) and does not arrive here either.
 *
 * THE LINE IS READ OFF THE RECEIPT, NEVER OFF THE PAYLOAD, for the same reason
 * `recordScan` reads the pairing key off the stored row: the printed text is
 * what the model is asked to compare the package against, and a client that
 * could supply it could supply text that agrees with anything. `getLineItems`
 * carries its own access check and is the one existing read of that text.
 *
 * NULL MEANS "NOTHING WAS DECIDED", never "the package disagrees". A line this
 * receipt does not have (the write below answers that with its own 404) and a
 * model that failed both come back null, and the scan then records exactly as
 * it did before this wiring existed. A model outage must not stop a shopper
 * recording what they scanned.
 */
async function readScannedPackageFront(args: {
  pgUserId: string;
  firebaseUid: string;
  budgetId: string;
  receiptId: string;
  lineNo: number;
  gtin: string;
  imageBase64: string;
  existing: ProductNameAndSizeFacts;
  options: RepositoryOptions;
}): Promise<FrontOfPackageAssessment | null> {
  const lines = await createReceiptRepository(args.options).getLineItems(
    args.pgUserId,
    args.budgetId,
    args.receiptId,
  );
  const line = lines.find((l) => l.line === args.lineNo);
  if (line === undefined) return null;

  const result = await readFrontOfPackage({
    pgUserId: args.pgUserId,
    firebaseUid: args.firebaseUid,
    ...(args.options.correlationId !== undefined && {
      correlationId: args.options.correlationId,
    }),
    imageBase64: args.imageBase64,
    line: { rawText: line.raw, gtin: args.gtin },
    existing: args.existing,
  });
  if (!result.ok) {
    console.warn('[Receipts] Front-of-package read failed:', result.error);
    return null;
  }
  return result.assessment;
}

/**
 * What a person is told when the photograph and the line disagree (B11).
 *
 * The scan is NOT recorded, and that withholds more than B11 asks for: B11
 * withholds the PAIRING, while the record of what the trade item is would still
 * be true of the package whichever line was tapped. Splitting the two is not
 * available from here - `recordScan` writes the record and the pairing in one
 * transaction, deliberately, so that a rolled-back scan leaves neither - and
 * over-withholding is the direction that cannot write a wrong permanent answer.
 * Narrowing it means giving `recordScan` a way to write the record without the
 * pairing, which is a repository change and belongs with the repository.
 *
 * The photograph stays where it was filed. That object sits under this person's
 * own prefix, unreferenced, which is the same state C.2 documents a failed
 * record write leaving; it is deleted with the rest of their prefix on account
 * deletion (R15), and the next scan of the same package overwrites it at the
 * same derived path.
 *
 * 409 rather than 200, because the client's success path says "Barcode attached
 * to this line" and nothing was attached. A conflict is never retried by the
 * client and its message reaches the user intact, so the person holding the
 * package is told what to check.
 */
const WITHHELD_BINDING_MESSAGE =
  'That package does not look like the product on this line. ' +
  'Check the line, then scan it again.';

// POST /api/budgets/:budgetId/receipts/:receiptId/lines/:lineNo/product-record
// - a barcode scanned on this line (barcode identity R2/R4/R5, B1-B5).
//
// Records what the trade item IS and, when the receipt named a merchant and
// the line prints a usable label, that this merchant's shorthand MEANS it - so
// a later receipt from the same store resolves the line with no second scan.
//
// EDIT-GATED, and that is the whole of R5's route half: a `view` member of a
// shared budget gets 403 here from the middleware, before the handler runs.
// The repository carries the same check inside every statement it issues,
// because a route gate is one layer and a revoked permission can move between
// the gate and the write.
//
// The body is the shared product-record contract (`ReceiptProductRecordFacts`),
// so a name carrying a size, a size with no unit, a fact with no provenance and
// a GTIN whose check digit does not hold are all refused at the boundary with a
// message rather than at a constraint with a constraint name.
//
// THE PHOTOGRAPH ARRIVES AS BYTES AND THE HANDLER FILES IT (C.5, R11/R13).
// `storeFrontOfPackagePhoto` is asked on EVERY scan, not only the ones
// carrying a photograph, because it is also what makes a household member
// INHERIT one (B6): it answers with the stored path when this barcode already
// has a photograph the caller can see, so the second member's record points at
// the object the first member's camera produced instead of asking them to
// photograph a package that has already been photographed. With nothing stored
// and nothing in hand it answers null, and the record is written with its photo
// columns untouched (B8).
//
// STORE, THEN RECORD, which is C.2's documented order and the one that fails in
// the safer direction: a failed record write leaves an unreferenced object under
// the person's own prefix, while the reverse leaves a record pointing at a
// photograph that does not exist.
//
// AND BETWEEN THE TWO, THE PHOTOGRAPH IS READ (C.7, R12/B11). See
// `readScannedPackageFront` directly above for which scans pay for a model call
// and which do not, and `WITHHELD_BINDING_MESSAGE` for what a disagreement
// does.
receiptsApp.post(
  '/budgets/:budgetId/receipts/:receiptId{[0-9a-fA-F-]{36}}/lines/:lineNo{[0-9]+}/product-record',
  requireBudgetAccess('edit'),
  jsonValidator(RecordProductScanSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const lineNo = Number(c.req.param('lineNo'));
    const pgUserId = c.get('pgUserId') as string;
    const user = c.get('user') as DecodedIdToken;
    const { photoData, ...facts } = c.req.valid('json');
    const options = getRepositoryOptions(c);
    const productRecords = createReceiptProductRecordRepository(options);

    try {
      // The limit is on the requests that WRITE BYTES, not on scanning. A
      // decode-only scan stays as unmetered as A.5 left it, because a shopper
      // resolving a long receipt makes one of these per line and the cost of
      // that is a row; the photograph is the resource worth bounding, and it
      // is bounded with the receipt upload's own numbers rather than a new
      // convention invented here.
      if (photoData) {
        const rate = await checkRateLimit(
          `receipt-product-photo:${pgUserId}`,
          RATE_LIMITS.RECEIPT_UPLOAD,
        );
        if (!rate.allowed) {
          return c.json(
            {
              error:
                'Too many product photos today. Please try again tomorrow.',
            },
            429,
          );
        }
      }

      const stored = await storeFrontOfPackagePhoto({
        pgUserId,
        budgetId,
        gtin: facts.gtin,
        rawUpload: photoData
          ? Buffer.from(photoData.base64, 'base64')
          : undefined,
        options,
      });

      // ONE MODEL CALL, ON THE ONE SCAN THAT FILED A PHOTOGRAPH (R12).
      // `uploaded` is true only when THIS call wrote the object, so the read is
      // paid for exactly once per trade item per owner - never on a decode-only
      // scan, and never on the household member who inherited the photograph,
      // whose bytes (if the client sent any) were discarded rather than stored.
      // The scan's OWN payload goes in as `existing`, which is what makes an
      // agreeing verdict leave a typed name typed: a field the camera did not
      // read comes back out carrying the value and provenance it went in with.
      const assessment =
        photoData && stored?.uploaded === true
          ? await readScannedPackageFront({
              pgUserId,
              firebaseUid: user.uid,
              budgetId,
              receiptId,
              lineNo,
              gtin: facts.gtin,
              imageBase64: photoData.base64,
              existing: productNameAndSizeOf(facts),
              options,
            })
          : null;
      if (assessment?.binding === 'withheld') {
        return c.json(
          { error: WITHHELD_BINDING_MESSAGE, binding: 'withheld' },
          409,
        );
      }

      const record = await productRecords.recordScan(
        pgUserId,
        budgetId,
        { receiptId, lineNo },
        {
          ...facts,
          ...(assessment !== null && assessment.facts),
          ...(stored !== null && {
            photo: stored.photo,
            photoSrc: stored.photoSrc,
          }),
        },
      );
      if (!record) return c.json({ error: 'Receipt line not found' }, 404);
      // THE PHOTOGRAPH'S ADDRESS IS NOT PART OF THE ANSWER HERE EITHER (C.7).
      // Under B6 the path this write just stored names ANOTHER member of the
      // household, so returning the record unfiltered handed one person's
      // PostgreSQL id to another - the exact value the sibling read below strips
      // and the ask above refuses to say. See `withoutPhotoObjectPath`.
      return c.json({ record: withoutPhotoObjectPath(record) });
    } catch (error) {
      console.error('[Receipts] Product scan failed:', error);
      return c.json({ error: 'Failed to record the scanned product' }, 500);
    }
  },
);

/**
 * The record as a CLIENT may see it: everything the read resolved, minus the
 * photograph's ADDRESS (C.6, applied to the write in C.7).
 *
 * `photo_object_path` is `products/{pgUserId}/{gtin}.jpg`, so it names the
 * PHOTOGRAPHER - and under B6 that is frequently somebody else in the
 * household. The receipt's product-record read handed it to every member of the
 * budget while its sibling withheld the same value on the grounds that "an
 * object path it cannot fetch is a private address handed out for nothing".
 * Both could not be right, and the sibling was.
 *
 * BOTH ANSWERS THAT CARRY A RECORD GO THROUGH HERE. C.6 applied it to the read
 * and left the scan WRITE returning `{ record }` unfiltered, which leaked the
 * same value through the busier of the two routes: the write is what a household
 * member's scan calls, and the record it returns is the one that just inherited
 * the other member's path. A test asserts on each route's RESPONSE BODY, not on
 * what the repository was asked, because asserting on the call arguments is
 * exactly what let the write's leak survive C.6.
 *
 * `photoSrc` STAYS, and it is what a client acts on: a record carrying one has
 * a photograph, and the client fetches it BY TRADE ITEM from the photo route
 * above - the same way it fetches a receipt image by receipt id, and never from
 * a location the server named. Nothing on the wire is a bucket path any more.
 */
function withoutPhotoObjectPath(
  rec: ReceiptProductRecord,
): Omit<ReceiptProductRecord, 'photo'> {
  const { photo: _address, ...forTheClient } = rec;
  return forTheClient;
}

// GET /api/budgets/:budgetId/receipts/:receiptId/product-records - the trade
// item each line of this receipt already resolves to, with NO second scan (R4).
//
// This is the payoff of the pairing at the five chains in six that print no
// barcode: the key is (merchant, printed abbreviation), so a receipt parsed
// today resolves from scans made on earlier receipts. Read-gated, because
// seeing what a line IS is a read; recording it is the POST above.
//
// A line that has never been paired is simply absent from the answer, which is
// what lets the client tell a known product from one still worth scanning.
//
// THE PHOTOGRAPH'S ADDRESS IS NOT PART OF THE ANSWER (C.6). See
// `withoutPhotoObjectPath`.
receiptsApp.get(
  '/budgets/:budgetId/receipts/:receiptId{[0-9a-fA-F-]{36}}/product-records',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId') as string;
    const productRecords = createReceiptProductRecordRepository(
      getRepositoryOptions(c),
    );

    try {
      const byLine = await productRecords.findPairedProductsForReceipt(
        pgUserId,
        budgetId,
        receiptId,
      );
      return c.json({
        products: [...byLine].map(([line, rec]) => ({
          line,
          rec: withoutPhotoObjectPath(rec),
        })),
      });
    } catch (error) {
      console.error('[Receipts] Product resolution failed:', error);
      return c.json({ error: 'Failed to resolve products' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/receipts/:receiptId/mark-reviewed - the review
// page's Save on a receipt with nothing to correct: the user looked at the
// parse and it was right. Clears needs_review WITHOUT marking user_corrected
// (a confirmed-correct parse stays eligible for community contribution).
// Saves that DO change something clear the flag in their own mutations.
receiptsApp.post(
  '/budgets/:budgetId/receipts/:receiptId{[0-9a-fA-F-]{36}}/mark-reviewed',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId') as string;
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    try {
      const updated = await receiptRepository.markReviewed(
        pgUserId,
        budgetId,
        receiptId,
      );
      if (!updated) return c.json({ error: 'Receipt not found' }, 404);
      return c.json({ receipt: updated });
    } catch (error) {
      console.error('[Receipts] Mark reviewed failed:', error);
      return c.json({ error: 'Failed to mark the receipt reviewed' }, 500);
    }
  },
);

// PUT /api/budgets/:budgetId/receipts/:receiptId/adjusts - mark this receipt
// as a refund/credit for the original it adjusts, or unlink (Plan 5, R1/R5).
receiptsApp.put(
  '/budgets/:budgetId/receipts/:receiptId/adjusts',
  requireBudgetAccess('edit'),
  jsonValidator(SetReceiptAdjustsSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId') as string;
    const { adj, ver } = c.req.valid('json');
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    try {
      const updated = await receiptRepository.setReceiptAdjustsTarget(
        pgUserId,
        budgetId,
        receiptId,
        adj,
        ver,
      );
      if (!updated) return c.json({ error: 'Receipt not found' }, 404);
      return c.json({ receipt: updated });
    } catch (error) {
      if (isVersionConflictError(error)) throw error;
      if (isReceiptAdjustLinkError(error)) {
        return c.json({ error: error.message }, 400);
      }
      console.error('[Receipts] Adjust link failed:', error);
      return c.json({ error: 'Failed to link the refund' }, 500);
    }
  },
);

// GET /api/budgets/:budgetId/receipts/:receiptId/refund-suggestion - the
// deterministic matcher's proposed original for this (unlinked) refund, or
// null. R5/R7: a proposal only; applying it is the user's confirmed PUT
// .../adjusts. Edit-gated because the action it offers needs edit access.
receiptsApp.get(
  '/budgets/:budgetId/receipts/:receiptId/refund-suggestion',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId') as string;
    const { detectRefundProposalForReceipt } = await import(
      '../services/receipt-refund-detect.service'
    );
    const suggestion = await detectRefundProposalForReceipt(
      pgUserId,
      budgetId,
      receiptId,
    );
    return c.json({ suggestion });
  },
);

// POST /api/budgets/:budgetId/receipts/:receiptId/retry-parse - F -> P
receiptsApp.post(
  '/budgets/:budgetId/receipts/:receiptId/retry-parse',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId') as string;
    const user = c.get('user') as DecodedIdToken;
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    // Each retry is 1-2 model calls, so cap the spend loop per day; the
    // shared scan-cost gate bounds dollar spend. The failed row RELEASED its
    // scan slot ('F'), so flipping it back to 'P' re-reserves one on the
    // SCANNER's ledger: for a free scanner both lifetime caps (D1/D3) gate
    // the flip atomically below - otherwise failed attempts could be
    // converted into successful scans past the caps.
    const rate = await checkRateLimit(
      `receipt-retry:${pgUserId}`,
      RATE_LIMITS.RECEIPT_RETRY_PARSE,
    );
    if (!rate.allowed) {
      return c.json(
        { error: 'Too many retries today. Please try again tomorrow.' },
        429,
      );
    }
    // The scanner whose ledger row this flip re-reserves is the receipt's
    // creator, not always the caller (shared budgets); a restored receipt
    // (no scanner) has no ledger row and needs no count guard.
    const target = await receiptRepository.findById(
      pgUserId,
      budgetId,
      receiptId,
    );
    if (!target) {
      return c.json(
        { error: 'Receipt is not in a failed state or was not found' },
        409,
      );
    }
    const freeGuard = target.scannedBy
      ? await scannerFreeGuard(target.scannedBy)
      : undefined;
    // Retries spend tokens too: same scan-cost gate as uploads
    const budgetError = await receiptScanCostGate(pgUserId);
    if (budgetError) return c.json({ error: budgetError }, 429);

    const receipt = await receiptRepository.resetForRetry(
      pgUserId,
      budgetId,
      receiptId,
      freeGuard,
    );
    if (!receipt) {
      // Nothing matched: either the atomic cap guard refused (free scanner
      // at a lifetime cap -> the shared 429 the mobile router converts to
      // the paywall) or the receipt is no longer in a failed state.
      if (freeGuard) {
        const capBody = await freeCapRefusalBody(receiptRepository, freeGuard);
        if (capBody) return c.json(capBody, 429);
      }
      return c.json(
        { error: 'Receipt is not in a failed state or was not found' },
        409,
      );
    }
    if (!receipt.img) {
      await receiptRepository.failParse(
        pgUserId,
        budgetId,
        receiptId,
        'Image unavailable',
      );
      return c.json({ error: 'Image unavailable for this receipt' }, 409);
    }

    // A retried batch receipt carries its batch id so it stays in the
    // bounded queue and updates the batch counter; a normal receipt has
    // no batch and runs immediately (interactive priority).
    enqueueReceiptParse({
      receiptId,
      budgetId,
      pgUserId,
      firebaseUid: user.uid,
      correlationId: options.correlationId,
      imagePath: receiptImagePaths(budgetId, receipt.id).imagePath,
      imageSha256: receipt.sha ?? null,
      ...(receipt.pdf && { pdfPath: receiptPdfPath(budgetId, receiptId) }),
      additionalImagePaths: receiptSegmentPaths(
        budgetId,
        receiptId,
        receipt.segs ?? 1,
      ).slice(1),
      ...(receipt.batch && { uploadBatchId: receipt.batch }),
    });
    return c.json({ receipt });
  },
);

// POST /receipts/:receiptId/keep - triage "Keep" for a held near-duplicate:
// H -> P + re-parse. The post-parse fingerprint re-decides duplicate_of, so
// a kept receipt that is genuinely distinct files cleanly. Keeping spends
// AI, so it is gated like a scan.
receiptsApp.post(
  '/budgets/:budgetId/receipts/:receiptId/keep',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId') as string;
    const user = c.get('user') as DecodedIdToken;
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    // Keeping a held near-duplicate re-parses it (spends tokens), bounded by
    // the batch rate limit + the scan-cost gate. A held row consumed NO
    // allowance at upload (its guard was skipped), so this H -> P flip is the
    // moment it costs a scan AND an attempt on the SCANNER's ledger: for a
    // free scanner both lifetime caps (D1/D3) gate the flip atomically below,
    // otherwise held duplicates would be a cap-free stockpile convertible
    // into unlimited parses.
    const rate = await checkRateLimit(
      `receipt-batch-upload:${pgUserId}`,
      RATE_LIMITS.RECEIPT_BATCH_UPLOAD,
    );
    if (!rate.allowed) {
      return c.json(
        { error: 'Too many scans today. Please try again tomorrow.' },
        429,
      );
    }
    // The scanner (receipt creator) owns the ledger row this flip reserves;
    // not always the caller on a shared budget.
    const target = await receiptRepository.findById(
      pgUserId,
      budgetId,
      receiptId,
    );
    if (!target) {
      return c.json({ error: 'Receipt is not held or was not found' }, 409);
    }
    const freeGuard = target.scannedBy
      ? await scannerFreeGuard(target.scannedBy)
      : undefined;
    const budgetError = await receiptScanCostGate(pgUserId);
    if (budgetError) return c.json({ error: budgetError }, 429);

    const receipt = await receiptRepository.keepHeldReceipt(
      pgUserId,
      budgetId,
      receiptId,
      freeGuard,
    );
    if (!receipt) {
      // Nothing matched: either the atomic cap guard refused (free scanner
      // at a lifetime cap -> the shared 429 the mobile router converts to
      // the paywall) or the receipt is no longer held.
      if (freeGuard) {
        const capBody = await freeCapRefusalBody(receiptRepository, freeGuard);
        if (capBody) return c.json(capBody, 429);
      }
      return c.json({ error: 'Receipt is not held or was not found' }, 409);
    }
    if (!receipt.img) {
      await receiptRepository.failParse(
        pgUserId,
        budgetId,
        receiptId,
        'Image unavailable',
      );
      return c.json({ error: 'Image unavailable for this receipt' }, 409);
    }

    enqueueReceiptParse({
      receiptId,
      budgetId,
      pgUserId,
      firebaseUid: user.uid,
      correlationId: options.correlationId,
      imagePath: receiptImagePaths(budgetId, receipt.id).imagePath,
      imageSha256: receipt.sha ?? null,
      ...(receipt.pdf && { pdfPath: receiptPdfPath(budgetId, receiptId) }),
      additionalImagePaths: receiptSegmentPaths(
        budgetId,
        receiptId,
        receipt.segs ?? 1,
      ).slice(1),
      ...(receipt.batch && { uploadBatchId: receipt.batch }),
    });

    if (receipt.batch) {
      const counts = await receiptRepository.countBatchStatuses(
        pgUserId,
        budgetId,
        receipt.batch,
      );
      await receiptRepository
        .publishBatchEvent(
          'progress',
          pgUserId,
          budgetId,
          receipt.batch,
          counts,
        )
        .catch(() => undefined);
    }
    return c.json({ receipt });
  },
);

// DELETE /api/budgets/:budgetId/receipts/:receiptId
receiptsApp.delete(
  '/budgets/:budgetId/receipts/:receiptId',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId') as string;
    const verParam = c.req.query('ver');
    // keepTransactions=true keeps the receipt's posted budget transactions as
    // standalone records (balance untouched); default reverses them.
    const keepTransactions = c.req.query('keepTransactions') === 'true';
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    try {
      const result = await receiptRepository.delete(
        pgUserId,
        budgetId,
        receiptId,
        verParam ? Number(verParam) : undefined,
        { keepTransactions },
      );
      if (!result) return c.json({ error: 'Receipt not found' }, 404);
      // Post-commit, best-effort; orphan sweep is the backstop
      scheduleReceiptImageCleanup(result.imagePaths);
      return c.json({ success: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('undo the resolve first')) {
        return c.json({ error: message }, 409);
      }
      if (message.includes('version')) {
        return c.json({ error: message }, 409);
      }
      console.error('[Receipts] Delete failed:', error);
      return c.json({ error: 'Failed to delete receipt' }, 500);
    }
  },
);

// ============================================================================
// Phase 3: suggestions, attach/detach, settlement reconciliation (7.3/7.7)
// ============================================================================

const AttachReceiptSchema = z.object({
  schId: z.string().uuid(),
  pos: z.number().int(),
  // Annotation only. Record-mode posting ('R') retired in Step 3b: actuals now
  // post the itemized way, on user confirm (receipt-association.service).
  mode: z.literal('A'),
  histId: z.string().uuid().optional(),
  txHash: z.string().max(16).optional(),
  ver: z.number().int().positive().optional(),
  /** Telemetry: where the attach came from (7.3 tuning signals). */
  source: z.enum(['suggestion', 'auto', 'manual', 'override']).optional(),
  stage: z.enum(['transaction', 'merchant', 'matcher']).optional(),
});

const DetachReceiptSchema = z.object({
  ver: z.number().int().positive().optional(),
  /** True when undoing an auto-link (threshold tuning signal). */
  wasAutoAttach: z.boolean().optional(),
});

const ReconcileCheckSchema = z.object({
  transactions: z
    .array(
      z.object({
        hash: z.string().min(8).max(16),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        description: z.string().max(500),
        amount: z.number().int(),
        accountId: z.string().uuid().optional(),
      }),
    )
    .max(2000),
});

const ReconcileApplySchema = z.object({
  bank: z.object({
    hash: z.string().min(8).max(16),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    description: z.string().max(500),
    amount: z.number().int(),
  }),
});

const ReconcileDismissSchema = z.object({
  bankHash: z.string().min(8).max(16),
});

// GET suggestions for a parsed receipt (7.3 stages 1-3)
receiptsApp.get(
  '/budgets/:budgetId/receipts/:receiptId/suggestions',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId');
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    const receipt = await receiptRepository.findById(
      pgUserId,
      budgetId,
      receiptId,
    );
    if (!receipt) return c.json({ error: 'Receipt not found' }, 404);

    const { computeReceiptSuggestions } = await import(
      '../services/receipt-suggest.service'
    );
    const result = await computeReceiptSuggestions(
      pgUserId,
      budgetId,
      receipt,
      options.correlationId,
    );
    if (result.suggestions.length > 0) {
      recordReceiptMatchEvent({
        event: 'suggestion_shown',
        stage: result.suggestions[0].stage,
        correlationId: options.correlationId,
      });
    } else {
      recordReceiptMatchEvent({
        event: 'no_match',
        correlationId: options.correlationId,
      });
    }
    return c.json(result);
  },
);

// POST attach (Link). TOCTOU-safe; Record mode generates the transaction.
receiptsApp.post(
  '/budgets/:budgetId/receipts/:receiptId/attach',
  requireBudgetAccess('edit'),
  jsonValidator(AttachReceiptSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId');
    const body = c.req.valid('json');
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    try {
      const receipt = await receiptRepository.attachReceipt(
        pgUserId,
        budgetId,
        receiptId,
        {
          schId: body.schId,
          pos: body.pos,
          mode: body.mode,
          histId: body.histId,
          txHash: body.txHash,
        },
        body.ver,
      );
      if (!receipt) return c.json({ error: 'Receipt not found' }, 404);
      recordReceiptMatchEvent({
        event:
          body.source === 'auto'
            ? 'auto_attached'
            : body.source === 'override'
              ? 'suggestion_overridden'
              : 'suggestion_accepted',
        stage: body.stage,
        correlationId: options.correlationId,
      });
      // Durable sync rule (E8): this attach says the receipt's merchant
      // routes to the schedule's flow. Non-fatal; never fails the attach.
      await recordMerchantRuleFromAttach(
        { pgUserId, budgetId },
        receiptId,
        body.schId,
        options,
      );
      return c.json({ receipt });
    } catch (error) {
      if (isVersionConflictError(error)) throw error;
      const message = error instanceof Error ? error.message : '';
      // D8 exclusivity: the receipt is already in the budget via itemized
      // postings, so it cannot ALSO be bank-matched. A business-rule conflict, not
      // a server fault - return a clear 409 the UI can show (this is the state a
      // stale suggestion can race into; a fresh load no longer offers the Link).
      if (message.includes('cannot also be bank-matched')) {
        return c.json(
          {
            error:
              "This receipt is already in your budget, so it can't also be matched to a bank transaction.",
          },
          409,
        );
      }
      if (
        message.includes('no longer exists') ||
        message.includes('already linked') ||
        message.includes('parsed total')
      ) {
        return c.json({ error: message }, 409);
      }
      console.error('[Receipts] Attach failed:', error);
      return c.json({ error: 'Failed to link receipt' }, 500);
    }
  },
);

// POST detach (Unlink). Record mode removes the generated transaction.
receiptsApp.post(
  '/budgets/:budgetId/receipts/:receiptId/detach',
  requireBudgetAccess('edit'),
  jsonValidator(DetachReceiptSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId');
    const body = c.req.valid('json');
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    try {
      const result = await receiptRepository.detachReceipt(
        pgUserId,
        budgetId,
        receiptId,
        body.ver,
      );
      if (!result) return c.json({ error: 'Receipt not found' }, 404);
      if (body.wasAutoAttach) {
        recordReceiptMatchEvent({
          event: 'auto_attach_undone',
          correlationId: options.correlationId,
        });
      }
      return c.json(result);
    } catch (error) {
      if (isVersionConflictError(error)) throw error;
      const message = error instanceof Error ? error.message : '';
      if (message.includes('undo the resolve first')) {
        return c.json({ error: message }, 409);
      }
      console.error('[Receipts] Detach failed:', error);
      return c.json({ error: 'Failed to unlink receipt' }, 500);
    }
  },
);

// POST accept the "Always match {merchant} to {flow}?" offer (D10)
receiptsApp.post(
  '/budgets/:budgetId/receipts/:receiptId/accept-bnk-offer',
  requireBudgetAccess('edit'),
  jsonValidator(z.object({ flowId: z.string().uuid() })),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId');
    const { flowId } = c.req.valid('json');
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    const receipt = await receiptRepository.findById(
      pgUserId,
      budgetId,
      receiptId,
    );
    if (!receipt?.mer) return c.json({ error: 'Receipt not found' }, 404);

    const { createFlowRepository } = await import(
      '../repositories/flow.repository'
    );
    const updated = await createFlowRepository(options).update(
      pgUserId,
      flowId,
      { bnk: receipt.mer },
    );
    if (!updated) return c.json({ error: 'Flow not found' }, 404);
    return c.json({ success: true, flowId, bnk: receipt.mer });
  },
);

// GET receipts attached at an event / history row (reciprocal visibility)
receiptsApp.get(
  '/budgets/:budgetId/receipts-for-attachment',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const schId = c.req.query('schId');
    const posParam = c.req.query('pos');
    const histId = c.req.query('histId');
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    const receipts = await receiptRepository.listForAttachment(
      pgUserId,
      budgetId,
      {
        ...(schId && { schId }),
        ...(posParam !== undefined && { pos: Number(posParam) }),
        ...(histId && { histId }),
      },
    );
    return c.json({ receipts });
  },
);

// GET count for ScheduleDeleteConfirmDialog ("N receipts will be unlinked")
receiptsApp.get(
  '/budgets/:budgetId/receipts-count-for-schedules',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const idsParam = c.req.query('scheduleIds') ?? '';
    const scheduleIds = idsParam.split(',').filter(Boolean);
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);
    const count = await receiptRepository.countAttachedToSchedules(
      pgUserId,
      budgetId,
      scheduleIds,
    );
    return c.json({ count });
  },
);

// POST reconcile-check: detection during the existing match pipeline (7.7)
receiptsApp.post(
  '/budgets/:budgetId/receipts/reconcile-check',
  requireBudgetAccess('edit'),
  jsonValidator(ReconcileCheckSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const { transactions } = c.req.valid('json');
    const { detectSettlementCandidates } = await import(
      '../services/receipt-reconcile.service'
    );
    const candidates = await detectSettlementCandidates(
      pgUserId,
      budgetId,
      transactions,
    );
    return c.json({ candidates });
  },
);

// POST reconcile apply ("It's the Same Purchase")
receiptsApp.post(
  '/budgets/:budgetId/receipts/:receiptId/reconcile',
  requireBudgetAccess('edit'),
  jsonValidator(ReconcileApplySchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId');
    const { bank } = c.req.valid('json');
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);

    try {
      const receipt = await receiptRepository.applySettlement(
        pgUserId,
        budgetId,
        receiptId,
        bank,
      );
      if (!receipt) return c.json({ error: 'Receipt not found' }, 404);
      return c.json({ receipt });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (
        message.includes('not a recorded') ||
        message.includes('undo the resolve') ||
        message.includes('already on file') ||
        message.includes('no longer exists') ||
        message.includes('not found')
      ) {
        return c.json({ error: message }, 409);
      }
      console.error('[Receipts] Reconcile apply failed:', error);
      return c.json({ error: 'Failed to reconcile receipt' }, 500);
    }
  },
);

// POST reconcile dismiss ("Keep Both")
receiptsApp.post(
  '/budgets/:budgetId/receipts/:receiptId/reconcile-dismiss',
  requireBudgetAccess('edit'),
  jsonValidator(ReconcileDismissSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const receiptId = c.req.param('receiptId');
    const pgUserId = c.get('pgUserId');
    const { bankHash } = c.req.valid('json');
    const options = getRepositoryOptions(c);
    const receiptRepository = createReceiptRepository(options);
    const receipt = await receiptRepository.dismissSettlement(
      pgUserId,
      budgetId,
      receiptId,
      bankHash,
    );
    if (!receipt) return c.json({ error: 'Receipt not found' }, 404);
    return c.json({ receipt });
  },
);

// ============================================================================
// Phase 4: year-end tax report (7.10) + Top-products Reports card (sec. 8)
// ============================================================================

async function loadTaxReport(c: {
  req: {
    param: (k: string) => string;
    query: (k: string) => string | undefined;
  };
  get: (k: 'pgUserId') => string;
}) {
  const budgetId = c.req.param('budgetId');
  const pgUserId = c.get('pgUserId');
  const yearParam = Number(c.req.query('year'));
  const year =
    Number.isInteger(yearParam) && yearParam >= 2000 && yearParam <= 2100
      ? yearParam
      : new Date().getUTCFullYear();
  const { buildTaxReport } = await import(
    '../services/receipt-tax-report.service'
  );
  return {
    budgetId,
    pgUserId,
    year,
    report: await buildTaxReport(pgUserId, budgetId, year),
  };
}

/** Daily rate limit shared by the report endpoints. The tax report is FREE for
 * everyone (no premium gate): it runs no AI, it just aggregates the deductible
 * line items the user already flagged. The rate limit only protects the
 * on-demand PDF/ZIP generation from abuse. Returns the 429 error to use, or
 * null to pass. */
async function taxReportGate(
  pgUserId: string,
): Promise<{ error: string; status: 429 } | null> {
  const limit = await checkRateLimit(
    `receipt-tax-report:${pgUserId}`,
    RATE_LIMITS.RECEIPT_TAX_REPORT,
  );
  if (!limit.allowed)
    return { error: 'Too many report requests today', status: 429 };
  return null;
}

receiptsApp.get(
  '/budgets/:budgetId/receipts/tax-report',
  requireBudgetAccess('view'),
  async (c) => {
    const gate = await taxReportGate(c.get('pgUserId'));
    if (gate) return c.json({ error: gate.error }, gate.status);
    const { report } = await loadTaxReport(c);
    return c.json({ report });
  },
);

receiptsApp.get(
  '/budgets/:budgetId/receipts/tax-report.csv',
  requireBudgetAccess('view'),
  async (c) => {
    const gate = await taxReportGate(c.get('pgUserId'));
    if (gate) return c.json({ error: gate.error }, gate.status);
    const { report, year } = await loadTaxReport(c);
    const { taxReportToCsv } = await import(
      '../services/receipt-tax-report.service'
    );
    return c.body(taxReportToCsv(report), 200, {
      'Content-Type': 'text/csv',
      'Content-Disposition': `attachment; filename="tax-report-${year}.csv"`,
    });
  },
);

receiptsApp.get(
  '/budgets/:budgetId/receipts/tax-report.pdf',
  requireBudgetAccess('view'),
  async (c) => {
    const gate = await taxReportGate(c.get('pgUserId'));
    if (gate) return c.json({ error: gate.error }, gate.status);
    const { report, year, budgetId, pgUserId } = await loadTaxReport(c);
    const includeImages = c.req.query('images') === '1';
    const receiptRepository = createReceiptRepository(getRepositoryOptions(c));
    const { taxReportToPdf } = await import(
      '../services/receipt-tax-report.service'
    );
    const pdf = await taxReportToPdf(report, {
      includeImages,
      loadThumbnail: async (receiptId) => {
        const receipt = await receiptRepository.findById(
          pgUserId,
          budgetId,
          receiptId,
        );
        if (!receipt?.thumb) return null;
        try {
          return await downloadReceiptImage(receipt.thumb);
        } catch {
          return null;
        }
      },
    });
    return c.body(new Uint8Array(pdf), 200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="tax-report-${year}.pdf"`,
    });
  },
);

receiptsApp.get(
  '/budgets/:budgetId/receipts/tax-report-images.zip',
  requireBudgetAccess('view'),
  async (c) => {
    const gate = await taxReportGate(c.get('pgUserId'));
    if (gate) return c.json({ error: gate.error }, gate.status);
    // Tighter cap than the shared gate: the zip ships full images
    // (potentially a whole year), the costliest export to build and serve
    const zipRate = await checkRateLimit(
      `receipt-images-zip:${c.get('pgUserId')}`,
      RATE_LIMITS.RECEIPT_IMAGES_ZIP,
    );
    if (!zipRate.allowed) {
      return c.json({ error: 'Too many image exports today' }, 429);
    }
    const { report, year, budgetId, pgUserId } = await loadTaxReport(c);
    const receiptRepository = createReceiptRepository(getRepositoryOptions(c));
    const { taxReportImagesZip } = await import(
      '../services/receipt-tax-report.service'
    );
    const zip = await taxReportImagesZip(
      report,
      budgetId,
      async (receiptId) => {
        const receipt = await receiptRepository.findById(
          pgUserId,
          budgetId,
          receiptId,
        );
        return receipt?.img ?? null;
      },
    );
    return c.body(new Uint8Array(zip), 200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="tax-report-images-${year}.zip"`,
    });
  },
);

// Receipt reports (reports rebuild): Overview, Spending, Price History, and
// Stores & Savings, all computed at query time from the budget's eligible
// receipts (refunds and pending duplicates excluded). Free for everyone
// (Plan 2 decision 10 stands: analytics are not the conversion surface).
// Read-only - no AI, no writes, no rate limit needed.
receiptsApp.get(
  '/budgets/:budgetId/receipts/reports/overview',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    return c.json(await buildOverviewReport(pgUserId, budgetId));
  },
);

receiptsApp.get(
  '/budgets/:budgetId/receipts/reports/spending',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    return c.json(await buildSpendingReport(pgUserId, budgetId));
  },
);

receiptsApp.get(
  '/budgets/:budgetId/receipts/reports/prices',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    // Search over the full product set (the list itself is capped server
    // side); bounded so a hostile query cannot balloon the filter work.
    const q = (c.req.query('q') ?? '').slice(0, 100) || null;
    return c.json(
      await buildPricesReport(pgUserId, budgetId, undefined, undefined, q),
    );
  },
);

/** Decode a URL-encoded path param, returning null on a malformed percent-escape
 * (e.g. a bare `%`), so callers answer 400 instead of letting the URIError
 * bubble up to a 500. */
function safeDecodeParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

// Per-product price detail (the Price History drill-down): the purchase
// series on the product's dominant price basis, per-store medians, size
// history, and (for an eligible sharer with a matching area cell) the weekly
// community band. `:product` is the URL-encoded product_canonical.
receiptsApp.get(
  '/budgets/:budgetId/receipts/reports/prices/:product',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const product = safeDecodeParam(c.req.param('product'));
    if (product === null) return c.json({ error: 'Invalid product' }, 400);
    // Optional receipt-name variant filter (the nested product list).
    const nameFilter = c.req.query('name') ?? null;
    if (nameFilter !== null && nameFilter.length > 200) {
      return c.json({ error: 'Invalid name filter' }, 400);
    }
    const detail = await buildPriceDetailReport(
      pgUserId,
      budgetId,
      product,
      nameFilter,
    );
    if (!detail) return c.json({ error: 'No data for this product yet' }, 404);
    return c.json(detail);
  },
);

// Stores & Savings: per-product store comparison over the trailing year with
// an honest switch-savings estimate; area medians appear only for an
// eligible sharer (the decision-8 data-for-data gate, enforced in the
// service as data visibility, never a 403).
receiptsApp.get(
  '/budgets/:budgetId/receipts/reports/stores',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    return c.json(await buildStoresReport(pgUserId, budgetId));
  },
);

/** Parse the optional `?geo=` selector value; anything not N/S/C/P is
 * ignored so the report falls back to its finest-published default. */
function parseGeoLevel(
  value: string | undefined,
): CommunityGeoLevel | undefined {
  return value === 'N' || value === 'S' || value === 'C' || value === 'P'
    ? value
    : undefined;
}

// Area Prices: the community report. Every taxonomy product with published,
// k-anonymized prices in the viewer's area, browsable by geo level, with
// the area's price change over the published window. The decision-8
// data-for-data gate is enforced in the service (status ladder, never 403).
receiptsApp.get(
  '/budgets/:budgetId/receipts/reports/area',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const geo = parseGeoLevel(c.req.query('geo'));
    return c.json(await buildAreaReport(pgUserId, budgetId, undefined, geo));
  },
);

// Weekly area series for one product (the Area Prices chart).
receiptsApp.get(
  '/budgets/:budgetId/receipts/reports/area/series/:product',
  requireBudgetAccess('view'),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const product = safeDecodeParam(c.req.param('product'));
    if (product === null) return c.json({ error: 'Invalid product' }, 400);
    const geo = parseGeoLevel(c.req.query('geo'));
    const series = await buildAreaSeries(
      pgUserId,
      budgetId,
      product,
      undefined,
      geo,
    );
    if (!series) {
      return c.json({ error: 'No area data for this product yet' }, 404);
    }
    return c.json(series);
  },
);

// Sync job status (S4): where the async build stands and, when ready, the
// assembled proposal (validated model output + deterministic E6 amounts),
// served from the residue-hash cache with no AI call. Computed at query
// time. Read-only. PREMIUM (v2 pricing D5, product-mappings/suggest gate
// order): building/syncing from receipts is the premium feature; free
// members keep scanning and every report. The mobile sync button pre-checks
// isPremium and upsells instead of calling this, so a free 403 here only
// catches a stale client.
receiptsApp.get(
  '/budgets/:budgetId/receipts/sync',
  requireBudgetAccess('view'),
  requirePremium,
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    return c.json(
      await getReceiptSyncStatus(pgUserId, budgetId, getRepositoryOptions(c)),
    );
  },
);

// Sync job trigger (S4): start the async build. Follows the parse-queue
// pattern - the route returns 202 immediately; progress and completion
// arrive over `receipt-sync` SSE. Single-flight per budget ACROSS instances
// (the durable migration-128 claim: a second POST anywhere joins the running
// job, never double-pays). Order: edit access -> premium (D5) -> daily rate
// limit (bounds retry loops; the old read-only proposal route had none) ->
// pre-spend credit gate (the blocked state pairs with "Add 500 AI Credits",
// D8). Only a genuinely new residue reaches the model (E8): zero residue
// and repeat inputs complete with no AI call and no credits drawn.
receiptsApp.post(
  '/budgets/:budgetId/receipts/sync',
  requireBudgetAccess('edit'),
  requirePremium,
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const rate = await checkRateLimit(
      `receipt-sync:${pgUserId}`,
      RATE_LIMITS.RECEIPT_SYNC_BUILD,
    );
    if (!rate.allowed) {
      return c.json(
        { error: 'Too many sync requests today. Try again tomorrow.' },
        429,
      );
    }
    const budgetError = await receiptSyncCostGate(pgUserId);
    if (budgetError) {
      return c.json({ error: budgetError }, 429);
    }
    const result = await triggerReceiptSync(
      pgUserId,
      budgetId,
      getRepositoryOptions(c),
    );
    return c.json(
      { state: 'running' as const, alreadyRunning: !result.started },
      202,
    );
  },
);

// Sync apply (S5): the confirmed Build review becomes structure AND history
// (E5/E7). The server applies ONLY what the cached validated build for the
// echoed residue hash proposed: confirmed flows are created at their
// proposed cadence (tracking ON, schedule backdated up to 3 events),
// confirmed verdicts become durable rules (E8), and fully past periods with
// receipts post itemized actuals through the association engine and resolve
// into History (balance-inert). Structure writes run in ONE transaction
// under the budget lock; the backfill composes the engine's own
// transactional commits and a re-apply completes idempotently. PREMIUM
// (D5), same gate order as the sync trigger. No AI call and no rate limit:
// applying a reviewed proposal costs nothing.
receiptsApp.post(
  '/budgets/:budgetId/receipts/sync/apply',
  requireBudgetAccess('edit'),
  requirePremium,
  jsonValidator(ApplyReceiptSyncProposalRequestSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');
    try {
      const result = await applyReceiptSyncProposal(
        pgUserId,
        budgetId,
        validated,
        getRepositoryOptions(c),
      );
      return c.json(result);
    } catch (error) {
      if (isReceiptProposalApplyError(error)) {
        return c.json({ error: error.message }, error.statusCode);
      }
      // Repository resource limits (categories/flows/accounts, 250 each)
      // surface as 429, the same mapping the entity routes use.
      if (error instanceof Error && error.message.includes('limit reached')) {
        return c.json({ error: error.message }, 429);
      }
      console.error('Error applying receipt sync proposal:', error);
      return c.json({ error: 'Failed to apply the sync proposal' }, 500);
    }
  },
);

// Year + Month in Receipts (Plan 2, Phase 2.0c): shareable recaps generated ON
// DEMAND from the user's own eligible line items (no scheduled per-user batch,
// no cache table - the client caches the rendered result). Free for everyone
// (Plan 2 decision 10: recaps are the viral, shareable acquisition artifact);
// the real tier is passed only for telemetry. Read-only - no AI, no writes, no
// rate limit. `:year` is YYYY, `:month` is YYYY-MM; both reject malformed keys
// so a recap is never built for garbage.
const RECAP_YEAR_RE = /^\d{4}$/;
const RECAP_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

receiptsApp.get(
  '/budgets/:budgetId/receipts/reports/recap/year/:year',
  requireBudgetAccess('view'),
  async (c) => {
    const year = c.req.param('year');
    if (!RECAP_YEAR_RE.test(year)) {
      return c.json({ error: 'Invalid year' }, 400);
    }
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const status =
      await createSubscriptionService().getSubscriptionStatus(pgUserId);
    const recap = await buildReceiptRecap(
      pgUserId,
      budgetId,
      'year',
      year,
      status.isPremium ? 'premium' : 'free',
    );
    return c.json(recap);
  },
);

receiptsApp.get(
  '/budgets/:budgetId/receipts/reports/recap/month/:month',
  requireBudgetAccess('view'),
  async (c) => {
    const month = c.req.param('month');
    if (!RECAP_MONTH_RE.test(month)) {
      return c.json({ error: 'Invalid month' }, 400);
    }
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const status =
      await createSubscriptionService().getSubscriptionStatus(pgUserId);
    const recap = await buildReceiptRecap(
      pgUserId,
      budgetId,
      'month',
      month,
      status.isPremium ? 'premium' : 'free',
    );
    return c.json(recap);
  },
);

/** Publish reaper-flipped rows to budget members (system context). */
async function publishReaperUpdates(
  receiptRepository: ReturnType<typeof createReceiptRepository>,
  budgetId: string,
  rows: Parameters<
    ReturnType<typeof createReceiptRepository>['rowsToSummaries']
  >[0],
): Promise<void> {
  void receiptRepository.publishSystemReceiptUpdates(budgetId, rows);
}

export default receiptsApp;
