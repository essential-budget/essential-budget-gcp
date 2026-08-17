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

import {
  isPrintedProductCode,
  normalizeReceiptLineAbbreviation,
} from '@my-eb-app/shared';
import type { ReceiptProductRecord } from '@my-eb-app/shared/schemas/budget-tracker';
import { normalizeMerchantString } from './compare-budget.deterministic';
import { usableKeyPart } from './receipt-name-memory';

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

// ===========================================================================
// Resolving a printed line to a trade item it has ALREADY been paired with
// (barcode identity milestone, slice A.5; requirement R4, decision B3).
// ===========================================================================
//
// Everything above reads a parse against ITSELF. This section reads it against
// what earlier scans recorded, and it is where the feature pays off: five of
// the six sampled chains print no barcode, so a scanned package helps the NEXT
// receipt only if "at this merchant, `GW ORG L/S BLK BNS` IS trade item
// 00040822346130" was written down and can be looked up again.
//
// THE KEY IS DERIVED HERE, ONCE, exactly as the name memory's is
// (`receipt-name-memory.ts`). A lookup key computed a second way never matches
// the key the write recorded, and the failure is silent: the pairing memory
// looks empty rather than broken. So the abbreviation comes from the one
// shared normalizer, off the line's own printed text, for both the write and
// the read.
//
// AND IT IS SCOPED BY THE MERCHANT, always. An abbreviation means something
// only at the register that printed it (D-075 closed cross-merchant matching on
// printed codes as impossible, not deferred), so a receipt whose merchant did
// not parse resolves nothing rather than resolving against every store at once.
//
// Pure, like the rest of this module: the repository does the I/O.

/** What the pairing KEY is derived from: the printed text, and nothing else. */
export interface PairingKeySource {
  /** The line as the register printed it; the only identity most lines carry. */
  rawText?: string | null;
}

/** One printed line, reduced to what a pairing lookup reads and resolves to. */
export interface PairableLine extends PairingKeySource {
  lineNo: number;
  rawText: string | null;
}

/** What a receipt asks the pairing memory about. */
export interface ProductPairingQuery {
  /** The merchant the labels are scoped by; null when there are none to ask. */
  merchant: string | null;
  /** Printed labels, deduped, normalized by the one shared key function. */
  labels: string[];
}

/**
 * What to ASK, derived from the lines a parse produced.
 *
 * Deduped because a receipt prints one product on more than one line and the
 * lookup asks about identities rather than lines. `merchant` is null - and the
 * labels therefore unusable - when the receipt named no merchant, which is the
 * same rule I5 states for the name memory and for the same reason: without one,
 * every store would share a single namespace of abbreviations.
 *
 * AND THE MERCHANT IS SPELLED ONE WAY HERE, WHICH IS THE ONE BOUNDARY THAT
 * NORMALIZES IT. `receipt_product_pairings` states the single spelling as a
 * CHECK (migration 137, section 4) while `receipts.merchant_normalized` does
 * not: the two production writers both run `normalizeMerchantString` before
 * storing it, but a BACKUP RESTORE takes the value from the file verbatim
 * (`baseReceiptBackupSchema.merN`), so a restored receipt can carry `publix
 * super markets` in a column whose name promises otherwise. Deriving the key
 * from it unchanged made the CHECK reject the pairing INSERT, and that insert
 * runs inside `recordScan`'s transaction, so one restored receipt failed the
 * whole scan and lost the product record with it.
 *
 * It is done here rather than at the restore (which would have to repair rows
 * already written), or as a second CHECK on `receipts` (which would be
 * validated against production data this milestone does not own), or twice in
 * the repository: this function is the ONE place both the write and the read
 * derive the key, so normalizing it here is also what keeps a restored
 * receipt's line RESOLVABLE against a pairing recorded from a parsed one. The
 * label half needs no such step - `normalizeReceiptLineAbbreviation` upper-cases
 * and single-spaces by construction - and a merchant that normalizes to nothing
 * is no key at all, which `usableKeyPart` already says.
 */
export function productPairingQuery(
  lines: readonly PairingKeySource[],
  merchant: string | null,
): ProductPairingQuery {
  const merchantKey = usableKeyPart(normalizeMerchantString(merchant));
  const labels = new Set<string>();
  if (merchantKey !== null) {
    for (const line of lines) {
      const label = normalizeReceiptLineAbbreviation(line.rawText);
      if (label !== null) labels.add(label);
    }
  }
  return {
    merchant: labels.size === 0 ? null : merchantKey,
    labels: [...labels],
  };
}

/** One pairing as the read returns it, already joined to its trade item. */
export interface PairedProductRow {
  /** The merchant the pairing was recorded at. */
  merchant: string;
  /** The normalized printed label it was recorded against. */
  abbreviation: string;
  /** The trade item that label resolves to. */
  record: ReceiptProductRecord;
}

