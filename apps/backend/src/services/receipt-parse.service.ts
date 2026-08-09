/**
 * Receipt vision parse worker (receipt plan 1, section 7.1 steps 3-5).
 *
 * Runs AFTER the receipt row and image are persisted (D8: the row is
 * already 'P'; this worker only ever transitions it to 'C' or 'F').
 * One vision call per receipt through the existing tracked provider
 * (Gemini 3.5 Flash, hard constraint 2.4); on a low-confidence or
 * non-reconciling first pass, ONE same-model retry with a stricter prompt
 * (no cross-model escalation exists). Output is Zod-validated regardless
 * of the structured-output mode. Never throws: every failure path lands
 * the row in 'F' with a user-visible, retryable error (7.11).
 *
 * Gemini specifics (vision inlineData, structured-output responseSchema)
 * verified against live docs 2026-06-12; the provider layer already
 * implements both.
 */

import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import {
  RECEIPT_SCAN_AI_ENDPOINT,
  MONTHLY_AI_BUDGET_CENTS,
} from '../lib/config/ai-pricing.config';
import { createReceiptRepository } from '../repositories/receipt.repository';
import type { RepositoryOptions } from '../repositories/base.repository';
import { normalizeMerchantString } from './compare-budget.deterministic';
import {
  normalizeReceiptParseOutput,
  receiptParseResultSchema,
  receiptParseJsonSchema,
  validateParseResult,
  isUnreadableParse,
  UNREADABLE_RECEIPT_MESSAGE,
  computeReceiptFingerprint,
  taxonomyPromptBlock,
  type ReceiptParseResult,
} from './receipt-parse.schema';
import {
  PRODUCT_TAXONOMY_VERSION,
  normalizeCanonicalProduct,
} from '@my-eb-app/shared';
import { downloadReceiptImage } from './receipt-image.service';
import { scheduleReceiptImageCleanup } from './receipt-storage.service';
import { isParseStubEnabled, getStubParseResult } from './receipt-parse.stub';
import { recordBatchProgress } from './receipt-batch.coordinator';
import type { AIMessage, ReasoningLevel } from '../lib/ai-providers';

/**
 * Cap on internal reasoning tokens per parse call (thinking bills at the
 * output rate). Receipt extraction is deterministic work: the golden
 * suite measured 450-3,300 thinking tokens on all 12 receipts in normal
 * runs, but one stochastic spike hit 62,912 (~57 cents at the $9/MTok
 * flash rate the feature was routed to at the time, ~19% of a user's
 * monthly AI budget). 8192 gives ~2.5x headroom over the highest
 * observed useful thinking. At the current gemini-3.5-flash-lite routing
 * ($2.50/MTok output) the cap bounds the worst-case scan at roughly
 * 2.6 cents; measured cost is ~0.7 cents median (benchmark figures in
 * docs/implementation/receipt-scan-failure-and-cost.md). Validated
 * against the golden suite.
 */
export const RECEIPT_PARSE_THINKING_BUDGET = 8192;
export const RECEIPT_PARSE_REASONING_LEVEL: ReasoningLevel = 'medium';
export const RECEIPT_PARSE_TEMPERATURE = 0.2;

export interface ReceiptParseJob {
  receiptId: string;
  budgetId: string;
  pgUserId: string;
  firebaseUid: string;
  correlationId?: string;
  imagePath: string;
  imageSha256: string | null;
  /** Provided on first parse (upload already has the bytes); retry
   * downloads from Storage instead. */
  imageBase64?: string;
  /** Additional overlapping photos of the SAME long receipt (in order),
   * merged into one parse. Retry derives paths from the segment count. */
  additionalImagesBase64?: string[];
  additionalImagePaths?: string[];
  /** Electronic receipt: the parse source is an original PDF document. The
   * worker sends it to Gemini as a document (lossless native-text extraction).
   * pdfBase64 is provided on the first parse; retry downloads pdfPath. */
  pdfBase64?: string;
  pdfPath?: string;
  /** 'distinct' marks additionalImages as sequential, NON-overlapping pages
   * (the oversized-PDF rasterization fallback) rather than overlapping
   * long-receipt photos. Defaults to overlapping. */
  pageMode?: 'overlap' | 'distinct';
  /** Pre-computed by the upload route's pre-parse dedup check. */
  phashDuplicate?: boolean;
  /** Plan 3: set when this parse belongs to a bulk-backfill batch. The
   * worker then emits throttled batch progress on settle instead of a
   * per-entity event (suppressed by the repository). */
  uploadBatchId?: string;
}

