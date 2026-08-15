/**
 * The front-of-package read (barcode identity C.1; requirement R12, locked
 * decision B11).
 *
 * The suite is built around ONE asymmetry, because that asymmetry is the whole
 * decision the slice encodes: a disagreement withholds the pairing, and an
 * agreement changes nothing about how strongly anything is believed. Both
 * directions run over the SAME benchmark fixtures the routing evidence uses,
 * so a fixture edited to make a test pass is an edit the benchmark sees too.
 *
 * `leaves every provenance untouched when the verdict AGREES` is the load
 * bearing one. It does not merely check that a field kept its label; it runs
 * the identical read twice with the verdict flipped and requires the two fact
 * sets to be equal, so the only way to pass is for the verdict to be absent
 * from the provenance decision entirely.
 */

import { afterEach, describe, expect, test } from 'bun:test';
import type { AIMessage } from '../../lib/ai-providers/base.provider';
import {
  loadFrontOfPackageFixture,
  renderFrontOfPackageArt,
  type FrontOfPackageFixtureCase,
} from '../../benchmarks/ai-models/receipt-shopping-fixture';
import {
  assessFrontOfPackage,
  buildFrontOfPackageMessages,
  FRONT_OF_PACKAGE_AI_ENDPOINT,
  FRONT_OF_PACKAGE_MAX_OUTPUT_TOKENS,
  FRONT_OF_PACKAGE_REQUEST_TIMEOUT_MS,
  frontOfPackageReadSchema,
  NO_PRODUCT_NAME_OR_SIZE,
  parseFrontOfPackageRead,
  productNameAndSizeOf,
  readFrontOfPackage,
  type FrontOfPackageRead,
  type ProductNameAndSizeFacts,
} from '../receipt-front-of-package.service';

const fixture = await loadFrontOfPackageFixture();

function caseById(caseId: string): FrontOfPackageFixtureCase {
  const found = fixture.cases.find((item) => item.case_id === caseId);
  if (!found) throw new Error(`missing fixture case ${caseId}`);
  return found;
}

/**
 * The model response a fixture case describes. Built from the fixture's own
 * expectation so a test never invents a reading the benchmark does not also
 * hold a model to.
 */
function responseFor(
  caseId: string,
  overrides: Partial<FrontOfPackageRead> = {},
): FrontOfPackageRead {
  const expected = caseById(caseId).expected;
  return {
    name: expected.name,
    measureQuantity: expected.size_quantity,
    // The fixture states the STORED unit token; the model spells it the way a
    // package does, and both must reach the same row.
    measureUnit: expected.size_unit === 'floz' ? 'fl oz' : expected.size_unit,
    packCount: expected.pack_count,
    matchesReceiptLine: expected.matches_receipt_line,
    ...overrides,
  };
}

interface RecordedCall {
  userId: string;
  endpoint: string;
  messages: AIMessage[];
  responseSchema: unknown;
  maxOutputTokens: number | undefined;
  requestTimeoutMs: number | undefined;
  retryTransientErrors: boolean | undefined;
}

/**
 * A tracked provider double. It records every call so "exactly one model call"
 * is an assertion rather than a claim, and it is a plain object rather than a
 * `mock.module` so nothing leaks into another test file (D-035).
 */
function fakeProvider(
  outcome: { content: string } | { throws: Error },
  calls: RecordedCall[],
  usageErrors: string[] = [],
) {
  return () =>
    ({
      getCompletion: async (
        userId: string,
        endpoint: string,
        messages: AIMessage[],
        _level: string,
        _temperature: number,
        _correlationId: string | undefined,
        responseSchema: unknown,
        _quotaEvent: unknown,
        _thinkingBudget: unknown,
        execution:
          | {
              maxOutputTokens?: number;
              requestTimeoutMs?: number;
              retryTransientErrors?: boolean;
            }
          | undefined,
      ) => {
        calls.push({
          userId,
          endpoint,
          messages,
          responseSchema,
          maxOutputTokens: execution?.maxOutputTokens,
          requestTimeoutMs: execution?.requestTimeoutMs,
          retryTransientErrors: execution?.retryTransientErrors,
        });
        if ('throws' in outcome) throw outcome.throws;
        return {
          content: outcome.content,
          model: 'gemini-3.6-flash',
          requestId: 'request-1',
          tokens: { prompt: 10, completion: 5, thinking: 0, total: 15 },
        };
      },
      updateUsageError: async (_requestId: string, message: string) => {
        usageErrors.push(message);
      },
    }) as never;
}

