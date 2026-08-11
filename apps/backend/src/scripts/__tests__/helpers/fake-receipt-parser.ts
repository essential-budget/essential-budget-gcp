/**
 * The seam that lets the receipt golden suite be tested at all.
 *
 * Every path that turns a measured identity rate into a PASS or a FAIL, and
 * the one that records a floor, sits behind `LiveReceiptParseRunner` - which
 * in production is a paid Gemini call the tests must never make. These fakes
 * answer with a fixed parse instead, and record what they were asked, so the
 * suite's aggregation and its exit code can be asserted from a unit test.
 */
import type {
  LiveReceiptParseAttempt,
  LiveReceiptParseInput,
  LiveReceiptParseRunner,
} from '../../../../scripts/lib/live-receipt-parse';

/** A pinned model id, so a recorded baseline can be checked for provenance. */
export const FAKE_RECEIPT_PARSE_MODEL = 'gemini-3.6-flash';

export type FakeReceiptParser = LiveReceiptParseRunner & {
  calls: number;
  /** Every input the suite handed over, in the order it did. */
  inputs: LiveReceiptParseInput[];
};

/** A parser that answers with a fixed parse, or fails like the provider does. */
export function fakeReceiptParser(
  parsed: Record<string, unknown> | null,
): FakeReceiptParser {
  const telemetry = {
    provider: 'gemini',
    model: FAKE_RECEIPT_PARSE_MODEL,
    latencyMs: 1,
    tokens: { prompt: 0, completion: 0, thinking: 0, total: 0 },
  };
  const parser: FakeReceiptParser = {
    provider: 'gemini',
    model: FAKE_RECEIPT_PARSE_MODEL,
    calls: 0,
    inputs: [],
    parse: async (input) => {
      parser.calls++;
      parser.inputs.push(input);
      return (
        parsed === null
          ? { succeeded: false, telemetry }
          : { succeeded: true, parsed, telemetry }
      ) as LiveReceiptParseAttempt;
    },
  };
  return parser;
}

/**
 * The two line shapes that matter to a fixture: a printed product code, and
 * D7's line that must carry NO quantity (an invented one is the defect).
 */
export const HUMMUS_LINE = {
  rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
  upc: '040822346130',
  quantity: 1,
};

export const TOWELS_LINE = {
  rawText: 'GV PREM 6M 194346066780 8.97 X',
  upc: '194346066780',
  quantity: null,
};

export const FIXTURE_MERCHANT = 'Test Store';

/** A parse of the throwaway fixture below, carrying the given lines. */
export function fixtureParse(
  lines: Array<Record<string, unknown>>,
): Record<string, unknown> {
  return { merchant: FIXTURE_MERCHANT, lineItems: lines };
}

/**
 * A throwaway fixture expectation asserting identity on the two lines above,
 * with or without a recorded floor.
 */
export function fixtureExpectation(
  thresholds: Record<string, number> | undefined,
): Record<string, unknown> {
  return {
    merchant: FIXTURE_MERCHANT,
    identity: {
      ...(thresholds
        ? {
            thresholds,
            measured: { upc: 1, quantity: 1 },
            measuredAt: '2026-08-09',
            measuredModel: 'gemini-3.5-flash-lite',
          }
        : {}),
      lines: [
        { anchor: 'SBR 8OZ PN', upc: '040822346130', quantity: 1 },
        { anchor: 'GV PREM 6M', upc: '194346066780', quantity: null },
      ],
    },
  };
}
