/**
 * The front-of-package read (barcode identity C.1, R12; photo-first capture
 * B.1/B.2, P1, D4, D15).
 *
 * The suite pins the ONE prompt builder in both variants (with a line, byte-
 * for-byte what the benchmark has always measured; without one, the capture
 * flow's read), the two wire schemas derived from one Zod object, the two
 * normalisers a read passes through before it is held, and the line-less
 * tracked call: one call, the same billing envelope, an `HTTPException`
 * rethrown, a transport failure kept apart from an unusable answer, and no
 * call at all under the parse stub. The with-line read and its verdict were
 * the product's until B.2 (P7); the benchmark alone still sends the with-line
 * variant, through the builder and parser pinned here.
 */

import { afterEach, describe, expect, test } from 'bun:test';
import { createHash } from 'crypto';
import { HTTPException } from 'hono/http-exception';
import type { AIMessage } from '../../lib/ai-providers/base.provider';
import {
  loadFrontOfPackageFixture,
  renderFrontOfPackageArt,
  type FrontOfPackageFixtureCase,
} from '../../benchmarks/ai-models/receipt-shopping-fixture';
import {
  buildFrontOfPackageMessages,
  FRONT_OF_PACKAGE_AI_ENDPOINT,
  FRONT_OF_PACKAGE_JSON_SCHEMA,
  FRONT_OF_PACKAGE_MAX_OUTPUT_TOKENS,
  FRONT_OF_PACKAGE_REQUEST_TIMEOUT_MS,
  frontOfPackageReadSchema,
  NO_PACKAGE_READ_FACTS,
  PACKAGE_FRONT_JSON_SCHEMA,
  packageFrontReadSchema,
  packageReadFactsOf,
  parseFrontOfPackageRead,
  parsePackageFrontRead,
  readPackageFront,
  type FrontOfPackageRead,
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

  test('WITH a line, is byte-identical to the prompt before the line became optional (D15)', () => {
    // The benchmark computes its prompt hash live from these messages, so a
    // changed byte would make every recorded run incomparable with the next.
    // This digest was taken from the builder BEFORE `line` became optional
    // (photo-first capture B.1), over exactly this input.
    const messages = buildFrontOfPackageMessages('aGVsbG8=', {
      rawText: 'GV PREM 6M',
      gtin: '00078742351827',
    });
    const content = messages[0]!.content;
    expect(content.length).toBe(1840);
    expect(createHash('sha256').update(content).digest('hex')).toBe(
      '64699f53127fc88bc39713b96e82ce688bd1b1c22cbddfe2b50659639738ad4f',
    );
  });

  test('WITHOUT a line, carries no receipt text, no barcode and no verdict (P1, D15)', () => {
    const fixtureCase = caseById('unexpandable-abbreviation-still-matches');
    const withLine = buildFrontOfPackageMessages('aGVsbG8=', {
      rawText: fixtureCase.input.raw_text,
      gtin: fixtureCase.input.gtin,
    })[0]!.content;
    const messages = buildFrontOfPackageMessages('aGVsbG8=');
    expect(messages).toHaveLength(1);
    expect(messages[0]!.imageBase64).toBe('aGVsbG8=');
    const content = messages[0]!.content;
    // The package is photographed before any line or barcode exists.
    expect(content).not.toContain(fixtureCase.input.raw_text);
    expect(content).not.toContain(fixtureCase.input.gtin);
    expect(content).not.toContain('receipt line');
    expect(content).not.toContain('barcode');
    expect(content).not.toContain('matchesReceiptLine');
    expect(content).not.toContain('4.');
    // Items 1 to 3 are the same characters either way, so the with-line
    // benchmark measures the read the capture path pays for.
    for (const item of [
      '1. name:',
      '2. measureQuantity and measureUnit:',
      '3. packCount:',
    ]) {
      const start = withLine.indexOf(item);
      const end = withLine.indexOf('\n\n', start);
      expect(start).toBeGreaterThan(-1);
      expect(content).toContain(withLine.slice(start, end));
    }
    expect(content).toContain('LEAVE THE SIZE OUT OF IT');
    expect(content.endsWith('Answer only with the structured result.')).toBe(
      true,
    );
  });
});