function job(
  content: string,
  calls: RecordedCall[],
  existing?: ProductNameAndSizeFacts,
  usageErrors: string[] = [],
) {
  const fixtureCase = caseById('hummus-tub-with-net-weight');
  return {
    input: {
      pgUserId: 'pg-user-1',
      firebaseUid: 'firebase-1',
      correlationId: 'corr-1',
      imageBase64: 'aGVsbG8=',
      line: {
        rawText: fixtureCase.input.raw_text,
        gtin: fixtureCase.input.gtin,
      },
      ...(existing !== undefined && { existing }),
    },
    deps: { getTrackedProvider: fakeProvider({ content }, calls, usageErrors) },
  };
}

describe('the fixture the read is measured on', () => {
  test('carries both verdict directions and a real package size', async () => {
    const verdicts = fixture.cases.map(
      (item) => item.expected.matches_receipt_line,
    );
    expect(verdicts).toContain(true);
    expect(verdicts).toContain(false);
    // Every case renders, and every SVG and pixel pin holds.
    for (const item of fixture.cases) {
      const art = await renderFrontOfPackageArt(item);
      expect(art.imageBase64.length).toBeGreaterThan(0);
    }
  });
});

describe('the prompt', () => {
  test('carries the line and the decoded GTIN, and asks for no digits', () => {
    const fixtureCase = caseById('unexpandable-abbreviation-still-matches');
    const messages = buildFrontOfPackageMessages('aGVsbG8=', {
      rawText: fixtureCase.input.raw_text,
      gtin: fixtureCase.input.gtin,
    });
    expect(messages).toHaveLength(1);
    expect(messages[0]!.imageBase64).toBe('aGVsbG8=');
    expect(messages[0]!.content).toContain(fixtureCase.input.raw_text);
    expect(messages[0]!.content).toContain(fixtureCase.input.gtin);
    // B1: the decoder owns the digits. The prompt must forbid a second opinion.
    expect(messages[0]!.content).toContain('Do not read, guess, correct or');
    // B2: the size never belongs in the name.
    expect(messages[0]!.content).toContain('LEAVE THE SIZE OUT OF IT');
  });
});

describe('parsing a response', () => {
  test('accepts a fenced object and rejects one with no object at all', () => {
    const parsed = parseFrontOfPackageRead(
      '```json\n{"name":"Sabra Classic Hummus","measureQuantity":10,' +
        '"measureUnit":"oz","packCount":null,"matchesReceiptLine":true}\n```',
    );
    expect(parsed.name).toBe('Sabra Classic Hummus');
    expect(parsed.matchesReceiptLine).toBe(true);
    expect(() => parseFrontOfPackageRead('no json here')).toThrow(
      'no JSON object',
    );
    // A missing verdict is not a silent false: it fails the schema.
    expect(
      frontOfPackageReadSchema.safeParse({
        name: null,
        measureQuantity: null,
        measureUnit: null,
        packCount: null,
      }).success,
    ).toBe(false);
  });
});

describe('the binding (B11)', () => {
  test('a DISAGREEMENT withholds the binding', () => {
    const assessment = assessFrontOfPackage(
      NO_PRODUCT_NAME_OR_SIZE,
      responseFor('coffee-package-against-a-diaper-line'),
    );
    expect(assessment.binding).toBe('withheld');
    // The facts the camera read are still facts about the scanned package:
    // what is in doubt is the LINE, not the photograph.
    expect(assessment.facts.nm).toBe('Cafe Bustelo Espresso Ground Coffee');
    expect(assessment.facts.nmSrc).toBe('camera_read');
  });

  test('an AGREEMENT produces the binding', () => {
    const assessment = assessFrontOfPackage(
      NO_PRODUCT_NAME_OR_SIZE,
      responseFor('hummus-tub-with-net-weight'),
    );
    expect(assessment.binding).toBe('bound');
    expect(assessment.facts).toEqual({
      nm: 'Sabra Classic Hummus',
      nmSrc: 'camera_read',
      sizeQuantity: 10,
      sizeUnit: 'oz',
      packCount: null,
      sizeSrc: 'camera_read',
    });
  });

  test('an abbreviation the model cannot expand is not a disagreement', () => {
    // The fixture case that guards the ordinary grocery line: "GV PREM 6M".
    const assessment = assessFrontOfPackage(
      NO_PRODUCT_NAME_OR_SIZE,
      responseFor('unexpandable-abbreviation-still-matches'),
    );
    expect(assessment.binding).toBe('bound');
    expect(assessment.facts.packCount).toBe(6);
    expect(assessment.facts.sizeSrc).toBe('camera_read');
  });
});

