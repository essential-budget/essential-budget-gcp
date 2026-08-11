/**
 * The abbreviation a register prints for a product, as an identity KEY
 * (receipt identity plan, decision I2).
 *
 * WHY THIS EXISTS. The per-budget name memory (`receipt_product_names`,
 * migration 133) is keyed on the printed product code, and one chain in six
 * prints one. At Publix, Sprouts, The Fresh Market, Target and AutoZone the
 * user corrects a name, the correction is remembered against nothing, and the
 * next receipt repeats the error. The abbreviation itself is the missing key:
 * `GW ORG LS BLK BNS` is not a barcode, but Publix prints it identically on
 * every receipt, forever. It is not portable BETWEEN merchants (three sampled
 * chains print three incompatible code formats and three print none, D-075),
 * which is why the key it forms is always merchant-SCOPED (I7).
 *
 * WHAT THE KEY IS, EXACTLY (I2): the printed line, normalized, and NOTHING
 * else. Not the model's `name` - that is the very thing being corrected, so
 * keying on it would remember a correction against the mistake it fixes - and
 * never free text from a client.
 *
 * THE ONE PROPERTY IT MUST HAVE is that the same product prints the same key on
 * every visit. A register prints the product's DESCRIPTION and then, in
 * columns, what it worked out AT THE TILL: how many were rung up, the rate a
 * weighed item was priced at, the offer a multi-buy was priced under, the money,
 * and the tax marks. Every one of those changes between visits - the count when
 * you buy two instead of one, the price when the price changes, the offer when
 * the promotion ends - so every one of them is cut. What is left is what the
 * store printed about the PRODUCT.
 *
 * The cut is POSITIONAL, and that is the whole design. A number inside the
 * description is the package (`SBR 8OZ PN`, `TIDE 92 OZ`, `CHIPS 12 CT`), which
 * is stable per product and is part of its identity, so it stays. The same
 * number standing between the description and the money column is the COUNT
 * column, and it goes. What tells them apart is what follows: a size is printed
 * against its unit, a count against the price.
 *
 *   1. THE `@` PHRASE, WHEREVER IT SITS. `2.34 LB @ 0.58 /LB` is what the scale
 *      worked out this shop; `1 @ 10 FOR 10.00` is the promotion the line was
 *      priced under. The phrase is cut as a SPAN, not by truncating the line at
 *      it, because a deli or restaurant register prints its columns FIRST
 *      (`2 @ 3.97 CHEESEBURGER 7.94`) and those merchants are exactly the ones
 *      that print no product code, so the abbreviation is the only identity
 *      they have. Truncating would leave nothing of the product on the receipts
 *      that need this key most.
 *   2. THE MONEY COLUMNS AND THE MARKS THAT TRAIL THEM. A register prints up to
 *      two money columns (a unit price and an extended price) and up to two
 *      marks after them (`4.49 T F` at Publix, `19.99 P` at AutoZone, `2.97 N`
 *      at Walmart).
 *   3. THE COUNT COLUMN. A bare whole number immediately before the money
 *      (`EMPANADAS 3 6.75`) or leading the line (`3 TACOS 6.75`,
 *      `QTY 3 TACOS 6.75`) is how many were rung up.
 *
 * Then: upper-cased and whitespace-collapsed, so column padding and a
 * register's casing cannot split one product into two keys.
 *
 * SEPARATOR-INDEPENDENT, DELIBERATELY. `rawText` is documented as one printed
 * line, but nothing in the pipeline enforces that, and a model that folds a
 * continuation line into the same field would hand this function
 * `... 2.34 lb @ 0.58 /lb 1.36 O` with a space or with a newline. Runs of any
 * whitespace, newlines included, are one separator here, and the cut above
 * removes the continuation's per-visit detail wherever it appears - so the key
 * does not depend on a shape this module cannot control. An earlier version
 * kept only the text before the first newline, which left the same detail in
 * the key whenever the join used a space.
 *
 * WHAT IT DELIBERATELY DOES NOT STRIP. A trailing letter group is removed only
 * when a money column sits immediately in front of it. Publix prints
 * `VEGGIE COMBO BRW R 7.99 T F`, whose product name ENDS in a one-letter word,
 * and it prints `GW ORG L/S KDNY BN` with no price at all (the promo line below
 * carries it). A rule that stripped short trailing tokens on their own would
 * eat the `R` and the `BN` and collapse distinct products together, so the
 * price is what licenses the strip. A mark printed BEFORE the price (Walmart's
 * `F`, Target's `T`) is left in place for the same reason: it is stable per
 * product, and reaching past the money column to remove it costs more than it
 * buys.
 *
 * The token shapes come from the shared printed-line vocabulary, the same one
 * `receipt-line-quantity.ts` reads counts with, so the two answers about one
 * line cannot drift apart.
 *
 * Pure, dependency-free and shared, so the value written by a correction and
 * the value looked up on the next scan can never be computed two ways.
 */

