/**
 * Intra-receipt product identity: does one scan contradict ITSELF about a
 * brand? (scan accuracy S4, decision D5 tier A.)
 *
 * The printed product code is not only an identifier for one line. A GTIN
 * begins with a GS1 COMPANY PREFIX, which is issued to one brand owner, so two
 * lines whose codes share that prefix were sold by the same company. That is
 * evidence the receipt carries about itself, available with no registry, no
 * network call and no external product database (tier B, deliberately out of
 * scope).
 *
 * That evidence comes in two strengths, and this module keeps them APART
 * because only one of them is strong enough to cost a user a trip through
 * review.
 *
 * 1. CONTRADICTION - the same printed code read as two different brands. One
 *    code is one product and one product has one brand, so the FACT is a flat
 *    impossibility rather than a suspicion, and it blocks auto-file
 *    (`validateParseResult`), which routes the receipt to review: the one place
 *    a human looks. Deciding whether two READINGS name two brands is not flat,
 *    though - it is a comparison of two strings, and `brandsAgree` is the
 *    heuristic that makes it. It reconciles the ways one brand gets written
 *    down (spacing, an apostrophe, an accent, a possessive S, the register's
 *    own initials) and it cannot reconcile a NICKNAME with a legal name
 *    ("Coke" against "Coca-Cola"), which shares no word to compare. That
 *    residual is a FALSE contradiction and it costs a correct receipt a review
 *    trip, so the comparison is deliberately generous in the other direction:
 *    a missed contradiction only leaves the pipeline where it was before this
 *    check existed.
 *
 * 2. PREFIX DISAGREEMENT - two DIFFERENT codes under one company prefix, where
 *    one brand reading is corroborated by its own printed text and the other is
 *    not. This is the D-073 shape: `GV PREM 6M` (`194346066780`) prints `GV`,
 *    unambiguously Great Value, while `DISPSTORBAGS` (`194346136460`) prints
 *    nothing about its maker, so a model naming it reaches for the famous
 *    storage-bag brand and answers "Ziploc". It is REPORTED and measured, and
 *    it deliberately does NOT block auto-file.
 *
 * WHY THE SECOND TIER CANNOT BLOCK. A company prefix identifies the brand
 * OWNER, not the brand NAME, and large owners hold many brands. Procter &
 * Gamble's `0037000` covers Tide, Cascade, Bounty, Charmin and Dawn - and a
 * register abbreviates most of them past recognition (`CHRMN`, `DWN`, `BNTY`).
 * So the ordinary correct receipt
 *
 *     BOUNTY PPR TWL  037000112233   <- prints its brand: corroborated
 *     CHRMN ULTRA 12R 037000445566   <- prints an abbreviation nothing matches
 *
 * has exactly the shape the rule fires on: one corroborated brand, one
 * uncorroborated sibling, two different brands, BOTH READ CORRECTLY. There is
 * no test available here that separates it from the "Ziploc" case, because the
 * separating fact - Bounty and Charmin share an owner, Ziploc and Great Value
 * do not - is precisely the brand-to-owner mapping tier B would supply and this
 * module has by construction rejected. Blocking on it would push the most
 * ordinary multi-brand grocery receipt into review for being correct, and a
 * receipt parked in review is also withheld from the community price dataset
 * until its owner opens it (`receipt-contribution.job.ts` requires
 * `needs_review = false`). So the tier is measured on the golden fixtures
 * first; promoting it to a blocking check needs a measured false-positive rate,
 * not an argument.
 *
 * Where NEITHER side is corroborated nothing pins anything, and a disagreement
 * between two unsupported reads is not evidence (D4: agreement between guesses
 * measures determinism, not truth - and so does disagreement).
 *
 * Pure and fixture-testable: no I/O, no provider, no database.
 */

import { isPrintedProductCode } from '@my-eb-app/shared';

/** One parsed line, reduced to what an identity check reads. */
export interface ReceiptIdentityLine {
  lineNo: number;
  rawText: string;
  upc: string | null;
  brand: string | null;
}