/** No pairing answers any label on this receipt. */
export const NO_PAIRED_PRODUCTS: ReadonlyMap<string, ReceiptProductRecord> =
  new Map();

/**
 * The rows a read returned, indexed by the label that was ASKED about.
 *
 * BOTH HALVES OF THE KEY ARE CHECKED HERE, not just in SQL. The read is
 * merchant-scoped, so in ordinary operation no row for another store's label
 * arrives - but the key is (merchant, label) and a map keyed on the label alone
 * would put merchant A's pairing in merchant B's answer the first time a caller
 * widened that query. Comparing the merchant with the label keeps the rule in
 * the place that cannot be widened by accident.
 */
export function indexPairedProducts(
  rows: readonly PairedProductRow[],
  query: ProductPairingQuery,
): ReadonlyMap<string, ReceiptProductRecord> {
  const asked = new Set(query.labels);
  const byLabel = new Map<string, ReceiptProductRecord>();
  for (const row of rows) {
    if (row.merchant !== query.merchant) continue;
    if (!asked.has(row.abbreviation)) continue;
    byLabel.set(row.abbreviation, row.record);
  }
  return byLabel;
}

/**
 * The trade item each line resolves to, by line number - with NO second scan
 * (R4).
 *
 * A line that has never been paired is simply absent, which is what lets a
 * caller tell "this line is a known product" from "this line still needs a
 * scan" without inventing a placeholder record for the second case.
 */
export function pairedProductsByLine(
  paired: ReadonlyMap<string, ReceiptProductRecord>,
  lines: readonly PairableLine[],
): Map<number, ReceiptProductRecord> {
  const byLine = new Map<number, ReceiptProductRecord>();
  if (paired.size === 0) return byLine;
  for (const line of lines) {
    const label = normalizeReceiptLineAbbreviation(line.rawText);
    if (label === null) continue;
    const record = paired.get(label);
    if (record !== undefined) byLine.set(line.lineNo, record);
  }
  return byLine;
}

// ===========================================================================
// Which lines a scan would PAY for: the hint ranking (barcode identity
// milestone, slice D.1; requirement R16, strategy 6.5).
// ===========================================================================
//
// Everything above answers "what is this line?". This section answers a
// different question: WHICH LINES ARE WORTH ASKING A PERSON TO SCAN? Every
// line is scannable and every line is editable whatever this returns
// (strategy 6.6), so the ranking guides effort and never gates it. A caller
// takes the head of the list; the tail is not "trusted", it is only further
// down.
//
// IT NEVER READS THE MODEL'S SELF-REPORTED CONFIDENCE (R16). The parse returns
// one confidence for the whole receipt, and that number already decides
// auto-file (`PARSE_CONFIDENCE_THRESHOLD`). The D-073 receipt cleared that
// threshold while being wrong on three lines: a model that reads `SBR 8OZ PN`
// as "Sweet Baby Ray's Barbecue Sauce" is not hesitating, it is confident and
// wrong. A self-report measures the model's fluency, not the receipt, and
// ranking on it would put the confidently wrong lines LAST - which is exactly
// the set a scan exists to fix.
//
// So there is no field for it on the input, at the line level or the receipt
// level, and a test transpiles this module and fails if its executable code so
// much as names one. That is a structural guarantee rather than a promise: a
// later edit cannot quietly reintroduce the signal and leave the type looking
// innocent.
//
// TWO OF THE SIGNALS ARE NOT ABOUT DOUBT AT ALL. A recurring item and an
// expensive one are worth verifying even when the parse is probably right,
// because that is where a correct name is worth the most (strategy 6.5). This
// is a PAYOFF ranking, which is why it is not called a suspicion score, and why
// the honest UI reading of it stays the one 6.5 states: every name no human has
// confirmed is a guess, whether or not it is near the top.
//
// Pure, like the rest of this module. Four of the facts are not in the printed
// line and cannot be recovered from it, so they arrive from the caller that
// holds them: what the repair seam withdrew, whether any memory answers the
// line, whether a human ever confirmed it, and how many earlier receipts
// printed it. The line's arithmetic is a fact for a narrower reason:
// `findLineMathFailures` lives in `receipt-parse.schema.ts`, which imports THIS
// module for `assessBrandConsistency`, so computing it here would close an
// import cycle and re-implementing it would be the same rule written twice.

/** A field the repair seam refused to keep, and therefore did not store. */
export type WithdrawnLineField = 'category' | 'quantity';

/**
 * Why one line is worth a scan. Every member is a fact that can be CHECKED:
 * seven come off the line, the receipt or the budget's own records, and none
 * asks the model how sure it was.
 */