describe('provenance (R12)', () => {
  /** A record whose two facts came from the two weakest origins there are. */
  const weaklyHeld: ProductNameAndSizeFacts = {
    nm: 'Great Value Facial Tissue',
    nmSrc: 'model_guessed',
    sizeQuantity: 4,
    sizeUnit: 'oz',
    packCount: null,
    sizeSrc: 'remembered',
  };

  test('leaves every provenance untouched when the verdict AGREES', () => {
    // The photograph produced nothing readable, so nothing here came from a
    // camera. The ONLY difference between the two calls is the verdict.
    const unreadable: FrontOfPackageRead = {
      name: null,
      measureQuantity: null,
      measureUnit: null,
      packCount: null,
      matchesReceiptLine: true,
    };
    const agreed = assessFrontOfPackage(weaklyHeld, unreadable);
    const disagreed = assessFrontOfPackage(weaklyHeld, {
      ...unreadable,
      matchesReceiptLine: false,
    });

    // Agreement is corroboration by the model of its own read. It must not
    // promote a guess or a remembered value towards camera_read, because
    // camera_read is what may leave the budget (B10).
    expect(agreed.facts.nmSrc).toBe('model_guessed');
    expect(agreed.facts.sizeSrc).toBe('remembered');
    expect(agreed.facts).toEqual(weaklyHeld);
    // And the sharp form of the rule: the verdict changes the BINDING and
    // nothing else at all.
    expect(agreed.facts).toEqual(disagreed.facts);
    expect(agreed.binding).toBe('bound');
    expect(disagreed.binding).toBe('withheld');
  });

  test('a camera read is camera_read in BOTH verdict directions', () => {
    const read = responseFor('water-multipack-with-count-and-measure');
    const agreed = assessFrontOfPackage(weaklyHeld, read);
    const disagreed = assessFrontOfPackage(weaklyHeld, {
      ...read,
      matchesReceiptLine: false,
    });
    expect(agreed.facts).toEqual({
      nm: 'Poland Spring Spring Water',
      nmSrc: 'camera_read',
      sizeQuantity: 16.9,
      sizeUnit: 'floz',
      packCount: 24,
      sizeSrc: 'camera_read',
    });
    expect(disagreed.facts).toEqual(agreed.facts);
  });

  test('refuses a name that still carries its size, and keeps the old one', () => {
    const assessment = assessFrontOfPackage(weaklyHeld, {
      ...responseFor('hummus-tub-with-net-weight'),
      name: 'Sabra Classic Hummus 10 oz',
    });
    // B2: the column refuses it, so the read refuses it here rather than
    // guessing which characters were the size.
    expect(assessment.facts.nm).toBe('Great Value Facial Tissue');
    expect(assessment.facts.nmSrc).toBe('model_guessed');
    // The size half of the same response still stores: one bad field does not
    // discard the other.
    expect(assessment.facts.sizeQuantity).toBe(10);
    expect(assessment.facts.sizeSrc).toBe('camera_read');
  });

  test('a size the app cannot store leaves the old size exactly as it was', () => {
    const assessment = assessFrontOfPackage(weaklyHeld, {
      ...responseFor('hummus-tub-with-net-weight'),
      measureQuantity: 2,
      measureUnit: 'bottles',
      packCount: null,
    });
    expect(assessment.facts.sizeQuantity).toBe(4);
    expect(assessment.facts.sizeUnit).toBe('oz');
    expect(assessment.facts.sizeSrc).toBe('remembered');
  });
});

