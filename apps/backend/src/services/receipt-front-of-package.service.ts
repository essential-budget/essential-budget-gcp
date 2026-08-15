/**
 * The front-of-package read (barcode identity milestone, slice C.1;
 * requirement R12, locked decision B11).
 *
 * ONE model call, two answers. The camera is already pointed at the package
 * front, so the call that reads the NAME and the SIZE off it is also the
 * cheapest place to ask "is this package the thing that receipt line is
 * about?". Asking twice would double the cost of every new product for an
 * answer the same pixels already contain.
 *
 * THE ASYMMETRY BETWEEN THOSE TWO ANSWERS IS THE POINT (B11), and it is the
 * one thing in this file that must not be smoothed out by a later edit:
 *
 *   - A DISAGREEMENT withholds the binding. The receipt line is not paired
 *     with this trade item, and the user is asked. That is right because the
 *     failure it guards against is real and silent: a shopper photographs the
 *     wrong box, or taps the wrong line, and a wrong pairing then resolves
 *     every future receipt from that store to the wrong product with no scan
 *     at all (R4). One bad pairing is not one bad row, it is a permanent
 *     wrong answer.
 *
 *   - An AGREEMENT raises nothing. Not one field, not ever. Agreement is the
 *     model saying its own two reads of one photograph do not contradict each
 *     other, which is a statement about the model, not about the world: D4
 *     already settled that agreement between guesses measures determinism
 *     rather than truth. So a name the parser GUESSED off a printed
 *     abbreviation stays `model_guessed` after an agreeing verdict, and a size
 *     carried over from an older record stays `remembered`. If agreement could
 *     promote a value to `camera_read`, the promoted value would become
 *     eligible to leave the budget (B10) on the strength of a model agreeing
 *     with itself, which is precisely the claim `camera_read` is supposed to
 *     exclude.
 *
 * The rule that makes that hold is small and mechanical: `assessFrontOfPackage`
 * derives every provenance from WHERE THE VALUE CAME FROM, and reads the
 * verdict exactly once, for the binding. A field the camera actually read is
 * `camera_read` whatever the verdict says; a field the camera did not read
 * keeps the value and the provenance it already had, whatever the verdict
 * says. The tests hold both directions to the same facts.
 *
 * WHAT THIS FILE DOES NOT DO. It stores nothing (C.2 stores the photo), it
 * writes no pairing (A.5's repository does), and it decides nothing about
 * WHETHER to ask for a photo (C.5). It reads a photograph and returns what
 * was read plus one binding decision, so the storage slice has a value to
 * store and the mobile slice has a question to ask.
 *
 * WHO CALLS IT (C.7). The scan write, `POST .../lines/:lineNo/product-record`
 * in `routes/receipts.ts`, on the one scan that files a photograph: the FIRST
 * one of a trade item nothing has seen. Every other scan - decode-only, or a
 * package this budget already photographed - reaches nothing here, so the
 * shopper resolving a long receipt pays for one model call per NEW product and
 * for nothing else. Until C.7 the only caller was the benchmark, which meant
 * `camera_read` could not be produced in production at all.
 *
 * The prompt, the schema and the parser are exported because the benchmark
 * (`benchmarks/ai-models/receipt-front-of-package.ts`) runs the SAME ones,
 * exactly as `receipt-parse.service.ts` and `recipe-photo-review.core.ts`
 * already do. A benchmark that built its own prompt would produce routing
 * evidence about a prompt production never sends.
 */

