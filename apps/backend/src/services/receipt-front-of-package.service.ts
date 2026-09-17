/**
 * The front-of-package read (barcode identity milestone, slice C.1, R12;
 * photo-first capture B.1/B.2, P1, D4, D15).
 *
 * ONE model call reads the NAME and the SIZE off a photograph of a package
 * front. Since photo-first capture the read is the FIRST step of a capture
 * (`readPackageFront`, at the bottom of this file): the person photographs the
 * front before any barcode or receipt line exists, the model is asked only
 * what the front says, and the route holds what it read server-side
 * (`receipt_package_reads`) so the write can later derive every provenance by
 * COMPARISON with the person's confirmed values rather than by trusting the
 * client. The model's "does this package match the receipt line" verdict is
 * gone from the product (D4): a human confirmation replaced it, and no
 * verdict of any kind ever RAISES a provenance (B11's surviving half).
 *
 * WHAT THIS FILE DOES NOT DO. It stores nothing (the photo store does), it
 * writes no record (`recordProductCapture` does), it holds nothing (the
 * package-read repository does). It reads a photograph and returns what was
 * read, in the shapes the record stores.
 *
 * ONE PROMPT BUILDER, AN OPTIONAL LINE (D15). `buildFrontOfPackageMessages`
 * takes an optional receipt line. WITH one, the prompt and the wire schema
 * (`FRONT_OF_PACKAGE_JSON_SCHEMA`, with `matchesReceiptLine`) are byte-for-byte
 * what the benchmark (`benchmarks/ai-models/receipt-front-of-package.ts`)
 * has always measured, so its fixture, prompt hash and schema hash are
 * unchanged. WITHOUT one - production's capture path - there is no barcode
 * paragraph, no receipt text and no item 4, and the wire schema is
 * `PACKAGE_FRONT_JSON_SCHEMA` (the same object minus the verdict). Items 1 to
 * 3 are the same characters either way, so the with-line benchmark measures
 * the read the capture path pays for, item 4 aside (D-088).
 *
 * The prompt, the schemas and the parsers are exported because the benchmark
 * runs the SAME ones, exactly as `receipt-parse.service.ts` and
 * `recipe-photo-review.core.ts` already do. A benchmark that built its own
 * prompt would produce routing evidence about a prompt production never sends.
 */