export type ScanHintReason =
  /** The parse named nothing at all: the field is empty (deterministic). */
  | 'name-missing'
  /** The name came back as the printed text: the line was echoed, not read. */
  | 'name-echoes-printed'
  /** No printed code and no memory entry: only the abbreviation ever existed. */
  | 'abbreviation-only'
  /** Our own repair seam withdrew a category or a count this line claimed. */
  | 'field-withdrawn'
  /** Quantity times unit price missed the printed total. */
  | 'arithmetic-failed'
  /** The budget has bought this before, so one correction pays many times. */
  | 'recurring'
  /** The line carries real money, so a wrong identity costs more. */
  | 'expensive'
  /** Nobody has ever confirmed this identity (provenance, not doubt). */
  | 'never-verified';

/**
 * What each signal is worth, and why the numbers sit in this order.
 *
 * The three heaviest are IDENTIFICATION FAILURES, where the scan does not
 * improve an answer, it supplies the only one there will ever be: no name at
 * all, a name that is the print handed back, and a line that printed no code
 * and that nothing remembers (nothing but a scan can ever bind that one).
 * Below them sit the signals where SOMETHING WAS READ but our own code or the
 * receipt's own money disputes it. Below those, the two payoff signals from
 * strategy 6.5, which are not doubt at all.
 *
 * `never-verified` is deliberately the smallest, and that is a structural
 * requirement rather than a taste: it fires on nearly every line of nearly
 * every receipt, so any weight large enough to move a line up the list would
 * flatten the ranking into "everything, in line order". It is the floor that
 * keeps an unverified line ON the list, and a tie-break between two lines that
 * otherwise look alike.
 *
 * The numbers are ordinal. Nothing outside this module should read a score as a
 * probability, and nothing does: the only consumer is the sort below.
 */
export const SCAN_HINT_WEIGHTS: Readonly<Record<ScanHintReason, number>> = {
  'name-missing': 50,
  'name-echoes-printed': 40,
  'abbreviation-only': 30,
  'field-withdrawn': 20,
  'arithmetic-failed': 15,
  recurring: 12,
  expensive: 8,
  'never-verified': 3,
};

/**
 * The money at which a line counts as expensive, in integer minor units.
 *
 * ABSOLUTE rather than relative to the receipt, because the payoff this ranks
 * is measured in money: a $20 line is a $20 line whether it sits on a $22
 * receipt or a $400 one, and a receipt of forty $2 items has no line worth
 * interrupting anyone about however its own top compares to its own median.
 * Relative would also make one line's rank depend on the OTHER lines, which is
 * exactly the property that makes a ranking hard to reason about.
 */
export const EXPENSIVE_LINE_CENTS = 2000;

/**
 * How many EARLIER receipts must have carried this identity for it to recur.
 *
 * One is enough: the second purchase is already the proof that a correction
 * here will be read again, and that is the whole payoff argument. A higher bar
 * would only delay the hint to the third purchase.
 */
export const RECURRING_MIN_PRIOR_RECEIPTS = 1;

/**
 * One line, reduced to the facts the ranking is allowed to read.
 *
 * There is no confidence member and there must never be one (R16). Everything
 * here is either printed on the paper or recorded by our own code.
 */
export interface ScanHintLine extends PairableLine {
  /** The name that will be SHOWN, null when nothing named this line. */
  name: string | null;
  /** The printed product code, null when the register printed none. */
  upc: string | null;
  /** This line's own money, integer minor units, as the receipt prints it. */
  totalCents: number;
  /** A coupon or markdown rather than a product: nothing to scan. */
  isDiscount: boolean;
  /**
   * What the repair seam withdrew from this line (D6/D7).
   *
   * A FACT FROM THE CALLER, because a withdrawal is invisible in the line
   * afterwards: the seam nulls `canonicalProduct`, `quantity` and `unit` in
   * place, so a line whose category was refused and a line the model never
   * categorised look identical to everything downstream. The seam therefore
   * REPORTS what it took back, and the caller passes it through:
   * `repairReceiptParseOutput` (`receipt-parse.schema.ts`) returns a
   * `withdrawn` map keyed by `lineNo`, so this member is
   * `withdrawn.get(lineNo) ?? []`. A caller holding a parse it did not repair
   * has nothing to report and passes an empty list; this signal then does not
   * fire for it, which is a caller that cannot see a withdrawal rather than a
   * line that had none.
   */
  withdrawn: readonly WithdrawnLineField[];
  /** The line's own quantity times unit price missed its printed total. */
  arithmeticFailed: boolean;
  /**
   * Any memory answers this line: a remembered name (`nameIsRemembered`) or a
   * recorded barcode pairing (`pairedProductsByLine`). Either one means the
   * identity has been established once already.
   */
  hasMemoryEntry: boolean;
  /**
   * A person confirmed this identity, by correcting the name or by scanning
   * the package. Provenance, and the one signal that can only ever be earned.
   */
  humanVerified: boolean;
  /** How many EARLIER receipts in this budget carried the same identity. */
  priorReceipts: number;
}