import {
  isPrintedCountToken,
  isPrintedMarkToken,
  isPrintedMoneyToken,
  isPrintedUnitToken,
  printedAtPhraseSpan,
  tokenizePrintedLine,
} from './receiptPrintedLine';

/**
 * Below this a key cannot discriminate: one or two characters of OCR debris
 * would name an unrelated product. Counted over non-space characters, so a pair
 * of stray marks (`T F`) cannot reach the floor on its separator. Mirrors the
 * 3-character floor the merchant matcher already applies to a normalized
 * signal.
 */
const MIN_ABBREVIATION_LENGTH = 3;

/**
 * Above this the text is not a product line: no register prints a product
 * abbreviation this long, so the value is a whole receipt or a block of OCR
 * that landed in one field. Storing nothing beats storing a key that will
 * never match anything again.
 */
const MAX_ABBREVIATION_LENGTH = 120;

/**
 * How many tax marks may trail the money column. Publix prints two (`4.49 T F`);
 * nothing sampled prints three, and a higher bound would start eating words.
 */
const MAX_TRAILING_MARKS = 2;

/**
 * How many money columns a product line may print: the unit price and the
 * extended price (`TIDE 92 OZ 5.99 11.97`). A third is not a shape any sampled
 * register prints, and allowing one would start eating the description.
 */
const MAX_MONEY_COLUMNS = 2;

/** The printed label some registers put in front of the count column. */
const COUNT_LABEL = 'QTY';

/**
 * The line with the `@` phrase removed, leaving what was printed on either side
 * of it.
 *
 * The phrase does not always TRAIL the description. A deli, restaurant or
 * weighed-produce register prints it first (`2 @ 3.97 CHEESEBURGER 7.94`,
 * `2.34 LB @ 0.58 /LB BANANAS 1.36`), and cutting the line AT the phrase would
 * throw the product away on exactly those merchants - the ones that print no
 * product code, whose only possible key is this one. So the phrase is excised
 * and the rest closes up, which is what makes
 * `2 @ 3.97 CHEESEBURGER 7.94` and `CHEESEBURGER 3.97` one key.
 *
 * A `QTY` label immediately in front of the phrase goes with it. It labels the
 * count the phrase carried away, and a register that prints it only when more
 * than one was rung up would otherwise key the same product two ways.
 */
function cutPrintedAtPhrase(tokens: string[]): string[] {
  const phrase = printedAtPhraseSpan(tokens);
  if (phrase === null) return tokens;
  const start =
    phrase.start > 0 && tokens[phrase.start - 1] === COUNT_LABEL
      ? phrase.start - 1
      : phrase.start;
  return [...tokens.slice(0, start), ...tokens.slice(phrase.end)];
}