/**
 * What the parse worker feeds the model: a single image, overlapping
 * long-receipt photos, distinct rasterized PDF pages (the oversized-PDF
 * fallback), or a PDF document parsed natively.
 */
export type ParseSource =
  | {
      kind: 'image';
      imageBase64: string;
      additionalImagesBase64?: string[];
      /** true for the oversized-PDF fallback: pages are distinct, not overlapping. */
      distinctPages?: boolean;
    }
  | { kind: 'pdf'; pdfBase64: string };

export function buildParseMessages(
  strict: boolean,
  source: ParseSource,
): AIMessage[] {
  const extraImages =
    source.kind === 'image' ? (source.additionalImagesBase64 ?? []) : [];
  const multiImage = extraImages.length > 0;
  const distinctPages =
    source.kind === 'image' && source.distinctPages === true;

  const system = [
    'You extract structured data from retail receipts (a photo, a scanned image, or a PDF document).',
    'Return ONLY the JSON object described by the schema. Rules:',
    '- All money fields are integer CENTS (e.g. $3.48 -> 348), never decimals of dollars.',
    '- rawText is the line EXACTLY as printed. name is the human-readable product name you derive from it: expand receipt shorthand into full words with normal capitalization (e.g. "GV 2% MLK GAL" -> "Great Value 2% Milk, 1 Gallon", "KLX FCL TISS 4X" -> "Kleenex Facial Tissue, 4 Pack") and drop UPC/PLU digits, taxability codes, and prices. Never echo the printed abbreviation as the name; when you cannot tell what a line is, set name null.',
    `- canonicalProduct MUST be one of this taxonomy (or "other"): ${taxonomyPromptBlock()}`,
    '- Reduction lines (a discount, coupon, rebate, return or returned item, store credit, account or subscription credit, or a proration such as an unused-time credit): anything that REDUCES the amount owed. Set isDiscount true and totalPriceCents to the positive magnitude of the reduction. A normal purchased item is never a reduction, even a cheap one.',
    '- taxabilityCode: the printed per-line tax code (T = taxable, F = not), null when the receipt prints none.',
    '- Store geography: read the PRINTED store address; normalize city/state/postal; storeCountry is ISO 3166-1 alpha-2; null anything not printed. An emailed or online-order receipt often prints NO store address - leave all store geography null in that case.',
    '- receiptDate is the purchase date printed on the receipt as YYYY-MM-DD, null when unreadable.',
    '- tipCents only when a tip line is PRINTED (restaurants); null otherwise.',
    '- confidence is your overall 0..1 read quality across all fields.',
    multiImage && !distinctPages
      ? `- The ${extraImages.length + 1} images are sequential, OVERLAPPING photos of ONE long receipt, ordered top to bottom. Merge them into a single receipt: a line that appears in two consecutive photos is the SAME line and must appear exactly once in your output; take subtotal/tax/tip/total from the final photo.`
      : '',
    multiImage && distinctPages
      ? `- The ${extraImages.length + 1} images are sequential, NON-overlapping pages of ONE receipt, in order. Concatenate them: every line from every page appears exactly once (do NOT treat repeated-looking lines across pages as duplicates), and take subtotal/tax/tip/total from the LAST page.`
      : '',
    strict
      ? 'STRICT MODE: the previous attempt failed arithmetic checks. Re-read digit by digit; line items net of discounts MUST sum to the subtotal, and subtotal + tax (+ tip) MUST equal the total. Prefer leaving a field null over guessing.'
      : 'Line items net of discounts should sum to the subtotal, and subtotal + tax (+ tip) should equal the total.',
  ]
    .filter(Boolean)
    .join('\n');

  if (source.kind === 'pdf') {
    return [
      { role: 'system', content: system },
      {
        role: 'user',
        content: 'Extract this receipt from the attached PDF document.',
        fileBase64: source.pdfBase64,
        fileMimeType: 'application/pdf',
      },
    ];
  }

  const unit = distinctPages ? 'Page' : 'Photo';
  return [
    { role: 'system', content: system },
    {
      role: 'user',
      content: multiImage
        ? `Extract this receipt. ${unit} 1 of the receipt:`
        : 'Extract this receipt.',
      imageBase64: source.imageBase64,
      imageMimeType: 'image/jpeg',
    },
    ...extraImages.map(
      (segment, index): AIMessage => ({
        role: 'user',
        content: distinctPages
          ? `Page ${index + 2} of the same receipt:`
          : `Photo ${index + 2} of the same receipt (overlaps the previous photo):`,
        imageBase64: segment,
        imageMimeType: 'image/jpeg',
      }),
    ),
  ];
}

