/**
 * The vocabulary of a printed receipt line: what its TOKENS are, and which of
 * them describe the visit rather than the product.
 *
 * WHY THIS EXISTS. Two features read the same printed line and used to answer
 * from two private parsers. `receipt-line-quantity.ts` asks "does the line
 * state this number as a count or a measure?" (D7: a wrong count is a wrong
 * unit price for every user of that product). `receiptLineAbbreviation.ts` asks
 * "which part of this line is the product's identity?" (a key that moves
 * between visits remembers a correction against nothing). The questions differ,
 * but the reading underneath them is one reading - a count is the same shape in
 * both, and the multi-buy offer that must not be read as a count is the same
 * offer that must not enter an identity key. Written twice they drift, and the
 * drift is invisible: each parser stays green on its own tests while the two
 * disagree about the same line.
 *
 * So the SHAPES live here, once, and each caller applies its own policy on top.
 * Nothing in this module decides anything: it recognizes tokens and returns
 * positions.
 *
 * Everything is judged on what is PRINTED, never on what the product is likely
 * to be. Pure, dependency-free apart from the unit table, and fixture-testable.
 */

import { normalizeReceiptUnit } from './receiptUnits';

/**
 * A whole number printed on its own, which is the shape of a COUNT. Three
 * digits is deliberate: it keeps a printed item code (12-14 digits) and a store
 * or transaction number out, and no grocery line records a four-digit count.
 *
 * Requiring the token to carry NO decimal part is what separates the count
 * column from the money columns: a register prints a count as `3` and a price
 * as `3.00`, so an invented count cannot be corroborated by a price that
 * happens to have the same value.
 */
const COUNT_INTEGER = /^(\d{1,3})$/;

/**
 * A measured number printed on its own (`2.34`). Money is written this way too,
 * so it only counts in a measure position - against `@` or a unit.
 */
const MEASURE_NUMBER = /^(\d{1,3}[.,]\d{1,3})$/;

/** A number written against its unit, the way a size prints: `8OZ`, `2.34LB`. */
const NUMBER_WITH_UNIT = /^(\d{1,3}(?:[.,]\d{1,3})?)([A-Za-z]{1,6})$/;

/**
 * A printed money column: an optional sign or currency symbol, digits with
 * optional thousands separators, and exactly two decimal places, in either the
 * `1,234.56` or the `1.234,56` convention (the euro fixture prints the second,
 * and `readPrintedTaxability` already reads both). The two decimals are what
 * keep a printed product code (`040822346130`) and a pack size (`16OZ`) from
 * being mistaken for a price.
 */
const MONEY_TOKEN =
  /^-?\$?\d{1,3}(?:,\d{3})*\.\d{2}-?$|^-?\$?\d+\.\d{2}-?$|^-?\$?\d{1,3}(?:\.\d{3})*,\d{2}-?$/;

/**
 * A printed tax / eligibility mark: one or two letters. Sampled registers print
 * `T`, `F`, `N`, `O`, `X`, `P` and `FN`.
 */
const MARK_TOKEN = /^[A-Za-z]{1,2}$/;

/**
 * The per-unit a rate is quoted against, printed as a slash and a unit
 * (`0.58 /LB`). The letters must be a unit the app knows, so a slash inside a
 * product name (`GW ORG L/S KDNY BN`) is not mistaken for one.
 */
const PER_UNIT_TOKEN = /^\/([A-Za-z]{1,6})$/;

/** How close two printed numbers must be to be the same number. */
const PRINTED_QUANTITY_EPSILON = 0.001;

/** A run of tokens, as a half-open range into the token list. */
export interface PrintedSpan {
  /** The first token in the run. */
  start: number;
  /** One past the last token in the run. */
  end: number;
}

/** One printed number the line states as a count or a measure, and where. */
export interface PrintedQuantityToken {
  /** Index into the token list this was read from. */
  index: number;
  value: number;
}