/** One line's place in the ranking. */
export interface ScanHint {
  lineNo: number;
  /** The summed weights of `reasons`. Ordinal: an ordering, not a probability. */
  score: number;
  /** Every signal that fired, strongest first. Never empty. */
  reasons: ScanHintReason[];
}

/**
 * Did the parse hand the printed text back instead of resolving it?
 *
 * The comparison is between the line's printed LABEL - the same one the pairing
 * memory is keyed on, from the same shared normalizer, so a label the memory
 * would store is the label an echo is judged against - and the name, both
 * folded to identity words (case, accents and punctuation gone).
 *
 * DIGIT-ONLY TOKENS ARE DROPPED FROM THE PRINTED SIDE, and only from it. The
 * label keeps the product code the register printed in the middle of the
 * description (`GV PREM 6M 194346066780`), while the seam has already stripped
 * that code out of the name (`stripCodeFromName`), so without this the echo on
 * every coded line would compare `GV PREM 6M` against `GV PREM 6M
 * 194346066780` and miss. The name's own digits stay: `12` in "Charmin Ultra 12
 * Rolls" is part of what the product is called.
 *
 * Equality rather than containment, deliberately. A name that is a FRAGMENT of
 * the print ("Milk" off `MILK 2% GAL`) is not flagged here, which is a known
 * miss: containment also flags the ordinary case where a register prints a full
 * product name and the model correctly returns it, and a hint that fires on
 * every readable line ranks nothing.
 */
function nameEchoesPrintedLine(name: string, rawText: string | null): boolean {
  const label = normalizeReceiptLineAbbreviation(rawText);
  if (label === null) return false;
  const printed = identityWords(label).filter((word) => !/^\d+$/.test(word));
  const named = identityWords(name);
  if (named.length === 0) return false;
  return named.join(' ') === printed.join(' ');
}

/**
 * Every signal this line fires, strongest first.
 *
 * The order is the order of `SCAN_HINT_WEIGHTS`, so the reasons a caller
 * renders read in the same order as the weights that ranked them.
 */
function scanHintReasonsFor(line: ScanHintLine): ScanHintReason[] {
  const reasons: ScanHintReason[] = [];
  if (line.name === null) reasons.push('name-missing');
  else if (nameEchoesPrintedLine(line.name, line.rawText)) {
    reasons.push('name-echoes-printed');
  }
  if (line.upc === null && !line.hasMemoryEntry)
    reasons.push('abbreviation-only');
  if (line.withdrawn.length > 0) reasons.push('field-withdrawn');
  if (line.arithmeticFailed) reasons.push('arithmetic-failed');
  if (line.priorReceipts >= RECURRING_MIN_PRIOR_RECEIPTS) {
    reasons.push('recurring');
  }
  if (line.totalCents >= EXPENSIVE_LINE_CENTS) reasons.push('expensive');
  if (!line.humanVerified) reasons.push('never-verified');
  return reasons;
}

/**
 * The lines worth a scan, most worth it first (R16).
 *
 * A line drops out entirely when NOTHING fires, which is the one shape that
 * cannot happen by accident: a human has confirmed it, its identity is
 * recorded, its money reconciles, nothing was withdrawn, and it is neither
 * expensive nor bought before. Everything else is on the list somewhere, in
 * keeping with 6.6 - the ranking says where effort pays, never what is off
 * limits.
 *
 * A DISCOUNT LINE IS NEVER RANKED. A coupon is not a product: it has no
 * package to scan, no identity to remember and no name to correct, and its
 * `null` name would otherwise put the store's markdown at the very top of the
 * list of things to go and photograph.
 *
 * Ties break on line number, so the order is the receipt's own wherever the
 * score cannot separate two lines, and the result is a pure function of its
 * input: the same parse ranks the same way on every machine and every run.
 */
export function rankScanHints(lines: readonly ScanHintLine[]): ScanHint[] {
  const hints: ScanHint[] = [];
  for (const line of lines) {
    if (line.isDiscount) continue;
    const reasons = scanHintReasonsFor(line);
    if (reasons.length === 0) continue;
    const score = reasons.reduce(
      (total, reason) => total + SCAN_HINT_WEIGHTS[reason],
      0,
    );
    hints.push({ lineNo: line.lineNo, score, reasons });
  }
  return hints.sort((a, b) => b.score - a.score || a.lineNo - b.lineNo);
}