/** Prompt seam for the golden-receipt eval harness
 * (scripts/testing/receipt-golden): the EXACT production prompt, non-strict
 * variant, so the eval measures what users get. */
export function buildParseMessagesForEval(
  imageBase64: string,
  additionalImagesBase64: string[] = [],
): AIMessage[] {
  return buildParseMessages(false, {
    kind: 'image',
    imageBase64,
    additionalImagesBase64,
  });
}

/** PDF variant of the eval seam (plan 4 section 12.2): the EXACT production
 * document prompt for an electronic-receipt PDF, so the golden suite measures
 * the same document path users get rather than an image rasterization. */
export function buildPdfParseMessagesForEval(pdfBase64: string): AIMessage[] {
  return buildParseMessages(false, { kind: 'pdf', pdfBase64 });
}

/**
 * Resolve the parse source for a job: an inline PDF document, a PDF downloaded
 * from storage on retry, inline image bytes, or images downloaded from their
 * paths (long-receipt segments or distinct rasterized PDF pages). The download
 * function is injected so this is unit-testable without Storage.
 */
export async function resolveParseSource(
  job: ReceiptParseJob,
  download: (path: string) => Promise<Buffer>,
): Promise<ParseSource> {
  if (job.pdfBase64 || job.pdfPath) {
    const pdfBase64 =
      job.pdfBase64 ?? (await download(job.pdfPath!)).toString('base64');
    return { kind: 'pdf', pdfBase64 };
  }
  const imageBase64 =
    job.imageBase64 ?? (await download(job.imagePath)).toString('base64');
  const additionalImagesBase64 =
    job.additionalImagesBase64 ??
    (await Promise.all(
      (job.additionalImagePaths ?? []).map(async (path) =>
        (await download(path)).toString('base64'),
      ),
    ));
  return {
    kind: 'image',
    imageBase64,
    additionalImagesBase64,
    distinctPages: job.pageMode === 'distinct',
  };
}

async function callParseModel(
  job: ReceiptParseJob,
  source: ParseSource,
  strict: boolean,
  options: RepositoryOptions,
): Promise<
  | { result: ReceiptParseResult; model: string }
  | { error: string; retryable: boolean }