/**
 * The line's tokens, in printed order.
 *
 * Runs of ANY whitespace separate tokens, newlines included. A parse that folds
 * a continuation line into the same `rawText` therefore tokenizes identically
 * whether it joined the two with a space or a newline, which is what keeps
 * every reader below independent of a shape we do not control.
 */
export function tokenizePrintedLine(rawText: string): string[] {
  return rawText.trim().split(/\s+/).filter(Boolean);
}

/** Is this token a printed money column? */
export function isPrintedMoneyToken(token: string): boolean {
  return MONEY_TOKEN.test(token);
}

/** Is this token a printed tax / eligibility mark? */
export function isPrintedMarkToken(token: string): boolean {
  return MARK_TOKEN.test(token);
}

/** Is this token a whole number standing on its own, the shape of a count? */
export function isPrintedCountToken(token: string): boolean {
  return COUNT_INTEGER.test(token);
}

/** Is this token a bare decimal, the shape of a measure (and of money)? */
export function isPrintedMeasureNumberToken(token: string): boolean {
  return MEASURE_NUMBER.test(token);
}

/** Is this token a unit the app recognizes (`LB`, `OZ`, `CT`)? */
export function isPrintedUnitToken(token: string): boolean {
  return normalizeReceiptUnit(token) !== null;
}

/** Is this token the per-unit a rate is quoted against (`/LB`)? */
export function isPrintedPerUnitToken(token: string): boolean {
  const perUnit = PER_UNIT_TOKEN.exec(token);
  return perUnit !== null && isPrintedUnitToken(perUnit[1]!);
}

/**
 * The number in a token that glues a number to a REAL unit (`8OZ`, `2.34LB`),
 * or null. A number glued to letters that are not a unit (`6M`, `4X`, `12PK`)
 * is a package descriptor, not a measure, and reads as null here.
 */
export function readPrintedGluedMeasure(token: string): number | null {
  const glued = NUMBER_WITH_UNIT.exec(token);
  if (!glued || !isPrintedUnitToken(glued[2]!)) return null;
  return toPrintedNumber(glued[1]!);
}