describe('the two wire schemas (D15)', () => {
  test('the line-less schema is the with-line schema minus the verdict', () => {
    const withLine = FRONT_OF_PACKAGE_JSON_SCHEMA as {
      properties: Record<string, unknown>;
      required: string[];
      additionalProperties: boolean;
    };
    const lineless = PACKAGE_FRONT_JSON_SCHEMA as typeof withLine;
    expect(Object.keys(withLine.properties)).toEqual([
      'name',
      'measureQuantity',
      'measureUnit',
      'packCount',
      'matchesReceiptLine',
    ]);
    expect(Object.keys(lineless.properties)).toEqual([
      'name',
      'measureQuantity',
      'measureUnit',
      'packCount',
    ]);
    expect(lineless.required).toEqual([
      'name',
      'measureQuantity',
      'measureUnit',
      'packCount',
    ]);
    // Derived, not restated: the four shared fields are the same definitions.
    for (const key of lineless.required) {
      expect(lineless.properties[key]).toEqual(withLine.properties[key]);
    }
    expect(lineless.additionalProperties).toBe(false);
    // And the with-line schema the benchmark fixture pins is untouched.
    expect(withLine.required).toContain('matchesReceiptLine');
  });

  test('the line-less parser needs no verdict and refuses one', () => {
    const parsed = parsePackageFrontRead(
      '```json\n{"name":"Sabra Classic Hummus","measureQuantity":10,' +
        '"measureUnit":"oz","packCount":null}\n```',
    );
    expect(parsed).toEqual({
      name: 'Sabra Classic Hummus',
      measureQuantity: 10,
      measureUnit: 'oz',
      packCount: null,
    });
    // Strict, like its parent: a key the wire schema did not ask for is a
    // contract failure, not something to quietly keep.
    expect(
      packageFrontReadSchema.safeParse({
        name: null,
        measureQuantity: null,
        measureUnit: null,
        packCount: null,
        matchesReceiptLine: true,
      }).success,
    ).toBe(false);
    expect(() => parsePackageFrontRead('no json here')).toThrow(
      'no JSON object',
    );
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

// ---------------------------------------------------------------------------
// The capture flow's read: no line, no verdict (photo-first capture B.1; P1,
// P2, D6, D15)
// ---------------------------------------------------------------------------

/** The line-less job: who pays, whose meter moves, and the photograph. */
const PACKAGE_FRONT_JOB = {
  pgUserId: 'pg-user-1',
  firebaseUid: 'firebase-1',
  correlationId: 'corr-1',
  imageBase64: 'aGVsbG8=',
};

/** A line-less answer, in wire form: the fixture's read minus the verdict. */
function packageFrontAnswer(caseId: string): string {
  const { matchesReceiptLine: _verdict, ...read } = responseFor(caseId);
  return JSON.stringify(read);
}

describe('the facts a line-less read produces (packageReadFactsOf)', () => {
  test('normalises through the same two rules the with-line read applies', () => {
    const { matchesReceiptLine: _v, ...read } = responseFor(
      'water-multipack-with-count-and-measure',
    );
    expect(packageReadFactsOf(read)).toEqual({
      nm: 'Poland Spring Spring Water',
      sizeQuantity: 16.9,
      sizeUnit: 'floz',
      packCount: 24,
    });
  });

  test('refuses a name that still carries its size, and keeps the size half', () => {
    // B2, as the with-line read: refused rather than trimmed, because a
    // trimmed guess held as the model's read would later be labelled
    // camera_read on the strength of a comparison with a guess.
    const { matchesReceiptLine: _v, ...read } = responseFor(
      'hummus-tub-with-net-weight',
      { name: 'Sabra Classic Hummus 10 oz' },
    );
    expect(packageReadFactsOf(read)).toEqual({
      nm: null,
      sizeQuantity: 10,
      sizeUnit: 'oz',
      packCount: null,
    });
  });

  test('a size the app cannot store leaves the whole triple null', () => {
    const { matchesReceiptLine: _v, ...read } = responseFor(
      'hummus-tub-with-net-weight',
      { measureQuantity: 2, measureUnit: 'bottles', packCount: null },
    );
    expect(packageReadFactsOf(read)).toEqual({
      nm: 'Sabra Classic Hummus',
      sizeQuantity: null,
      sizeUnit: null,
      packCount: null,
    });
  });

  test('a read that found nothing is the four nulls the stub also answers', () => {
    expect(
      packageReadFactsOf({
        name: null,
        measureQuantity: null,
        measureUnit: null,
        packCount: null,
      }),
    ).toEqual(NO_PACKAGE_READ_FACTS);
  });
});

describe('the line-less call (readPackageFront)', () => {
  test('makes exactly ONE tracked call, with no line and the line-less schema', async () => {
    const calls: RecordedCall[] = [];
    const result = await readPackageFront(PACKAGE_FRONT_JOB, {
      getTrackedProvider: fakeProvider(
        { content: packageFrontAnswer('hummus-tub-with-net-weight') },
        calls,
      ),
    });

    expect(calls).toHaveLength(1);
    // Billed to the same endpoint, and so to the same unified monthly budget,
    // as the with-line read (P2, D6): one usage label, one meter.
    expect(calls[0]!.userId).toBe('pg-user-1');
    expect(calls[0]!.endpoint).toBe(FRONT_OF_PACKAGE_AI_ENDPOINT);
    expect(calls[0]!.responseSchema).toBe(PACKAGE_FRONT_JSON_SCHEMA);
    expect(calls[0]!.messages).toEqual(buildFrontOfPackageMessages('aGVsbG8='));
    expect(calls[0]!.messages[0]!.content).not.toContain('matchesReceiptLine');
    // The same execution envelope: a person is waiting on this one too.
    expect(calls[0]!.maxOutputTokens).toBe(FRONT_OF_PACKAGE_MAX_OUTPUT_TOKENS);
    expect(calls[0]!.requestTimeoutMs).toBe(
      FRONT_OF_PACKAGE_REQUEST_TIMEOUT_MS,
    );
    expect(calls[0]!.retryTransientErrors).toBe(false);

    expect(result).toEqual({
      ok: true,
      facts: {
        nm: 'Sabra Classic Hummus',
        sizeQuantity: 10,
        sizeUnit: 'oz',
        packCount: null,
      },
      model: 'gemini-3.6-flash',
    });
  });

  test('RETHROWS the tracked provider’s HTTPException (a spent budget), unchanged', async () => {
    // The with-line read folds every failure into { ok: false } because its
    // caller records the scan without camera facts either way. This read has
    // nothing to fall back to, and "could not be read" would send a person to
    // retake a photograph when their credits are simply gone.
    const calls: RecordedCall[] = [];
    const spent = new HTTPException(429, {
      message:
        "You've used all 500 of your monthly AI credits. Resets in 3 days.",
      cause: { limitCents: 500, usedCents: 500, remainingCents: 0 },
    });
    let thrown: unknown;
    try {
      await readPackageFront(PACKAGE_FRONT_JOB, {
        getTrackedProvider: fakeProvider({ throws: spent }, calls),
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(spent);
    expect(calls).toHaveLength(1);
  });

  test('a transport failure is retryable and an unusable answer is not', async () => {
    const thrown: RecordedCall[] = [];
    const transport = await readPackageFront(PACKAGE_FRONT_JOB, {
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
    const unusable = await readPackageFront(PACKAGE_FRONT_JOB, {
      getTrackedProvider: fakeProvider(
        { content: 'not json at all' },
        calls,
        usageErrors,
      ),
    });
    expect(unusable).toEqual({
      ok: false,
      error: 'Model output failed validation',
      retryable: false,
    });
    // Paid for, so the usage row is marked rather than left looking clean.
    expect(usageErrors).toEqual(['Front-of-package output failed validation']);
    expect(calls).toHaveLength(1);
  });

  test('an answer that carries a verdict anyway is a contract failure', async () => {
    // The wire schema did not ask for `matchesReceiptLine`; a model that
    // volunteers one has not followed the schema, and the parse refuses it as
    // it would any other unrequested key.
    const calls: RecordedCall[] = [];
    const usageErrors: string[] = [];
    const result = await readPackageFront(PACKAGE_FRONT_JOB, {
      getTrackedProvider: fakeProvider(
        { content: JSON.stringify(responseFor('hummus-tub-with-net-weight')) },
        calls,
        usageErrors,
      ),
    });
    expect(result.ok).toBe(false);
    expect(usageErrors).toHaveLength(1);
  });
});

describe('the line-less read under the stub (B.1)', () => {
  const realFlag = process.env.E2E_STUB_PARSE;
  afterEach(() => {
    if (realFlag === undefined) delete process.env.E2E_STUB_PARSE;
    else process.env.E2E_STUB_PARSE = realFlag;
  });

  test('issues no call and reads nothing, so a row of nulls is still held', async () => {
    process.env.E2E_STUB_PARSE = '1';
    const calls: RecordedCall[] = [];
    const result = await readPackageFront(PACKAGE_FRONT_JOB, {
      getTrackedProvider: fakeProvider(
        { content: packageFrontAnswer('hummus-tub-with-net-weight') },
        calls,
      ),
    });
    expect(calls).toHaveLength(0);
    // Nulls, never an invented name: the whole flow after this runs under the
    // stub with every value a person types recorded as typed.
    expect(result).toEqual({
      ok: true,
      facts: NO_PACKAGE_READ_FACTS,
      model: 'stub',
    });
  });
});