describe('the call', () => {
  test('makes exactly ONE model call, tracked, with the wire schema', async () => {
    const calls: RecordedCall[] = [];
    const { input, deps } = job(
      JSON.stringify(responseFor('hummus-tub-with-net-weight')),
      calls,
    );
    const result = await readFrontOfPackage(input, deps);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.userId).toBe('pg-user-1');
    expect(calls[0]!.endpoint).toBe(FRONT_OF_PACKAGE_AI_ENDPOINT);
    expect(calls[0]!.maxOutputTokens).toBe(FRONT_OF_PACKAGE_MAX_OUTPUT_TOKENS);
    expect(calls[0]!.responseSchema).toBeDefined();
    // BOUNDED, because a person is waiting on this one (C.7): the verdict
    // decides whether a pairing is written, so it cannot be deferred to a job,
    // and the provider's own retry is off - it would double the wait AND pay
    // for the same photograph twice.
    expect(calls[0]!.requestTimeoutMs).toBe(
      FRONT_OF_PACKAGE_REQUEST_TIMEOUT_MS,
    );
    expect(calls[0]!.retryTransientErrors).toBe(false);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected a successful read');
    expect(result.assessment.binding).toBe('bound');
    expect(result.assessment.facts.nmSrc).toBe('camera_read');
    expect(result.model).toBe('gemini-3.6-flash');
  });

  test('starts from the record it was given, not from nothing', async () => {
    const calls: RecordedCall[] = [];
    const existing: ProductNameAndSizeFacts = {
      nm: 'Sabra Classic Hummus',
      nmSrc: 'typed',
      sizeQuantity: 10,
      sizeUnit: 'oz',
      packCount: null,
      sizeSrc: 'typed',
    };
    const { input, deps } = job(
      JSON.stringify({
        name: null,
        measureQuantity: null,
        measureUnit: null,
        packCount: null,
        matchesReceiptLine: true,
      }),
      calls,
      existing,
    );
    const result = await readFrontOfPackage(input, deps);
    if (!result.ok) throw new Error('expected a successful read');
    // A typed value is a person's deliberate act. An agreeing verdict does not
    // relabel it either.
    expect(result.assessment.facts).toEqual(existing);
  });

  test('a transport failure is retryable and an unusable answer is not', async () => {
    const thrown: RecordedCall[] = [];
    const transport = await readFrontOfPackage(job('{}', thrown).input, {
      getTrackedProvider: fakeProvider(
        { throws: new Error('socket hang up') },
        thrown,
      ),
    });
    expect(transport).toEqual({
      ok: false,
      error: 'socket hang up',
      retryable: true,
    });

    const calls: RecordedCall[] = [];
    const usageErrors: string[] = [];
    const { input, deps } = job(
      'not json at all',
      calls,
      undefined,
      usageErrors,
    );
    const unusable = await readFrontOfPackage(input, deps);
    expect(unusable).toEqual({
      ok: false,
      error: 'Model output failed validation',
      retryable: false,
    });
    // The call was billed, so the usage row is marked rather than left looking
    // like a clean success.
    expect(usageErrors).toEqual(['Front-of-package output failed validation']);
    expect(calls).toHaveLength(1);
  });
});

describe('the payload a scan sends, as this read sees it (C.7)', () => {
  test('an absent fact and a null fact are the same fact', () => {
    // The write's payload makes every fact optional; this read makes every
    // fact present and nullable. To a record holding neither, "no name was
    // sent" and "a null name was sent" say the same thing.
    expect(productNameAndSizeOf({})).toEqual(NO_PRODUCT_NAME_OR_SIZE);
    expect(
      productNameAndSizeOf({ nm: null, sizeUnit: null, packCount: null }),
    ).toEqual(NO_PRODUCT_NAME_OR_SIZE);
  });

  test('carries a typed fact through with its own origin', () => {
    // This is what makes the asymmetry hold across the route seam: the payload
    // goes IN as `existing`, so an agreeing verdict that read nothing hands the
    // typed name back unchanged instead of erasing it.
    const typed = productNameAndSizeOf({
      nm: 'Coke Twelve Pack',
      nmSrc: 'typed',
      sizeQuantity: 12,
      sizeUnit: 'floz',
      packCount: 12,
      sizeSrc: 'typed',
    });
    expect(typed).toEqual({
      nm: 'Coke Twelve Pack',
      nmSrc: 'typed',
      sizeQuantity: 12,
      sizeUnit: 'floz',
      packCount: 12,
      sizeSrc: 'typed',
    });
    const agreed = assessFrontOfPackage(typed, {
      name: null,
      measureQuantity: null,
      measureUnit: null,
      packCount: null,
      matchesReceiptLine: true,
    });
    expect(agreed.facts).toEqual(typed);
  });
});

describe('the stubbed environments issue no call at all (C.7)', () => {
  const realFlag = process.env.E2E_STUB_PARSE;
  afterEach(() => {
    if (realFlag === undefined) delete process.env.E2E_STUB_PARSE;
    else process.env.E2E_STUB_PARSE = realFlag;
  });

  test('reads nothing, agrees, and bills no model', async () => {
    process.env.E2E_STUB_PARSE = '1';
    const calls: RecordedCall[] = [];
    const existing: ProductNameAndSizeFacts = {
      nm: 'Great Value Facial Tissue',
      nmSrc: 'model_guessed',
      sizeQuantity: 4,
      sizeUnit: 'oz',
      packCount: null,
      sizeSrc: 'remembered',
    };
    const { input, deps } = job(
      JSON.stringify(responseFor('hummus-tub-with-net-weight')),
      calls,
      existing,
    );

    const result = await readFrontOfPackage(input, deps);

    // E2E runs the whole scan loop; without this every run would spend real
    // money on a real model for an answer no assertion reads.
    expect(calls).toHaveLength(0);
    if (!result.ok) throw new Error('expected a stubbed read to succeed');
    // Inventing a name would put a fact no camera produced into an e2e
    // database under the one provenance allowed to leave a budget (B10).
    expect(result.assessment.facts).toEqual(existing);
    // Agreeing, rather than withholding, keeps a stubbed scan writing the
    // pairing it wrote before this wiring existed.
    expect(result.assessment.binding).toBe('bound');
  });
});