import { z } from 'zod';
import {
  productNameSchema,
  type ReceiptNameOrSizeProvenance,
  type ReceiptProductRecordFacts,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { toStoredProductSize } from '@my-eb-app/shared';
import type { AIMessage, ReasoningLevel } from '../lib/ai-providers';
import { MONTHLY_AI_BUDGET_CENTS } from '../lib/config/ai-pricing.config';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import type { RepositoryOptions } from '../repositories/base.repository';
import { isParseStubEnabled } from './receipt-parse.stub';

/**
 * The usage label this call is billed under, mapped to its routed model by
 * `TRACKED_AI_ENDPOINT_FEATURES` ('receipt-front-of-package' ->
 * 'receipt-front-of-package'). Declared here rather than in the pricing
 * config because nothing outside this service issues the call; the pricing
 * config's own constants exist for endpoints with several callers.
 */
export const FRONT_OF_PACKAGE_AI_ENDPOINT = 'receipt-front-of-package';

/**
 * What the model returns from one look at a package front.
 *
 * NO BOUNDS ARE DECLARED. The wire schema is sent to Gemini's
 * structured-output mode, which compiles bounds into a decoding grammar and
 * has rejected whole requests over them before (see `stripBoundsForGemini` in
 * `receipt-parse.schema.ts`). Structure is all the wire needs; every rule
 * about the VALUES is applied below, by the shared schemas that also state
 * them to the database.
 *
 * The measure and the count are separate fields because they are separate
 * printed facts: a 12-pack of 12 fl oz cans prints both, and
 * `toStoredProductSize` takes one printed pair at a time by design.
 */
export const frontOfPackageReadSchema = z
  .object({
    /** The product name as the front of the package gives it, size removed. */
    name: z.string().nullable(),
    /** The printed measure, as a number ("10" of "10 oz"). */
    measureQuantity: z.number().nullable(),
    /** The printed measure's unit, spelled as the package spells it. */
    measureUnit: z.string().nullable(),
    /** How many items the package holds, when the front says so. */
    packCount: z.number().nullable(),
    /** Is this package what the receipt line is about? See the file header. */
    matchesReceiptLine: z.boolean(),
  })
  .strict();
export type FrontOfPackageRead = z.infer<typeof frontOfPackageReadSchema>;

export const FRONT_OF_PACKAGE_JSON_SCHEMA = z.toJSONSchema(
  frontOfPackageReadSchema,
) as Record<string, unknown>;

/**
 * Minimal reasoning. This is a transcription of large printed text plus one
 * comparison against a short string, not a problem that rewards deliberation,
 * and the user pays for the call out of the same monthly budget the scan
 * itself draws.
 */
export const FRONT_OF_PACKAGE_REASONING_LEVEL: ReasoningLevel = 'minimal';

/** Transcription, so no sampling: the same package must read the same way. */
export const FRONT_OF_PACKAGE_TEMPERATURE = 0;

/**
 * The answer is a short name, three numbers and a boolean, well under 100
 * tokens. The cap is far larger because reasoning tokens are charged against
 * the same ceiling, and a cap tight enough to truncate mid-thought reads as
 * the model failing when it is really the ceiling cutting it off (measured on
 * recipe photo review, which lost 22 of 36 calls at 256).
 */
export const FRONT_OF_PACKAGE_MAX_OUTPUT_TOKENS = 2048;

/**
 * The deadline on the one call, because THIS ONE IS INTERACTIVE (C.7).
 *
 * The receipt parse runs fire-and-forget and lands over SSE, so nothing waits
 * on it. This call cannot be deferred that way - its verdict decides whether a
 * pairing is written at all (B11), and a pairing written first and retracted
 * afterwards is the permanent wrong answer the verdict exists to prevent - so a
 * shopper stands in a shop with the request open. Twenty seconds is far beyond
 * the observed cost of a minimal-reasoning read of one photograph and far
 * inside the point at which a person decides the app has hung; past it the scan
 * records with no camera facts rather than holding the request open.
 *
 * The provider's own transient retry is turned OFF with it. Retrying would
 * double the worst case a person waits AND pay for the same photograph twice,
 * and `readFrontOfPackage` already treats a transport failure as a scan that
 * simply carries no camera read.
 */
export const FRONT_OF_PACKAGE_REQUEST_TIMEOUT_MS = 20_000;

/** The receipt line a scanned package is being checked against. */
export interface FrontOfPackageLine {
  /** The line exactly as the register printed it. */
  rawText: string;
  /** The trade item the DECODER read off this package (B1: never the model). */
  gtin: string;
}

/**
 * The prompt.
 *
 * Two instructions carry weight beyond their length. The first is that the
 * name must not contain the size (B2), because the package front is exactly
 * where the two are printed together and a name with the size inside it is
 * refused by `productNameSchema` and by the column's CHECK. The second is
 * what `matchesReceiptLine` is allowed to mean: registers abbreviate past
 * recognition, so "unfamiliar abbreviation" must not read as "different
 * product" or the check would withhold the binding on the ordinary case it
 * exists to serve.
 *
 * The GTIN is stated but never asked for. The decoder already validated it
 * (B1), and inviting the model to comment on digits is how a transposed code
 * gets a second opinion it must never have.
 */
export function buildFrontOfPackageMessages(
  imageBase64: string,
  line: FrontOfPackageLine,
): AIMessage[] {
  return [
    {
      role: 'user',
      content: [
        'You are looking at a photograph of the FRONT of a grocery or retail',
        'package that a shopper just scanned. Read what is printed on it.',
        '',
        'The barcode on this package was already decoded, by a real decoder,',
        `as ${line.gtin}. Do not read, guess, correct or comment on any`,
        'digits. That question is settled.',
        '',
        'The shopper says this package is the product on this receipt line,',
        'printed by the register exactly like this:',
        '',
        `    ${line.rawText}`,
        '',
        'Answer these, and nothing else.',
        '',
        '1. name: the product name as the front of the package gives it,',
        '   normally the brand followed by what the thing is ("Sabra Classic',
        '   Hummus"). LEAVE THE SIZE OUT OF IT. "Sabra Classic Hummus 10 oz"',
        '   is wrong; the size belongs in the fields below. Use null if the',
        '   photograph does not show a readable name.',
        '',
        '2. measureQuantity and measureUnit: the printed net contents, split',
        '   into the number and its unit ("10" and "oz", "1.5" and "L").',
        '   Spell the unit the way the package spells it. Both null if the',
        '   front prints no net contents.',
        '',
        '3. packCount: how many items are inside, when the front says so',
        '   ("12 Pack", "24 ct", "6 Bars") - a count of ITEMS, never the net',
        '   contents. Null if the front does not state one. A single item',
        '   states no count: leave it null rather than answering 1.',
        '',
        '4. matchesReceiptLine: true if this package is plausibly the product',
        '   that receipt line is about. BE GENEROUS. Registers abbreviate',
        '   hard and drop the brand entirely, so "GV PREM 6M", "DISPSTORBAGS"',
        '   and "GW ORG L/S BLK BNS" are all ordinary lines, and an',
        '   abbreviation you cannot expand is NOT a mismatch. Answer false',
        '   only when the two describe different things: a bag of coffee',
        '   against a line that reads DIAPERS, a price or a size that could',
        '   not belong to this package, a photograph that shows no package',
        '   at all.',
        '',
        'Answer only with the structured result.',
      ].join('\n'),
      imageBase64,
    },
  ];
}

/** Parse a model response, tolerating the fenced JSON some models emit. */
export function parseFrontOfPackageRead(raw: string): FrontOfPackageRead {
  const unfenced = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('Front-of-package response contained no JSON object');
  }
  return frontOfPackageReadSchema.parse(
    JSON.parse(unfenced.slice(start, end + 1)),
  );
}