/**
 * The digits of a printed GTIN, right-aligned into the 13-digit form.
 *
 * The alignment unifies EXACTLY ONE thing: a UPC-A and its EAN-13 form. UPC-A
 * (12) is a GTIN-13 with an implied leading zero, so restoring that zero makes
 * the two printed forms of ONE consumer unit the same 13-digit value.
 *
 * A GTIN-14 does NOT come back to its consumer unit this way, and the blocking
 * tier depends on knowing that. A GTIN-14 is a packaging-level indicator digit,
 * then the consumer unit's first 12 digits, then a check digit RECOMPUTED over
 * those shifted positions - so dropping the indicator returns the same company
 * digits in the same positions but not the consumer unit's own check digit.
 * `toGtin13('10040822346136')` is `'0040822346136'`, while the consumer unit
 * `toGtin13('040822346130')` is `'0040822346130'`. So a case pack lands in the
 * same COMPANY group as its consumer unit (`companyPrefixOf` reads only the
 * leading 7 digits, which do match) but never at the same 13-digit value. Since
 * the blocking tier compares whole 13-digit values, a case pack read as one
 * brand beside its consumer unit read as another can only ever be a PREFIX
 * DISAGREEMENT, never a CONTRADICTION. Anything keyed on this value later (a
 * "same product, two unit prices" check, say) inherits that limit and must not
 * assume pack levels collapse here; unifying them needs the indicator dropped
 * AND the check digit recomputed for the 13-digit form.
 *
 * This is ALIGNMENT for comparison, not the zero padding D1 forbids: nothing
 * here is stored, and the value written to the column stays exactly as printed.
 *
 * Null for anything that is not a printed GTIN - including a produce PLU,
 * which is an IFPS commodity code with no brand owner at all (every grower's
 * yellow bananas print 4011).
 */
export function toGtin13(code: unknown): string | null {
  if (!isPrintedProductCode(code)) return null;
  if (code.length === 12) return `0${code}`;
  if (code.length === 13) return code;
  if (code.length === 14) return code.slice(1);
  return null;
}

/**
 * How many leading digits of the GTIN-13 form are used as the company key.
 *
 * A GS1 company prefix is variable length (6 to 12 digits) and only the GS1
 * registry knows where it ends, so this is the SHORTEST it can be: 7 digits in
 * GTIN-13 terms, which is a GS1 US prefix (`0` plus the six digits a US
 * register prints). That is a real trade-off in BOTH directions, not a free
 * conservative choice:
 *
 *   - Too LONG splits a company that holds a short prefix into separate groups
 *     and misses the very case this exists for (Walmart's `0194346`).
 *   - Too SHORT over-groups, and over-grouping DOES raise false prefix
 *     disagreements. `0850002` is one GS1 US allocation block whose 10-digit
 *     prefixes (`850002xxx`) are issued to as many as a thousand unrelated
 *     companies, so a Siete line and a Yellowbird line land in one group and
 *     disagree while both are read correctly. (An earlier version of this
 *     comment claimed over-grouping "cannot by itself raise a conflict". That
 *     was wrong; `assessBrandConsistency` has a test pinning the Siete /
 *     Yellowbird case so the cost of this constant is visible.)
 *
 * The short key is still the right choice, because the two tiers pay very
 * different prices for it. The BLOCKING tier compares whole codes and never
 * reads this constant at all, so no over-group can send a receipt to review.
 * The cost of an over-group falls entirely on the advisory tier, where it is a
 * noisier measured number rather than anything a user sees.
 */
export const COMPANY_PREFIX_LENGTH = 7;

/**
 * GS1 prefixes reserved for RESTRICTED CIRCULATION: codes a retailer assigns
 * inside its own four walls (variable-measure meat and deli labels, in-store
 * numbers). They identify no brand owner and are reused across unrelated
 * products, so two lines sharing one are not siblings.
 */
const RESTRICTED_CIRCULATION = [/^02\d/, /^04\d/, /^2\d\d/] as const;

/**
 * The company key two lines must share to be siblings, or null when the line's
 * code identifies no brand owner (no code, a PLU, a store-assigned code, or a
 * code that is all zeros in its company positions - which is how a PLU printed
 * into a 12-digit field arrives, `000000004011`).
 */