/** A printed number, however it wrote its decimal separator. */
export function toPrintedNumber(printed: string): number | null {
  const value = Number(printed.replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

/** Do two printed numbers state the same amount? */
export function printedNumbersMatch(a: number, b: number): boolean {
  return Math.abs(a - b) < PRINTED_QUANTITY_EPSILON;
}

/** The word a register prints between a multi-buy's count and its price. */
const OFFER_JOINER = 'FOR';

/**
 * The MULTI-BUY OFFER a line was priced under, as the span `N FOR PRICE`, or
 * null when the line prints no such offer.
 *
 * The shape is `COUNT @ N FOR PRICE`: `1 @ 2 FOR 3.00` at Sprouts and
 * `1 @ 10 FOR 10.00` at Publix, both verified on real receipts, and present at
 * three of the six chains sampled. The number actually rung up is the one
 * BEFORE the `@`; `N FOR PRICE` is the promotion the line was priced under.
 *
 * RECOGNIZED AT FIXED OFFSETS FROM THE `@`, never by searching the line for the
 * word `FOR`. Both are load-bearing, in opposite directions:
 *
 *   - A count reader that takes the offer `N` as a count corroborates a
 *     quantity of 2 (or 10) on a line where one item was bought, a unit price
 *     wrong by exactly that factor - the D7 failure this reading exists to
 *     prevent, arriving through the one shape the count/money split cannot tell
 *     apart, since the offer count is printed as a bare integer exactly like a
 *     real count.
 *   - An identity reader excises this span, so a `FOR` recognized anywhere else
 *     cuts the PRODUCT out of its own key. `FOR` is an ordinary English word
 *     that appears in real descriptions (`MEAL FOR 2 PEOPLE`,
 *     `SOUP FOR ONE PERSON`), and a scan that accepted it mid-description
 *     reduced two different deli products to the one word trailing it - a
 *     collision that shows a correction saved on one product on a different
 *     one. So `FOR` counts only where the offer actually prints it: two tokens
 *     past the `@`, with a bare count between them.
 *
 * Deliberately scoped to that full shape, leading count and `@` included. A
 * bare `3 FOR 5.00` with no leading count is genuinely ambiguous about how many
 * were bought, and refusing it would delete counts receipts really print. Only
 * the verified shape is refused; anything else is left where it was.
 *
 * The span runs THROUGH the offer price when the register printed one, so a
 * reader excising it takes the whole promotion and leaves no `FOR` behind.
 */
export function multiBuyOfferSpan(tokens: string[]): PrintedSpan | null {
  const at = tokens.indexOf('@');
  if (at < 1 || !isPrintedCountToken(tokens[at - 1]!)) return null;
  const offerCount = tokens[at + 1];
  const joiner = tokens[at + 2];
  if (
    offerCount === undefined ||
    !isPrintedCountToken(offerCount) ||
    joiner === undefined ||
    joiner.toUpperCase() !== OFFER_JOINER
  ) {
    return null;
  }
  const offerPrice = tokens[at + 3];
  return { start: at + 1, end: offerPrice === undefined ? at + 3 : at + 4 };
}

/**
 * Token positions inside that offer that belong to the PROMOTION rather than to
 * the count: the offer count itself, and the offer price.
 *
 * The offer PRICE is skipped alongside the offer count because a whole-dollar
 * offer (`2 FOR 3`) prints its price with no decimal, which is indistinguishable
 * from a count on its own. The `FOR` between them is a word, never a quantity
 * candidate, so it is not listed here - a reader that needs the whole phrase
 * (an identity key) takes the SPAN, not these positions.
 */
export function multiBuyOfferIndices(tokens: string[]): Set<number> {
  const offer = multiBuyOfferSpan(tokens);
  if (offer === null) return new Set<number>();
  const skip = new Set<number>([offer.start]);
  // `N FOR PRICE` is three tokens; a truncated `N FOR` printed no price.
  if (offer.end - offer.start === 3) skip.add(offer.end - 1);
  return skip;
}

/**
 * Where the `@` PHRASE begins and ENDS, or null when the line prints no `@`.
 *
 * A register uses `@` for the two things it works out at the till: the rate on
 * a weighed line (`2.34 LB @ 0.58 /LB`) and the offer a multi-buy was priced
 * under (`1 @ 10 FOR 10.00`). Both are per-visit by construction - the weight
 * differs every shop and the offer runs for a week - so the phrase is what a
 * reader that wants the PRODUCT has to drop.
 *
 * It is returned as a SPAN, not as a single position, because the phrase does
 * not always trail the description. A deli or restaurant register prints its
 * columns FIRST (`2 @ 3.97 CHEESEBURGER 7.94`, `2.34 LB @ 0.58 /LB BANANAS
 * 1.36`), and those merchants are exactly the ones that print no product code,
 * so the abbreviation is the only identity they have. A reader that truncated
 * the line AT the phrase would discard everything the store printed about the
 * product on precisely the receipts that need it most.
 *
 * `start` covers the quantity the phrase is about, not just the `@`: the count
 * before it (`1 @`), or the measure and its unit (`2.34 LB @`, `2.34LB @`).
 * `end` is one past the terms the `@` introduces:
 *
 *   - a RATE, a bare decimal, with the per-unit it is quoted against when the
 *     register prints one (`@ 0.58 /LB`, `@ 3.97`). Only a decimal is taken as
 *     the rate: a register prints money with its cents, so a bare integer after
 *     `@` is some other column and stopping short of it keeps it in the key
 *     rather than eating a word;
 *   - or the OFFER TERMS of a multi-buy, whose extent `multiBuyOfferSpan`
 *     already reports (`@ 10 FOR 10.00`). That shape is recognized only at its
 *     fixed offsets, so a `FOR` printed inside a description
 *     (`1 @ 24.99 MEAL FOR 2 PEOPLE 24.99`) does not end the phrase here and
 *     the rate reading below applies instead - the description is the product,
 *     and cutting to a `FOR` inside it would key two products the same.
 *
 * Only the first `@` on the line is considered.
 */
export function printedAtPhraseSpan(tokens: string[]): PrintedSpan | null {
  const at = tokens.indexOf('@');
  if (at < 0) return null;
  return {
    start: printedAtPhraseStart(tokens, at),
    end: printedAtPhraseEnd(tokens, at),
  };
}

/** The quantity the `@` is about, or the `@` itself when none precedes it. */
function printedAtPhraseStart(tokens: string[], at: number): number {
  if (at < 1) return at;
  const before = tokens[at - 1]!;
  if (isPrintedCountToken(before) || readPrintedGluedMeasure(before) !== null) {
    return at - 1;
  }
  if (
    isPrintedUnitToken(before) &&
    at > 1 &&
    isPrintedMeasureNumberToken(tokens[at - 2]!)
  ) {
    return at - 2;
  }
  return at;
}

/** One past the rate (with its per-unit) or the offer terms the `@` introduces. */
function printedAtPhraseEnd(tokens: string[], at: number): number {
  const offer = multiBuyOfferSpan(tokens);
  if (offer !== null) return offer.end;
  const rate = tokens[at + 1];
  if (
    rate === undefined ||
    !(isPrintedMoneyToken(rate) || isPrintedMeasureNumberToken(rate))
  ) {
    return at + 1;
  }
  const perUnit = tokens[at + 2];
  if (perUnit !== undefined && isPrintedPerUnitToken(perUnit)) return at + 3;
  return at + 2;
}

/**
 * Every number the line states as a count or a measure, with its position, in
 * printed order.
 *
 * Three shapes are accepted, because those are the shapes a register prints:
 *
 *   - A WHOLE number standing on its own, anywhere on the line: `2 @ 3.97`,
 *     `QTY 3`, `3 TACOS 6.75`, and the column layout `EMPANADAS  3  6.75`. The
 *     position varies by register, so position is not required - what is
 *     required is that the number stands alone and carries no decimal, which
 *     is what a count looks like and what a price does not.
 *   - A MEASURED number against `@` or a unit: `2.34 lb @ 0.58 /lb`. A bare
 *     decimal is money far more often than it is a measure, so it only counts
 *     in that position (`0.58 /lb` is a rate, and stays out).
 *   - A number written against a REAL physical unit, glued or spaced: `8OZ`,
 *     `2.34 LB`, `12 CT`. The unit must be one `normalizeReceiptUnit` knows,
 *     which is exactly what separates a measure from a pack claim.
 *
 * Two shapes are deliberately refused. A number glued to letters that are NOT a
 * unit - `6M`, `4X`, `12PK` (`pk` is deliberately unrecognized: a pack of
 * unknown size is not comparable per item) - because that is a package
 * descriptor read as how many were bought. And the offer terms of a multi-buy
 * line, `1 @ 2 FOR 3.00`, where the count is the number before the `@` and the
 * rest is the promotion (see `multiBuyOfferIndices`).
 *
 * The reader errs toward ACCEPTING. A number it accepts only ever lets a
 * claimed quantity stand, so a false accept leaves the pipeline exactly where
 * it was before this check existed, while a false refusal deletes a count the
 * receipt really printed.
 */
export function readPrintedQuantityTokens(
  tokens: string[],
): PrintedQuantityToken[] {
  const offer = multiBuyOfferIndices(tokens);
  const found: PrintedQuantityToken[] = [];
  for (const [index, token] of tokens.entries()) {
    if (offer.has(index)) continue;
    if (NUMBER_WITH_UNIT.test(token)) {
      const value = readPrintedGluedMeasure(token);
      if (value !== null) found.push({ index, value });
      continue;
    }
    if (isPrintedCountToken(token)) {
      const value = toPrintedNumber(token);
      if (value !== null) found.push({ index, value });
      continue;
    }
    if (!isPrintedMeasureNumberToken(token)) continue;
    const next = tokens[index + 1];
    if (next === '@' || (next !== undefined && isPrintedUnitToken(next))) {
      const value = toPrintedNumber(token);
      if (value !== null) found.push({ index, value });
    }
  }
  return found;
}