// ===========================================================================
// What the read means for the record, and for the pairing
// ===========================================================================

/**
 * The facts a front-of-package read can touch, each beside where it came
 * from. A subset of `ReceiptProductRecordFacts`: the GTIN is the decoder's
 * and the photo is C.2's, and neither is this function's to change.
 */
export interface ProductNameAndSizeFacts {
  nm: string | null;
  nmSrc: ReceiptNameOrSizeProvenance | null;
  sizeQuantity: number | null;
  sizeUnit: string | null;
  packCount: number | null;
  sizeSrc: ReceiptNameOrSizeProvenance | null;
}

/** A record that holds neither fact yet: what a brand-new product starts as. */
export const NO_PRODUCT_NAME_OR_SIZE: ProductNameAndSizeFacts = {
  nm: null,
  nmSrc: null,
  sizeQuantity: null,
  sizeUnit: null,
  packCount: null,
  sizeSrc: null,
};

/**
 * The name-and-size half of a product-record payload (C.7).
 *
 * The scan write holds `ReceiptProductRecordFacts`, where every fact is
 * optional; this function holds `ProductNameAndSizeFacts`, where every fact is
 * present and may be null. They are the same six values, and the conversion is
 * here rather than at the route because it is what makes the ASYMMETRY hold
 * across the seam: a field the camera did not read comes back out of
 * `assessFrontOfPackage` carrying the value and the provenance it went in with,
 * so passing the scan's own payload in is what stops a camera read that found
 * nothing from erasing a name the person typed.
 *
 * `undefined` and `null` collapse to null deliberately: to a record that holds
 * neither, "the client sent no name" and "the client sent a null name" are the
 * same fact, and the repository treats both the same way.
 */
export function productNameAndSizeOf(
  facts: Partial<
    Pick<
      ReceiptProductRecordFacts,
      'nm' | 'nmSrc' | 'sizeQuantity' | 'sizeUnit' | 'packCount' | 'sizeSrc'
    >
  >,
): ProductNameAndSizeFacts {
  return {
    nm: facts.nm ?? null,
    nmSrc: facts.nmSrc ?? null,
    sizeQuantity: facts.sizeQuantity ?? null,
    sizeUnit: facts.sizeUnit ?? null,
    packCount: facts.packCount ?? null,
    sizeSrc: facts.sizeSrc ?? null,
  };
}