export function companyPrefixOf(code: unknown): string | null {
  const gtin13 = toGtin13(code);
  if (gtin13 === null) return null;
  const gs1Prefix = gtin13.slice(0, 3);
  if (RESTRICTED_CIRCULATION.some((range) => range.test(gs1Prefix)))
    return null;
  const key = gtin13.slice(0, COMPANY_PREFIX_LENGTH);
  return /^0+$/.test(key) ? null : key;
}

/**
 * Words of a printed or written phrase, upper-cased and folded to plain
 * letters.
 *
 * Two things a brand is written with are deliberately NOT word separators:
 *
 *   - The APOSTROPHE, which is removed rather than split on, so "L'Oreal" is
 *     one word (`LOREAL`) that the printed `LOR` is a prefix of, and "Sweet
 *     Baby Ray's" keeps three words whose initials are the printed `SBR`.
 *   - An ACCENT, which is folded away (canonical decomposition, then the
 *     combining marks dropped). A model writes a brand the way the brand
 *     spells it - "Nestlé", "L'Oréal", "Häagen-Dazs" - while a register prints
 *     ASCII, and a receipt often carries both spellings for one product. An
 *     earlier version split on everything outside `A-Z0-9`, which made the
 *     accent a BOUNDARY: "Nestlé" reduced to `NESTL`, "L'Oréal" to `LOR`+`AL`
 *     (initials `LA`), "Häagen-Dazs" to `H`+`AGEN`+`DAZS`, and none of them
 *     reconciled with their own ASCII spelling. On one printed code that was a
 *     blocking CONTRADICTION against a correct receipt.
 *
 * Splitting on non-letters rather than on non-ASCII also keeps a letter that
 * carries no decomposition (`Ø`, `Ł`) inside its word instead of shattering the
 * name around it.
 */
export function identityWords(value: string): string[] {
  return value
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toUpperCase()
    .replace(/['‘’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0);
}

/** First letter of each word: how a register abbreviates a brand (GV, SBR). */
function initialsOf(words: readonly string[]): string {
  return words.map((word) => word[0]!).join('');
}

/**
 * The first printed word carrying a letter: the head of the DESCRIPTION, which
 * is where a register puts a brand it has abbreviated to two characters.
 *
 * Leading digits are skipped, because plenty of registers print the item code
 * or a department number ahead of the description (`194346066780 GV PREM 6M`).
 */
function leadWordOf(printedWords: readonly string[]): string | null {
  for (const word of printedWords) {
    if (/[A-Z]/.test(word)) return word;
  }
  return null;
}

/**
 * Is this brand SUPPORTED by the text the line actually prints?
 *
 * Receipts abbreviate hard, so support takes the three forms a register uses:
 * the brand's initials as a token (`GV` for Great Value, `SBR` for Sweet Baby
 * Ray's), a printed token that a brand word begins with (`LOR` for L'Oreal,
 * `EQ` for Equate), and a printed token that begins with a brand word
 * (`CASCADE` in `CASCADE GEL`).
 *
 * TWO LENGTHS OF TOKEN ARE CONSTRAINED, for the same reason in both cases: a
 * short token is shared vocabulary rather than a name.
 *   - A SINGLE-character token is ignored outright. The food flag and the tax
 *     code are single letters, and every brand shares an initial with one of
 *     them sooner or later.
 *   - A TWO-character token counts only where the register actually abbreviates
 *     a brand: at the head of the description. Everywhere else on the line, two
 *     characters is the receipt's unit and pack vocabulary - `OZ`, `LB`, `CT`,
 *     `PK`, `EA`, `QT` - which says nothing about a maker and would otherwise
 *     "corroborate" Ozarka from `SPRNG WTR OZ 24PK` and Eagle Brand from
 *     `CNDNSD MLK EA`. That false support is worse than none, because a
 *     corroborated read is the thing that pins a sibling.
 * Three characters and up are evidence anywhere on the line: `LOR`, `SBR` and
 * `CASCADE` are names wherever they are printed.
 *
 * An unsupported brand is not wrong - most correct reads of an abbreviated line
 * are unsupported, which is the whole difficulty. It is simply not evidence,
 * and cannot pin a sibling.
 */
export function isBrandPrintedOnLine(brand: string, rawText: string): boolean {
  const words = identityWords(brand);
  if (words.length === 0) return false;
  const initials = initialsOf(words);
  const printedWords = identityWords(rawText);
  const leadWord = leadWordOf(printedWords);
  for (const token of printedWords) {
    if (token.length < 2) continue;
    if (token.length === 2 && token !== leadWord) continue;
    if (token === initials) return true;
    for (const word of words) {
      if (word.startsWith(token)) return true;
      if (word.length >= 3 && token.startsWith(word)) return true;
    }
  }
  return false;
}

/** Is `needle` a run of consecutive words inside `haystack`? */
function containsWordRun(
  haystack: readonly string[],
  needle: readonly string[],
): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let start = 0; start + needle.length <= haystack.length; start++) {
    if (needle.every((word, offset) => haystack[start + offset] === word)) {
      return true;
    }
  }
  return false;
}