> {
  if (isParseStubEnabled()) {
    const stub = await getStubParseResult(job.imageSha256);
    // Failure sentinel flows through the same { error } contract as a real model
    // failure, so the F-state path is exercised end to end. Deterministic
    // fixtures never retry.
    if ('fail' in stub) return { error: stub.fail, retryable: false };
    return { result: stub, model: 'stub-parse' };
  }

  const trackedProvider = createTrackedAIProvider(options);

  // Separate the AI call from output handling so we know whether we were BILLED.
  // A throw here is a network / service failure that billed nothing - the ONLY
  // failure worth a second (paid) attempt.
  let response: Awaited<ReturnType<typeof trackedProvider.getCompletion>>;
  try {
    response = await trackedProvider.getCompletion(
      job.pgUserId,
      RECEIPT_SCAN_AI_ENDPOINT,
      buildParseMessages(strict, source),
      RECEIPT_PARSE_REASONING_LEVEL,
      RECEIPT_PARSE_TEMPERATURE,
      job.correlationId,
      receiptParseJsonSchema as Record<string, unknown>,
      // Scans draw the shared monthly AI budget, so publish the ai-quota meter
      // event to keep the menu budget bar live as a scan completes.
      { firebaseUid: job.firebaseUid, limitCents: MONTHLY_AI_BUDGET_CENTS },
      RECEIPT_PARSE_THINKING_BUDGET,
    );
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : 'AI call failed',
      retryable: true,
    };
  }

  // The call was BILLED. A failure reading its output will not improve on a
  // second PAID attempt (the model read the receipt and simply could not produce
  // a usable result), so it is not retryable.
  try {
    const parsed = receiptParseResultSchema.safeParse(
      normalizeReceiptParseOutput(JSON.parse(response.content)),
    );
    if (!parsed.success) {
      await trackedProvider.updateUsageError(
        response.requestId,
        `Parse output failed validation: ${parsed.error.issues[0]?.message}`,
      );
      return { error: 'Model output failed validation', retryable: false };
    }
    return { result: parsed.data, model: response.model };
  } catch {
    await trackedProvider.updateUsageError(
      response.requestId,
      'Model output was not valid JSON',
    );
    return { error: 'Model output was not valid JSON', retryable: false };
  }
}

/**
 * Run the full parse for a persisted receipt. Fire-and-forget safe: all
 * outcomes (including infrastructure errors) end in a 'C' or 'F' row;
 * a crash between upload and completion is covered by the stuck-parse
 * reaper.
 */