import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import {
  productNameSchema,
  type PackageReadFacts,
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
 * The same read with NO receipt line to compare against (photo-first capture
 * B.1; requirement P1, decision D15).
 *
 * The capture flow photographs the package BEFORE any line is chosen, so
 * there is nothing for `matchesReceiptLine` to be about: the person sees what
 * was read and picks the line themselves (D4). The wire schema is the same
 * object minus that one field, derived from it rather than restated, so a
 * field added to the read reaches both variants. `FRONT_OF_PACKAGE_JSON_SCHEMA`
 * above is untouched: the benchmark keeps sending the with-line variant, and
 * its fixture pins that schema's hash.
 */
export const packageFrontReadSchema = frontOfPackageReadSchema.omit({
  matchesReceiptLine: true,
});
export type PackageFrontRead = z.infer<typeof packageFrontReadSchema>;

export const PACKAGE_FRONT_JSON_SCHEMA = z.toJSONSchema(
  packageFrontReadSchema,
) as Record<string, unknown>;

/**
 * Owner direction 2026-09-17: every flash-tier feature runs at 'high' thinking on gemini-3.8-flash. Unmeasured; the cost and accuracy effect are open until a live run records them.
 *
 * History: registered at 'minimal' (a transcription of large printed text plus
 * one comparison against a short string), which the flash fleet's MEDIUM floor
 * lifted to MEDIUM on the wire; the user pays for the call out of the same
 * monthly budget the scan itself draws.
 */
export const FRONT_OF_PACKAGE_REASONING_LEVEL: ReasoningLevel = 'high';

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
 * The deadline on the one call, because THIS ONE IS INTERACTIVE (C.7, B.1).
 *
 * The receipt parse runs fire-and-forget and lands over SSE, so nothing waits
 * on it. This call cannot be deferred that way: a shopper stands in a shop
 * with the camera open, waiting for the confirm step to fill. Twenty seconds
 * is far beyond the observed cost of a minimal-reasoning read of one
 * photograph and far inside the point at which a person decides the app has
 * hung; past it the flow offers "Try again" or "Continue without details"
 * rather than holding the request open.
 *
 * The provider's own transient retry is turned OFF with it. Retrying would
 * double the worst case a person waits AND pay for the same photograph twice,
 * and `readPackageFront` already answers a transport failure as a read the
 * flow offers to try again.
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
 * The prompt. ONE builder for both callers (D15).
 *
 * Two instructions carry weight beyond their length. The first is that the
 * name must not contain the size (B2), because the package front is exactly
 * where the two are printed together and a name with the size inside it is
 * refused by `productNameSchema` and by the column's CHECK. The second, in
 * the with-line variant only, is what `matchesReceiptLine` is allowed to
 * mean: registers abbreviate past recognition, so "unfamiliar abbreviation"
 * must not read as "different product" (the benchmark scores that verdict
 * both ways; the product no longer asks it, D4).
 *
 * The GTIN, when a line is given, is stated but never asked for. The decoder
 * already validated it (B1), and inviting the model to comment on digits is
 * how a transposed code gets a second opinion it must never have.
 *
 * WITH a line (the benchmark; the product's with-line write path is gone
 * since B.2, P7) the prompt is byte-for-byte what it was before the line
 * became optional: the benchmark's prompt hash is computed live from these
 * messages, and a changed byte would make every recorded run incomparable
 * with the next. WITHOUT a
 * line (the capture flow's read, P1) there is no barcode, no receipt text and
 * no item 4: the package is photographed before any line is chosen, so the
 * model is asked only what the front says. Items 1 to 3 are the same
 * characters either way, so the with-line benchmark measures the read the
 * capture path pays for.
 */
export function buildFrontOfPackageMessages(
  imageBase64: string,
  line?: FrontOfPackageLine,
): AIMessage[] {
  const lineContext =
    line === undefined
      ? []
      : [
          '',
          'The barcode on this package was already decoded, by a real decoder,',
          `as ${line.gtin}. Do not read, guess, correct or comment on any`,
          'digits. That question is settled.',
          '',
          'The shopper says this package is the product on this receipt line,',
          'printed by the register exactly like this:',
          '',
          `    ${line.rawText}`,
        ];
  const lineVerdict =
    line === undefined
      ? []
      : [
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
        ];
  return [
    {
      role: 'user',
      content: [
        'You are looking at a photograph of the FRONT of a grocery or retail',
        'package that a shopper just scanned. Read what is printed on it.',
        ...lineContext,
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
        ...lineVerdict,
        '',
        'Answer only with the structured result.',
      ].join('\n'),
      imageBase64,
    },
  ];
}

/** The one JSON object in a model response, tolerating the fence some emit. */
function frontOfPackageJson(raw: string): unknown {
  const unfenced = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('Front-of-package response contained no JSON object');
  }
  return JSON.parse(unfenced.slice(start, end + 1));
}

/** Parse a with-line response (the read that also carries the verdict). */
export function parseFrontOfPackageRead(raw: string): FrontOfPackageRead {
  return frontOfPackageReadSchema.parse(frontOfPackageJson(raw));
}

/** Parse a line-less response (the capture flow's read, no verdict). */
export function parsePackageFrontRead(raw: string): PackageFrontRead {
  return packageFrontReadSchema.parse(frontOfPackageJson(raw));
}

// ===========================================================================
// What the read means for the record
// ===========================================================================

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
function cameraReadName(read: PackageFrontRead): string | null {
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
function cameraReadSize(read: PackageFrontRead): {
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

// ===========================================================================
// The call itself
// ===========================================================================

/** Injected so tests reach both outcomes without `mock.module`. */
export const frontOfPackageDeps = {
  getTrackedProvider: createTrackedAIProvider,
};

/**
 * What the read hands the tracked provider: who pays, whose quota meter
 * moves, and the photograph.
 */
interface FrontOfPackageCall {
  pgUserId: string;
  firebaseUid: string;
  correlationId?: string;
  imageBase64: string;
}

/**
 * The ONE tracked model call the product issues (D15): the line-less prompt
 * and `PACKAGE_FRONT_JSON_SCHEMA`, billed under `FRONT_OF_PACKAGE_AI_ENDPOINT`
 * with the reasoning level, temperature, output cap, deadline and retry-off
 * the benchmark measures, so the capture path pays for exactly the call the
 * benchmark's with-line variant does, item 4 aside. Throws whatever the
 * provider throws; the caller decides what a failure means to it.
 */
async function completeFrontOfPackage(
  call: FrontOfPackageCall,
  deps: typeof frontOfPackageDeps,
) {
  const options: RepositoryOptions = {
    firebaseUid: call.firebaseUid,
    ...(call.correlationId !== undefined && {
      correlationId: call.correlationId,
    }),
  };
  const provider = deps.getTrackedProvider(options);
  const response = await provider.getCompletion(
    call.pgUserId,
    FRONT_OF_PACKAGE_AI_ENDPOINT,
    buildFrontOfPackageMessages(call.imageBase64),
    FRONT_OF_PACKAGE_REASONING_LEVEL,
    FRONT_OF_PACKAGE_TEMPERATURE,
    call.correlationId,
    PACKAGE_FRONT_JSON_SCHEMA,
    { firebaseUid: call.firebaseUid, limitCents: MONTHLY_AI_BUDGET_CENTS },
    undefined,
    {
      maxOutputTokens: FRONT_OF_PACKAGE_MAX_OUTPUT_TOKENS,
      requestTimeoutMs: FRONT_OF_PACKAGE_REQUEST_TIMEOUT_MS,
      retryTransientErrors: false,
    },
  );
  return { provider, response };
}

/** What a paid-for answer that fails the schema is recorded as. */
const UNUSABLE_OUTPUT_USAGE_NOTE = 'Front-of-package output failed validation';

// ===========================================================================
// The capture flow's read: no line, no verdict, held server-side (B.1)
// ===========================================================================

/** A package read that found nothing: the stub's answer, and a real one. */
export const NO_PACKAGE_READ_FACTS: PackageReadFacts = {
  nm: null,
  sizeQuantity: null,
  sizeUnit: null,
  packCount: null,
};

/**
 * The facts a line-less read produced, in the shapes the record stores
 * (P1). The same two rules the with-line read applies, through the same two
 * functions: a name still carrying its size is REFUSED rather than trimmed
 * (B2), and the size is one fact, so a measure the app cannot store leaves
 * the whole triple null rather than half of it. What comes out is exactly what
 * the held-read row stores and what the write compares a confirmed value
 * against, so "equal to the read" is a comparison of two normalised values.
 */
export function packageReadFactsOf(read: PackageFrontRead): PackageReadFacts {
  const size = cameraReadSize(read);
  return {
    nm: cameraReadName(read),
    sizeQuantity: size?.sizeQuantity ?? null,
    sizeUnit: size?.sizeUnit ?? null,
    packCount: size?.packCount ?? null,
  };
}

export type PackageFrontJob = FrontOfPackageCall;

export type PackageFrontResult =
  | { ok: true; facts: PackageReadFacts; model: string }
  | { ok: false; error: string; retryable: boolean };

/**
 * Read one package front with no receipt line: the capture flow's read (P1,
 * D15). Exactly one tracked model call, billed under
 * `FRONT_OF_PACKAGE_AI_ENDPOINT` and drawing the unified monthly AI budget
 * (P2, D6): no premium gate on either plan, and no cost gate beyond the
 * provider's own.
 *
 * WHAT IT THROWS. The tracked provider refuses a spent monthly budget by
 * throwing `HTTPException(429)` with the credits message and the reset date in
 * its cause. A person waiting on this read has nothing to fall back to, and
 * "the package could not be read" would send them to retake a photograph when
 * the true answer is that their credits are gone. So the 429 is RETHROWN,
 * unchanged, for the route to pass through as the tracked provider's own
 * answer. Every other failure is `{ ok: false }` with the receipt parse's
 * retryable split: a transport failure billed nothing; an unusable answer was
 * paid for and is marked on the usage row.
 *
 * STUBBED ENVIRONMENTS ISSUE NO CALL and read nothing: all four facts null,
 * model `'stub'`. A read of nulls is still held, so the flow after it (the
 * confirm step, the write, the provenance derivation) runs end to end under
 * the stub with every value the person types recorded as typed.
 */
export async function readPackageFront(
  job: PackageFrontJob,
  deps = frontOfPackageDeps,
): Promise<PackageFrontResult> {
  if (isParseStubEnabled()) {
    return { ok: true, facts: NO_PACKAGE_READ_FACTS, model: 'stub' };
  }

  let call: Awaited<ReturnType<typeof completeFrontOfPackage>>;
  try {
    call = await completeFrontOfPackage(job, deps);
  } catch (error) {
    // The tracked provider's own refusal (a spent budget, the token backstop):
    // the caller answers with it rather than with "could not be read".
    if (error instanceof HTTPException) throw error;
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'AI call failed',
      retryable: true,
    };
  }

  try {
    return {
      ok: true,
      facts: packageReadFactsOf(parsePackageFrontRead(call.response.content)),
      model: call.response.model,
    };
  } catch {
    await call.provider.updateUsageError(
      call.response.requestId,
      UNUSABLE_OUTPUT_USAGE_NOTE,
    );
    return {
      ok: false,
      error: 'Model output failed validation',
      retryable: false,
    };
  }
}