/**
 * The shortest word a trailing `S` is treated as a SUFFIX of rather than as
 * part of the name. Below it the `S` is load-bearing (`GAS`, `LES`), and a
 * two-letter brand abbreviation must survive intact.
 */
const POSSESSIVE_MIN_LENGTH = 4;

/**
 * The comparable form of a brand's words: a trailing possessive or plural `S`
 * dropped, so "Kellogg's" (`KELLOGGS`, once `identityWords` has removed the
 * apostrophe) and "Kellogg" are the same name written two ways.
 */
function withoutPossessive(words: readonly string[]): string[] {
  return words.map((word) =>
    word.length >= POSSESSIVE_MIN_LENGTH && word.endsWith('S')
      ? word.slice(0, -1)
      : word,
  );
}

/**
 * Do two brand readings describe the same brand?
 *
 * Deliberately generous, because a disagreement is what costs the user a trip
 * through review. It reconciles the ways ONE brand gets written down:
 *   - "Great Value" and "Great Value Premium" (a run of words inside the other);
 *   - "GreatValue" and "Great Value" (the same letters, spaced differently);
 *   - "GV" and "Great Value" (the register's abbreviation of the other);
 *   - "Nestlé" and "Nestle", "L'Oréal" and "L'Oreal" (the accent and the
 *     apostrophe folded away by `identityWords`);
 *   - "Kellogg's" and "Kellogg" (a trailing possessive S, on a word long enough
 *     for the S to be a suffix rather than the name).
 *
 * This is a HEURISTIC, not a proof of difference, and it has a known residual:
 * a NICKNAME sharing no word with the name it abbreviates ("Coke" against
 * "Coca-Cola") does not reconcile, because telling that apart from two
 * genuinely different brands needs a brand-alias mapping - the external
 * knowledge tier B holds and this module refuses. On ONE printed code that
 * residual is a false CONTRADICTION that sends a correct receipt to review, so
 * `assessBrandConsistency` pins it in a test to keep the cost visible. Erring
 * the other way is cheap by comparison: a contradiction missed because this was
 * too generous leaves the pipeline exactly where it stood before the check
 * existed.
 */
export function brandsAgree(
  first: readonly string[],
  second: readonly string[],
): boolean {
  if (first.length === 0 || second.length === 0) return false;
  const firstWords = withoutPossessive(first);
  const secondWords = withoutPossessive(second);
  if (firstWords.join('') === secondWords.join('')) return true;
  if (
    containsWordRun(firstWords, secondWords) ||
    containsWordRun(secondWords, firstWords)
  ) {
    return true;
  }
  return (
    initialsOf(firstWords) === secondWords.join('') ||
    initialsOf(secondWords) === firstWords.join('')
  );
}

/** A line that carries both a brand owner and a brand reading to check. */
type BrandClaim = {
  lineNo: number;
  gtin13: string;
  words: string[];
  printed: boolean;
};