export async function runReceiptParse(job: ReceiptParseJob): Promise<void> {
  const options: RepositoryOptions = {
    firebaseUid: job.firebaseUid,
    correlationId: job.correlationId,
  };
  const receiptRepo = createReceiptRepository(options);

  // Backfill batches are in the excessive SSE tier: this row's settle emits
  // throttled batch progress, never a per-entity event. Best-effort - a
  // progress publish failure must never fail (or retry) the parse itself.
  const emitBatchProgress = async (): Promise<void> => {
    if (!job.uploadBatchId) return;
    try {
      await recordBatchProgress(
        receiptRepo,
        job.pgUserId,
        job.budgetId,
        job.uploadBatchId,
      );
    } catch (progressError) {
      console.warn(
        `[Receipt Parse] Batch progress emit failed for ${job.receiptId}:`,
        progressError instanceof Error ? progressError.message : progressError,
      );
    }
  };

  try {
    // The stub keys off the receipt sha and never reads bytes; otherwise resolve
    // the parse source (PDF document, single image, long-receipt segments, or
    // distinct rasterized pages), downloading from Storage on the retry path.
    const source: ParseSource = isParseStubEnabled()
      ? { kind: 'image', imageBase64: '' }
      : await resolveParseSource(job, downloadReceiptImage);

    // Discard a failed scan: a scan the user cannot use is never saved - the
    // receipt + image are removed and the quota slot released. One helper so
    // every failure exit behaves identically.
    const discard = async (reason: string): Promise<void> => {
      const removed = await receiptRepo.discardFailedScan(
        job.pgUserId,
        job.budgetId,
        job.receiptId,
        reason,
      );
      if (removed) scheduleReceiptImageCleanup(removed.imagePaths);
      await emitBatchProgress();
    };

    // Attempt 1.
    let attempt = await callParseModel(job, source, false, options);

    // Retry ONCE, and ONLY when attempt 1 was a zero-cost infrastructure failure
    // (a network / service error that billed nothing). A billed failure - a
    // usable parse that fails validation, or unreadable output - will not improve
    // on a second PAID attempt, so we never pay for two parses of one receipt:
    // cost stays at a single attempt's ceiling (~2.6 cents at the current
    // flash-lite routing). The stub is deterministic and never retries.
    if (!isParseStubEnabled() && 'error' in attempt && attempt.retryable) {
      attempt = await callParseModel(job, source, false, options);
    }

    // A genuine model / infrastructure failure (not an unreadable receipt): the
    // parse itself errored, so keep the row in 'F' with the error. The user sees
    // the "Scan failed" badge and can Retry Scan (interactive) or retry-failed
    // (backfill triage); 'F' also releases the scan-usage ledger, so the failed
    // read never counts against the quota. Only a SUCCESSFUL parse that yields no
    // usable receipt is discarded ("nothing saved", below).
    if ('error' in attempt) {
      await receiptRepo.failParse(
        job.pgUserId,
        job.budgetId,
        job.receiptId,
        attempt.error,
      );
      await emitBatchProgress();
      return;
    }

    const parse = attempt.result;

    // "No receipt here" (blank page, non-receipt photo): the model extracted
    // nothing usable. The parse succeeded but there is nothing to keep, so the
    // row is discarded rather than parked in review.
    if (isUnreadableParse(parse)) {
      await discard(UNREADABLE_RECEIPT_MESSAGE);
      return;
    }

    // A Completed receipt MUST carry a date + total (receipts_parsed_fields_check).
    // When the photo cut those off, the model returns a usable line-item read with
    // no date/total - it can never be filed, so discard it here instead of letting
    // the DB reject the write with a cryptic check-constraint error.
    if (parse.receiptDate == null || parse.totalCents == null) {
      await discard('Could not read the date or total from this receipt.');
      return;
    }

    const finalValidation = validateParseResult(parse);

    const merchantNormalized = parse.merchant
      ? normalizeMerchantString(parse.merchant)
      : undefined;
    const fingerprint = computeReceiptFingerprint(
      merchantNormalized,
      parse.receiptDate,
      parse.totalCents,
    );
    const fingerprintDuplicate = await receiptRepo.findFingerprintDuplicate(
      job.pgUserId,
      job.budgetId,
      fingerprint,
      job.receiptId,
    );

    // Exception-based review (7.1 step 5): anything not cleanly parsed,
    // reconciled, dated, and duplicate-free lands in review.
    const needsReview =
      !finalValidation.autoFileEligible ||
      fingerprintDuplicate !== null ||
      job.phashDuplicate === true;

    const completed = await receiptRepo.completeParse(
      job.pgUserId,
      job.budgetId,
      job.receiptId,
      {
        mer: parse.merchant ?? undefined,
        merN: merchantNormalized,
        addr: parse.storeAddressRaw ?? undefined,
        city: parse.storeCity ?? undefined,
        state: parse.storeState ?? undefined,
        postal: parse.storePostal ?? undefined,
        country: parse.storeCountry?.toUpperCase() ?? undefined,
        dt: parse.receiptDate ?? undefined,
        sub: parse.subtotalCents ?? undefined,
        tax: parse.taxCents ?? undefined,
        tip: parse.tipCents ?? undefined,
        tot: parse.totalCents ?? undefined,
        cur: parse.currency?.toUpperCase() ?? undefined,
        model: attempt.model,
        conf: parse.confidence,
        fp: fingerprint,
        review: needsReview,
        // Layer 3: record the suspected original so triage can pair them.
        dupeOf: fingerprintDuplicate ?? undefined,
      },
      parse.lineItems.map((line) => ({
        line: line.lineNo,
        raw: line.rawText,
        nm: line.name ?? undefined,
        brand: line.brand ?? undefined,
        prod: normalizeCanonicalProduct(line.canonicalProduct),
        qty: line.quantity ?? undefined,
        unit: line.unit ?? undefined,
        unitPrice: line.unitPriceCents ?? undefined,
        tot: Math.abs(line.totalPriceCents),
        disc: line.isDiscount,
        catHint: line.categoryHint ?? undefined,
        taxable:
          line.taxabilityCode === 'T'
            ? true
            : line.taxabilityCode === 'F'
              ? false
              : null,
        taxonomyVer: PRODUCT_TAXONOMY_VERSION,
      })),
    );

    if (!completed) {
      // Row vanished or already completed (reaper raced us): nothing to do.
      console.warn(
        `[Receipt Parse] Completion skipped for ${job.receiptId} (state changed underneath)`,
      );
      return;
    }

    // Reflect the C transition in the batch counter before the best-effort
    // auto-link (which never changes parse_status).
    await emitBatchProgress();

    // Lowest-price-seen push (Plan 2 2.0c, decision 5): for an eligible
    // INTERACTIVE scan (not a backfill - those would each be a "lowest price!"
    // alert for a historical receipt), check whether any line beat its prior
    // minimum and, if so, send the scanner an opt-in retention push (rate-
    // limited to ~2/month in the creator). Fire-and-forget: never blocks or
    // fails the parse.
    if (!needsReview && !job.uploadBatchId) {
      void import('./receipt-price-watch.service')
        .then(({ detectAndNotifyReceiptLow }) =>
          detectAndNotifyReceiptLow(
            job.pgUserId,
            job.budgetId,
            job.receiptId,
            job.firebaseUid,
          ),
        )
        .catch((error) => {
          console.error(
            '[Receipt Parse] Price-low detection failed (non-fatal):',
            error,
          );
        });

      // Shopping-list close-out (Phase 3, section 7.2): auto-check the items
      // this receipt matched on the budget's single active list and record
      // planned-vs-actual. Suggested + reversible, idempotent, version-stamped
      // SSE (D15). Fire-and-forget: never blocks or fails the parse; a budget
      // with no/ambiguous active list simply no-ops.
      void import('./shopping/closeout.service')
        .then(({ closeoutShoppingListForReceipt }) =>
          closeoutShoppingListForReceipt({
            pgUserId: job.pgUserId,
            budgetId: job.budgetId,
            receiptId: job.receiptId,
            firebaseUid: job.firebaseUid,
            correlationId: job.correlationId,
          }),
        )
        .catch((error) => {
          console.error(
            '[Receipt Parse] Shopping-list close-out failed (non-fatal):',
            error,
          );
        });

      // Itemized posting is now USER-CONFIRMED, not parse-time (plan D1): scanning
      // computes nothing on the ledger. The user opens the receipt and confirms a
      // proposed split (receipt-association.service `confirmAssociation`), which is
      // the only moment transactions post.
    }

    // Auto-link (7.3, user decision: ON): a clean parse with a
    // high-confidence suggestion links itself in Annotation mode; the
    // toast-undo and "new" marker are client concerns. Entry-point
    // attachments (scan-from-event pre-set schId) skip suggestion entirely.
    if (!needsReview && !completed.schId) {
      try {
        const { computeReceiptSuggestions } = await import(
          './receipt-suggest.service'
        );
        const { recordReceiptMatchEvent } = await import(
          './compare-budget.telemetry'
        );
        const { suggestions } = await computeReceiptSuggestions(
          job.pgUserId,
          job.budgetId,
          completed,
          job.correlationId,
        );
        const top = suggestions[0];
        if (top?.autoAttach) {
          await receiptRepo.attachReceipt(
            job.pgUserId,
            job.budgetId,
            job.receiptId,
            {
              schId: top.schId,
              pos: top.pos,
              mode: 'A', // auto-linking is always financially inert (7.1)
              histId: top.histId,
              txHash: top.txHash,
            },
          );
          recordReceiptMatchEvent({
            event: 'auto_attached',
            stage: top.stage,
            correlationId: job.correlationId,
          });
        }
      } catch (autoLinkError) {
        // Auto-link is best-effort: the receipt is saved either way and
        // the suggestion remains available in review/detail (7.11
        // invariant 3: receipt failures never block the receipt itself).
        console.warn(
          `[Receipt Parse] Auto-link skipped for ${job.receiptId}:`,
          autoLinkError instanceof Error
            ? autoLinkError.message
            : autoLinkError,
        );
      }
    }
  } catch (error) {
    console.error(`[Receipt Parse] Failed for ${job.receiptId}:`, error);
    try {
      await receiptRepo.failParse(
        job.pgUserId,
        job.budgetId,
        job.receiptId,
        error instanceof Error ? error.message : 'Parse failed',
      );
      await emitBatchProgress();
    } catch (failError) {
      // Reaper is the backstop for a row stuck in 'P' (7.11)
      console.error(
        `[Receipt Parse] Could not mark ${job.receiptId} failed:`,
        failError,
      );
    }
  }
}