/**
 * Could this token be part of what the store printed about the PRODUCT?
 *
 * A key made only of the till's own furniture is worse than no key: `QTY` on
 * its own clears the length floor, so every product at a register that prints
 * that label would key to the same string and one correction would be shown on
 * every future line. The same goes for a residue of bare tax marks and for
 * digits with no word in them. At least one token has to be a WORD - letters,
 * longer than a mark, and not the count label - or the line gets no key at all,
 * exactly as a line with no printed product code gets no code key.
 *
 * Tokens reaching here are already upper-cased.
 */
function isPrintedNameToken(token: string): boolean {
  return (
    token !== COUNT_LABEL && !isPrintedMarkToken(token) && /[A-Z]/.test(token)
  );
}

/**
 * Where the per-visit tail begins: the money columns, the marks trailing them,
 * and the count column the money belongs to.
 *
 * The money is what LICENSES the cut. Without a price on the line, trailing
 * letters are part of the product's printed name (`GW ORG L/S KDNY BN`) and a
 * trailing number is part of its description, so nothing is removed.
 */
function cutPrintedMoneyTail(tokens: string[], end: number): number {
  let cut = end;
  let marks = 0;
  while (
    cut > 0 &&
    marks < MAX_TRAILING_MARKS &&
    isPrintedMarkToken(tokens[cut - 1]!)
  ) {
    cut -= 1;
    marks += 1;
  }
  let money = 0;
  while (
    cut > 0 &&
    money < MAX_MONEY_COLUMNS &&
    isPrintedMoneyToken(tokens[cut - 1]!)
  ) {
    cut -= 1;
    money += 1;
  }
  if (money === 0) return end;
  // The bare whole number the money column was computed from is the count.
  if (cut > 0 && isPrintedCountToken(tokens[cut - 1]!)) cut -= 1;
  return cut;
}

/**
 * Where the description begins, past the count column a restaurant or deli
 * register prints FIRST (`3 TACOS 6.75`, `QTY 3 TACOS 6.75`).
 *
 * A leading number followed by a UNIT is a size, not a count (`12 CT SODA`), and
 * a count with nothing after it is the whole line, so neither is cut.
 */
function cutPrintedLeadingCount(tokens: string[], end: number): number {
  const first = tokens[0] === COUNT_LABEL ? 1 : 0;
  if (first >= end || !isPrintedCountToken(tokens[first]!)) return 0;
  const next = tokens[first + 1];
  if (first + 1 >= end || next === undefined || isPrintedUnitToken(next)) {
    return 0;
  }
  return first + 1;
}

/**
 * The identity key a receipt line's printed text forms, or `null` when the line
 * carries none usable.
 *
 * `null` (never a fallback string) for: a non-string, text that is blank once
 * normalized, a line that is only a price, a residue with no product word left
 * in it, and text outside the length bounds.
 * A caller that gets `null` writes and reads no abbreviation key, exactly as a
 * line with no printed product code writes no code key.
 */
export function normalizeReceiptLineAbbreviation(
  rawText: string | null | undefined,
): string | null {
  if (typeof rawText !== 'string') return null;

  const tokens = tokenizePrintedLine(rawText.toUpperCase());
  if (tokens.length === 0) return null;

  // 1. the `@` phrase (a weighed rate, a multi-buy offer), wherever it sits.
  const described = cutPrintedAtPhrase(tokens);
  // 2. the money columns, their trailing marks, and the count they were
  //    computed from. 3. the count column printed ahead of the description.
  const end = cutPrintedMoneyTail(described, described.length);
  const start = cutPrintedLeadingCount(described, end);
  const kept = described.slice(start, end);

  if (!kept.some(isPrintedNameToken)) return null;
  const key = kept.join(' ');
  const significant = key.replace(/ /g, '').length;
  if (
    significant < MIN_ABBREVIATION_LENGTH ||
    key.length > MAX_ABBREVIATION_LENGTH
  ) {
    return null;
  }
  return key;
}