function toBrandClaim(line: ReceiptIdentityLine): BrandClaim | null {
  const gtin13 = toGtin13(line.upc);
  if (gtin13 === null || companyPrefixOf(line.upc) === null) return null;
  if (line.brand === null) return null;
  const words = identityWords(line.brand);
  if (words.length === 0) return null;
  return {
    lineNo: line.lineNo,
    gtin13,
    words,
    printed: isBrandPrintedOnLine(line.brand, line.rawText),
  };
}

/**
 * What a parse says about its own brand readings, split by how strong the
 * evidence is. See the module header for why the split exists.
 */
export interface BrandConsistency {
  /**
   * Line numbers where ONE printed code was read as two different brands. One
   * product cannot have two brands whatever either line prints, which is why
   * this tier - and only this tier - blocks auto-file. What counts as "two
   * different brands" is `brandsAgree`'s judgment: see its docstring for the
   * spellings it reconciles and the one class (a nickname) it cannot.
   */
  contradictions: number[];
  /**
   * Line numbers where a sibling under the same company prefix, corroborated by
   * its own printed text, reads a different brand. Real evidence, but a
   * multi-brand owner produces the same shape while both lines are CORRECT, so
   * this is measured (the golden suite) and never blocks.
   */
  prefixDisagreements: number[];
}

/**
 * Read a parse against itself: which lines disagree about a brand, and how
 * strong is the disagreement (D5 tier A)?
 *
 * Two lines are siblings when their codes share a company prefix. Among
 * siblings whose brands disagree:
 *   - the SAME product code on both is a CONTRADICTION (one product cannot be
 *     two brands, whatever either line prints);
 *   - different codes, with exactly one brand supported by its own printed
 *     text, is a PREFIX DISAGREEMENT (a corroborated read against a guess).
 *
 * Two supported reads under one prefix are an ordinary multi-brand company, and
 * two unsupported reads pin nothing. Both are silent in either list.
 */
export function assessBrandConsistency(
  lines: readonly ReceiptIdentityLine[],
): BrandConsistency {
  const groups = new Map<string, BrandClaim[]>();
  for (const line of lines) {
    const claim = toBrandClaim(line);
    if (claim === null) continue;
    const prefix = claim.gtin13.slice(0, COMPANY_PREFIX_LENGTH);
    const group = groups.get(prefix);
    if (group) group.push(claim);
    else groups.set(prefix, [claim]);
  }
  const contradictions = new Set<number>();
  const prefixDisagreements = new Set<number>();
  for (const group of groups.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const first = group[i]!;
        const second = group[j]!;
        if (brandsAgree(first.words, second.words)) continue;
        const found =
          first.gtin13 === second.gtin13
            ? contradictions
            : first.printed !== second.printed
              ? prefixDisagreements
              : null;
        if (found === null) continue;
        found.add(first.lineNo);
        found.add(second.lineNo);
      }
    }
  }
  const inOrder = (found: Set<number>): number[] =>
    [...found].sort((a, b) => a - b);
  return {
    contradictions: inOrder(contradictions),
    prefixDisagreements: inOrder(prefixDisagreements),
  };
}

/**
 * Reads identity lines out of an untrusted parse-shaped value.
 *
 * The golden suite hands this raw JSON from a live model, so a line missing a
 * field, or carrying the wrong type in one, must reduce to "nothing to check"
 * rather than throw or be cast into place. A line without a usable line number
 * is skipped entirely: a conflict is reported BY line number, and there would
 * be nothing to report it against.
 */
export function toReceiptIdentityLines(value: unknown): ReceiptIdentityLine[] {
  if (!Array.isArray(value)) return [];
  const lines: ReceiptIdentityLine[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const lineNo = record['lineNo'];
    if (typeof lineNo !== 'number' || !Number.isFinite(lineNo)) continue;
    const rawText = record['rawText'];
    const upc = record['upc'];
    const brand = record['brand'];
    lines.push({
      lineNo,
      rawText: typeof rawText === 'string' ? rawText : '',
      upc: typeof upc === 'string' ? upc : null,
      brand: typeof brand === 'string' ? brand : null,
    });
  }
  return lines;
}