/**
 * Whether the receipt line may be paired with the scanned trade item.
 *
 * `withheld` is not a failure. It is the pipeline declining to write a pairing
 * that would answer every future receipt from this merchant, and handing the
 * question to the person holding the package (B11).
 */
export type ProductLineBinding = 'bound' | 'withheld';

export interface FrontOfPackageAssessment {
  facts: ProductNameAndSizeFacts;
  binding: ProductLineBinding;
}

/** The unit spelling used to route a printed item count into `packCount`. */
const PACK_COUNT_UNIT = 'ct';

/**
 * The name, if the photograph produced one this app can store.
 *
 * `productNameSchema` is the judge rather than a test written here, because it
 * is the same rule the column states as a CHECK: a blank is not a name, and a
 * name carrying a size is refused outright rather than trimmed (B2). Refusing
 * loses a read; trimming would GUESS which characters were the size, and a
 * guess written as `camera_read` is the exact false verified fact this
 * milestone exists to prevent.
 */
function cameraReadName(read: FrontOfPackageRead): string | null {
  if (read.name === null) return null;
  const trimmed = read.name.trim();
  return productNameSchema.safeParse(trimmed).success ? trimmed : null;
}

/**
 * The size triple, if the photograph produced one this app can store.
 *
 * The measure and the count go through `toStoredProductSize` separately and
 * are merged, which is what its docstring prescribes for a caller holding
 * both. Either half alone is a size; neither is null.
 */
function cameraReadSize(read: FrontOfPackageRead): {
  sizeQuantity: number | null;
  sizeUnit: string | null;
  packCount: number | null;
} | null {
  const measure = toStoredProductSize(read.measureQuantity, read.measureUnit);
  const pack = toStoredProductSize(read.packCount, PACK_COUNT_UNIT);
  if (measure === null && pack === null) return null;
  return {
    sizeQuantity: measure?.sizeQuantity ?? null,
    sizeUnit: measure?.sizeUnit ?? null,
    packCount: pack?.packCount ?? null,
  };
}

/**
 * Fold one front-of-package read into what the record already knows (R12).
 *
 * READ THIS BEFORE EDITING. Every provenance below is decided by whether the
 * CAMERA produced the value, and by nothing else. `read.matchesReceiptLine`
 * appears exactly once in this function, in the binding, and that is the whole
 * of B11's asymmetry expressed in code: run this twice over identical
 * arguments with the verdict flipped and `facts` must come back identical both
 * times. A test asserts precisely that, so an edit that makes agreement
 * promote a field reds it rather than shipping.
 *
 * The size is replaced as ONE fact, all three fields together, because that is
 * what it is: `size_provenance` covers the whole triple, and merging a
 * freshly read measure with a remembered pack count would produce a size
 * describing no package, under a single label that could not be true of both
 * halves.
 */
export function assessFrontOfPackage(
  existing: ProductNameAndSizeFacts,
  read: FrontOfPackageRead,
): FrontOfPackageAssessment {
  const name = cameraReadName(read);
  const size = cameraReadSize(read);
  return {
    facts: {
      nm: name ?? existing.nm,
      nmSrc: name === null ? existing.nmSrc : 'camera_read',
      sizeQuantity: size === null ? existing.sizeQuantity : size.sizeQuantity,
      sizeUnit: size === null ? existing.sizeUnit : size.sizeUnit,
      packCount: size === null ? existing.packCount : size.packCount,
      sizeSrc: size === null ? existing.sizeSrc : 'camera_read',
    },
    binding: read.matchesReceiptLine ? 'bound' : 'withheld',
  };
}

// ===========================================================================
// The call itself
// ===========================================================================

export interface FrontOfPackageJob {
  /** The database user. Never a Firebase UID. */
  pgUserId: string;
  /** For the AI-quota meter event only, so the budget bar moves live. */
  firebaseUid: string;
  correlationId?: string;
  /** The front-of-package photograph, base64, as the client captured it. */
  imageBase64: string;
  /** The receipt line the package is being checked against. */
  line: FrontOfPackageLine;
  /** What the record holds now, so an unread field keeps its own origin. */
  existing?: ProductNameAndSizeFacts;
}

export type FrontOfPackageResult =
  | { ok: true; assessment: FrontOfPackageAssessment; model: string }
  | { ok: false; error: string; retryable: boolean };

