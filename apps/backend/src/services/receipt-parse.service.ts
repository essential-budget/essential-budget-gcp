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
import { applyRememberedNames } from './receipt-name-memory';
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
// Owner direction 2026-08-18: every flash-tier feature runs at 'high' thinking on gemini-3.7-flash. Unmeasured; the cost and accuracy effect are open until a live run records them.
// The MEDIUM history (golden floors, the 2026-08-10 3.6 evidence) was all
// measured at 'medium'; the thinking-budget cap above does not apply to a
// level-controlled model, so HIGH is uncapped here.
export const RECEIPT_PARSE_REASONING_LEVEL: ReasoningLevel = 'high';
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
    '- rawText is the line EXACTLY as printed, including any marks printed before or after the price.',
    '- A printed description too wide for the register\'s column WRAPS onto the lines beneath it, and the whole wrap is ONE item. A continuation line states no number of its own - no amount, no count, no rate and no code - because the register already printed the item\'s money on the line the description started on. Emit ONE line item for the whole wrap: put every printed line of it into rawText in printed order, and read upc, name and brand from all of them TOGETHER, because the continuation usually carries the words the first line ran out of room for, so a name taken from the first line alone is a truncation. Never emit a continuation as a line item of its own, and never give one a price of 0. A line that DOES state a number is not a continuation: a quantity or unit-price line ("2 @ 3.97", "2.34 lb @ 0.58 /lb"), a points or savings line, and any line carrying a printed amount all state how the item ABOVE them was rung up, so they attach upwards and are never joined to the line below.',
    "- upc is the product code printed on the line (UPC, EAN, GTIN or a produce PLU), transcribed EXACTLY as printed. Copy the digits; never invent, correct, complete or pad them, and set upc null when the line prints no code. Read the code BEFORE naming the line: the code identifies the product, the printed abbreviation is only a hint, so \"SBR 8OZ PN 040822346130\" is the product that code belongs to, not a guess from the letters. The leading digits of a code are the MAKER's own registered prefix, so the code names the company before any letter of the description does: place the code first, then read the letters as that company's product. Letters never overrule it. A register abbreviation is the store's own shorthand, the same few letters belong to a different company at the next store, and a well-known brand those letters happen to spell out is exactly the guess this rule exists to stop - it produces a confident, wrong product that reconciles perfectly and reaches every shopper who buys that code. When you cannot place the code, name what the line supports and leave the maker out of it rather than inventing one.",
    '- name is the human-readable product name you derive from the line: expand receipt shorthand into full words with normal capitalization (e.g. "GV 2% MLK GAL" -> "Great Value 2% Milk, 1 Gallon", "KLX FCL TISS 4X" -> "Kleenex Facial Tissue, 4 Pack"). Never let UPC/PLU digits, taxability codes, or prices into name - the digits belong in upc and nowhere else. Never echo the printed abbreviation as the name; when you cannot tell what a line is, set name null. When you did resolve the maker, the name BEGINS with it, spelled the way that maker spells it, exactly as both examples above do: brand is where the maker is filed for matching and name is the line a shopper reads back in their budget, so a name with the maker stripped out of it ("2% Milk, 1 Gallon") no longer says which product was bought. Whatever you put in brand belongs at the front of name too.',
    '- brand is the maker of the product you resolved, spelled the way the brand spells it ("Great Value", "Sabra"). Read it from the code and the printed text TOGETHER, and set brand null when neither of them tells you who made the item: an unsupported brand is a guess, and a guessed brand is worse than none.',
    `- canonicalProduct is the shopping category of the product you RESOLVED above - its name, brand and code - and never a category read off the printed abbreviation. File what the item IS, not what its shorthand letters resemble: "CHKN NDL SP" resolves to canned chicken noodle soup, so the category is "canned soup", not "chicken" (a word in the name is not what the product is). Pick the most specific entry that describes the resolved product. Pick "other" only when you did identify the product and no entry fits it. Set canonicalProduct null when you could not identify the line (name null), because a category derived from letters you could not read is a WRONG category, not a missing one. Many registers group their lines under printed SECTION HEADINGS: a word or two on a line of its own, often underlined or in a heavier weight, with the lines that follow indented beneath it until the next heading. A heading is the store's own statement of which department the item came from, so treat it as a CONSTRAINT on the category - pick the entry that fits both the product you resolved and the section it was printed under, in preference to what the abbreviation on its own suggests ("CHKN STRIPS" printed under a "PET" heading is a pet treat, not chicken). Read the nearest heading printed ABOVE the line, use only headings the receipt actually prints, and never invent the heading you would expect a store of that kind to print. Not every line has one: many receipts print no headings at all, and on a receipt that does, a line printed under none simply has no heading evidence, because a heading never carries past the section it opens. A heading is a department and nothing else: never emit one as a line item, never copy one into name or brand, and never read taxability off one, not even off a heading whose own words mention tax, because lines printed outside such a section are taxed too. It MUST be one of this taxonomy (or "other"): ${taxonomyPromptBlock()}`,
    '- quantity is HOW MANY THE REGISTER RANG UP on that line. Every purchased line has a count, so the DEFAULT is 1: a line that prints no count at all is quantity 1 with unit null. Depart from 1 only when the line itself prints something else - a stated count ("2 @ 3.97" is quantity 2, "3 TACOS 6.75" is quantity 3) or a weighed measure ("2.34 lb @ 0.58 /lb" is quantity 2.34, unit lb). In the multi-buy shape "COUNT @ N FOR PRICE" ("1 @ 2 FOR 3.00", "1 @ 10 FOR 10.00") the count is the number BEFORE the @; "N FOR PRICE" is the offer the register priced it at and is never the count, so those lines are quantity 1, and unitPriceCents is what this line actually cost, not the offer price. A size or pack descriptor printed in the description is NOT a count and never sets unit: "6M" on a paper-towel pack is a marketing equivalence (six "mega" rolls worth, two actual rolls), "4X" is a pack claim, and "8OZ" describes the package - none of them says how many you bought, so "GV PREM 6M" and "SBR 8OZ PN" are each quantity 1, unit null. unit is ONLY the unit of a measure the line actually weighed or counted out, and it is the unit the line PRINTED for that measure: a weighed line prints it as a rate (lb, kg, oz on a scale line), and a counted-out line prints it beside the count in the register\'s own spelling ("2.00 @ 1.25/EA" is quantity 2, unit EA). A count printed WITH its unit is still a counted-out measure when the count is one, so a line printing a count of 1.00 against a per-unit rate carries that unit, while a line that prints no count at all remains quantity 1 with unit null. A package size printed in the description is not a unit. Never work a count above 1 out from the product name, the package, or what you think is inside it - leave it at 1. Quantity 1 prices the package, which is exactly what the receipt said, while a guessed count becomes a unit price wrong by that factor, for every user of that product.',
    '- Reduction lines (a discount, coupon, rebate, return or returned item, store credit, account or subscription credit, or a proration such as an unused-time credit): anything that REDUCES the amount owed. Set isDiscount true and totalPriceCents to the positive magnitude of the reduction. A normal purchased item is never a reduction, even a cheap one. A savings ledger printed UNDER an item ("YOUR SAVINGS", a coupon or an employee discount listed beneath the line it applied to) is INFORMATIONAL when the amount printed for that item is already the reduced price: do not emit it as a line at all, and never subtract it again. Emit a reduction only where the register itself takes it off the basket.',
    '- isTaxable: whether sales tax was charged on the line. Registers mark this with different letters in different places (T/F, X/N/O, M, B, P and others; after the price, between the description and the price, or to the LEFT of the description, and sometimes two marks on one line), so INTERPRET the mark rather than transcribing it, and work out what the letters mean on THIS receipt from its own arithmetic: the lines you call taxed must add up to the taxable base the receipt prints, or reproduce the printed tax at a single rate. When a line prints marks BOTH before and after its price, the one AFTER the price is the tax mark and the one before it is a food / SNAP-eligibility flag (commonly F), never taxability. A receipt that prints its tax on two bases at two rates taxed BOTH of them, so lines in either base are taxed. Set isTaxable null when the receipt gives you nothing to decide it with; never infer taxability from what the product is.',
    '- printedTaxBlocks: one entry per tax line the receipt prints about ITSELF, in printed order, transcribed and never calculated. baseCents is the taxable base that line names, ratePercent is the rate it names as a percentage ("7.000 %" is 7), taxCents is the tax it charges, and each one is null when that line does not print it: "TAX 0.70" names only a tax, "STATE TAX @ 7.000 $1.26" names a rate and a tax, "T = CA TAX 8.0000% on $106.56 $8.52" names all three. A receipt that prints one tax line per jurisdiction (state, county, city) over one base gives one block each, all naming that same base. Empty array when the receipt prints no tax line at all.',
    "- merchant is the store as the receipt names ITSELF at the head of the page, transcribed as printed. Keep every word of that printed name: a format or franchise word printed as part of it belongs to it, and shortening the name to the parent chain a reader would recognize loses the very words that say WHICH kind of store it was. Never substitute a shorter or more familiar spelling of your own, and never build the name out of a slogan, a phone number, a manager line or the street address printed around it. A store, register or transaction number printed beside the name is an identifier for that one branch and never part of the name: the name has to read the same on every receipt from the chain, because it is what one store's prices are compared under.",
    '- subtotalCents is the basket total the REST OF THE RECEIPT reconciles against, so when a receipt prints more than one subtotal - one before a reduction and one after it - take the one the printed tax and the printed total were computed from, not whichever line the word is printed on first. Null when the receipt prints no subtotal at all; never compute one the paper does not show.',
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

    // The merchant, spelled the one way the whole feature spells it. Computed
    // here rather than below because it is the SCOPE of the label key the
    // memory read resolves uncoded lines by (I7): the same value that is stored
    // on the receipt and that a later correction keys against.
    const merchantNormalized = parse.merchant
      ? normalizeMerchantString(parse.merchant)
      : undefined;

    // What this BUDGET already calls these products (S7b/I.3, D2/D3, B5). A name
    // corrected on an earlier receipt replaces the model's name - found by the
    // line's printed code, or, where the register prints none, by this merchant
    // plus the label it printed (I1), which is the only identity a line has at
    // five of the six sampled chains. NOTHING else on the line moves: the memory
    // is read after validation so it cannot influence the auto-file decision,
    // and it can only substitute `name`, never `product_canonical`, `quantity`
    // or `unit` - the three fields that leave the budget.
    //
    // THE READ IS NOT BUDGET-SCOPED, AND THE WRITE IS. Since migration 135 the
    // read also returns the SCANNER'S OWN rows, from every budget they have
    // ever corrected in (B4) - which is right for what they SEE, and wrong for
    // what is stored: `completeParse` writes this name into
    // `receipt_line_items.name_normalized`, a column every member of a shared
    // budget reads and that `displayNameFor` falls back to, so persisting the
    // person's private name would hand it to the household. Only the budget's
    // OWN rows are corrections made HERE, so only those may be persisted (B5);
    // the person's own name still reaches them on every read, resolved by
    // `displayNameFor` in whatever budget they are looking at. This is the same
    // record-versus-display boundary `withoutDisplayNameEcho` holds on the
    // editor's write path, applied to the parse's.
    const rememberedNames = await receiptRepo.findRememberedProductNames(
      job.pgUserId,
      job.budgetId,
      parse.lineItems,
      merchantNormalized ?? null,
    );
    const lineItems = applyRememberedNames(
      parse.lineItems,
      rememberedNames.budgetOwned,
    );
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
      lineItems.map((line) => ({
        line: line.lineNo,
        raw: line.rawText,
        // The printed product code (D1): the identity key later slices resolve
        // names and canonical products from. Null stays null.
        upc: line.upc ?? undefined,
        nm: line.name ?? undefined,
        brand: line.brand ?? undefined,
        prod: normalizeCanonicalProduct(line.canonicalProduct),
        qty: line.quantity ?? undefined,
        unit: line.unit ?? undefined,
        unitPrice: line.unitPriceCents ?? undefined,
        tot: Math.abs(line.totalPriceCents),
        disc: line.isDiscount,
        catHint: line.categoryHint ?? undefined,
        // Taxability as the model read it from the code printed AFTER the
        // price, already checked against that printed mark (D-072). Null means
        // the line printed no tax code, or the read was contradicted.
        taxable: line.isTaxable,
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