/** Injected so tests reach both outcomes without `mock.module`. */
export const frontOfPackageDeps = {
  getTrackedProvider: createTrackedAIProvider,
};

/**
 * What the stubbed environments read off every package (C.7).
 *
 * NOTHING, AND IT AGREES. E2E and the local dev stack run with
 * `E2E_STUB_PARSE=1` so no vision call is ever issued (`receipt-parse.stub.ts`,
 * plan section 10.1), and this call is a vision call: without a stub every e2e
 * run of the scan loop would spend real money on a real model for an answer no
 * assertion reads.
 *
 * A read that finds nothing is the ONLY honest stub value here. Inventing a
 * name would put a fact into an e2e database that no camera produced and label
 * it `camera_read`, which is the exact false verified fact this milestone
 * exists to prevent - and it would do it under the one provenance that is
 * allowed to leave a budget (B10). Agreeing, rather than withholding, keeps a
 * stubbed scan writing the pairing it wrote before this wiring existed.
 */
const STUBBED_FRONT_OF_PACKAGE_READ: FrontOfPackageRead = {
  name: null,
  measureQuantity: null,
  measureUnit: null,
  packCount: null,
  matchesReceiptLine: true,
};

/**
 * Read one package front. Exactly ONE model call, ever (R12).
 *
 * It goes through the TRACKED provider, so it draws the user's unified
 * monthly AI budget the way the scan that led here already does. The
 * alternative, the base provider, is reserved for costs the platform imposes
 * on a user rather than costs a user chose (recipe photo moderation), and
 * this one is chosen: nothing asks for a photograph of a product the user did
 * not decide to scan.
 *
 * Never throws. A transport failure billed nothing and is worth one more
 * attempt; an unusable response was already paid for and a second paid call
 * would read the same photograph the same way, so it is not retryable. The
 * split is `receipt-parse.service.ts`'s and is repeated here for the same
 * reason it exists there. NEITHER FAILURE WITHHOLDS ANYTHING (C.7): a caller
 * that got no answer has not been told the package disagrees with the line, and
 * a model outage that stopped shoppers recording scans would be this check
 * costing more than the mistake it guards against.
 *
 * STUBBED ENVIRONMENTS ISSUE NO CALL. `E2E_STUB_PARSE=1` is the flag the
 * receipt vision call already answers to, and this is a vision call.
 */
export async function readFrontOfPackage(
  job: FrontOfPackageJob,
  deps = frontOfPackageDeps,
): Promise<FrontOfPackageResult> {
  if (isParseStubEnabled()) {
    return {
      ok: true,
      assessment: assessFrontOfPackage(
        job.existing ?? NO_PRODUCT_NAME_OR_SIZE,
        STUBBED_FRONT_OF_PACKAGE_READ,
      ),
      model: 'stub',
    };
  }

  const options: RepositoryOptions = {
    firebaseUid: job.firebaseUid,
    ...(job.correlationId !== undefined && {
      correlationId: job.correlationId,
    }),
  };
  const provider = deps.getTrackedProvider(options);

  let response: Awaited<ReturnType<typeof provider.getCompletion>>;
  try {
    response = await provider.getCompletion(
      job.pgUserId,
      FRONT_OF_PACKAGE_AI_ENDPOINT,
      buildFrontOfPackageMessages(job.imageBase64, job.line),
      FRONT_OF_PACKAGE_REASONING_LEVEL,
      FRONT_OF_PACKAGE_TEMPERATURE,
      job.correlationId,
      FRONT_OF_PACKAGE_JSON_SCHEMA,
      { firebaseUid: job.firebaseUid, limitCents: MONTHLY_AI_BUDGET_CENTS },
      undefined,
      {
        maxOutputTokens: FRONT_OF_PACKAGE_MAX_OUTPUT_TOKENS,
        requestTimeoutMs: FRONT_OF_PACKAGE_REQUEST_TIMEOUT_MS,
        retryTransientErrors: false,
      },
    );
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'AI call failed',
      retryable: true,
    };
  }

  try {
    return {
      ok: true,
      assessment: assessFrontOfPackage(
        job.existing ?? NO_PRODUCT_NAME_OR_SIZE,
        parseFrontOfPackageRead(response.content),
      ),
      model: response.model,
    };
  } catch {
    await provider.updateUsageError(
      response.requestId,
      'Front-of-package output failed validation',
    );
    return {
      ok: false,
      error: 'Model output failed validation',
      retryable: false,
    };
  }
}
