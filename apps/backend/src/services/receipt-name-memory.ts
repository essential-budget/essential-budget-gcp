/**
 * What this budget calls a product (receipt scan accuracy S7a, decisions
 * D2/D3).
 *
 * The parser names a grocery line from an abbreviation and a printed code, and
 * when it gets that wrong the user fixes it in the line-items editor. Without a
 * memory the next receipt for the same product comes back wrong in exactly the
 * same way, because the same prompt on the same abbreviation misfires
 * identically every time.
 *
 * TWO KEYS, CODE FIRST (I1). The correction is recorded against the printed
 * product code where the register prints one, and against the printed label
 * itself - scoped to the merchant that printed it - where it does not. One
 * sampled chain in six prints a usable code, so the code key alone remembered
 * a correction for nothing at Publix, Sprouts, The Fresh Market, Target and
 * AutoZone. `GW ORG LS BLK BNS` is not a barcode, but Publix prints it
 * identically on every receipt, which is all a memory needs. The next scan
 * resolves each line the same way round: its code first, and its label when the
 * code names nothing, because a code identifies a product at a manufacturer
 * while a label identifies one only at the register that printed it.
 *
 * BOTH KEYS ARE READ OFF THE RECEIPT, NEVER OFF THE PAYLOAD. The code is held
 * to the shared printed-code contract, and the label key is only ever one the
 * receipt's STORED rows already printed (the `before` maps below are built from
 * them), so a client cannot invent an identity to attach a name to. The label
 * itself is computed by the one shared normalizer, so the value a correction
 * writes and the value the next scan looks up cannot be computed two ways (I2).
 *
 * TWO BOUNDARIES, and they are the reason this module is separate and pure.
 *
 *   - A correction is ONE budget's judgment (D2). It is keyed per budget and
 *     never travels: not to another budget, and not into the shared community
 *     price dataset.
 *   - It supplies a display NAME and nothing else (D3). `product_canonical`,
 *     `quantity` and `unit` are what the rollups aggregate on, so a private
 *     correction that could set them would let one user's judgment re-enter
 *     shared data through the next scan. The table has no column for them, so
 *     that rule is enforced by the SCHEMA rather than by callers remembering
 *     it, and this module produces nothing but keys and a name.
 *
 * Pure and fixture-testable: no I/O, no provider, no database.
 */

import { createHash } from 'node:crypto';

import {
  isPrintedProductCode,
  normalizeReceiptLineAbbreviation,
} from '@my-eb-app/shared';

/**
 * One thing to remember: this budget calls this product this.
 *
 * The product is identified by the printed code, by the merchant plus the
 * printed label, or by both - and a line carrying both is ONE thing remembered
 * under two keys, never two memories that can drift apart (I1). `merchant` and
 * `abbreviation` are both-or-neither: half of a two-part key can look nothing
 * up, and an unnamed merchant would put every store in one namespace (I5).
 */
export interface RememberedProductName {
  /** Printed product code, or null when the line printed none usable. */
  upc: string | null;
  /** Normalized merchant scoping the label key; null when there is no label key. */
  merchant?: string | null;
  /** The printed label, normalized by the shared key function; null when none. */
  abbreviation?: string | null;
  /**
   * What this budget calls the product - or `null`, which is the budget saying
   * it has NO name for it and the memory's answer being withdrawn (I9).
   *
   * A cleared name is a name edit like any other, so it has to reach the memory
   * like any other: the schema holds `name NOT NULL`, so "no name" is not a
   * value that can be stored, it is the absence of the row. Leaving the memory
   * standing instead would re-derive the old name straight back over the user's
   * own edit on the very next read - the edit would land in the record, change
   * nothing on screen, and I9's "the memory holds the budget's latest word by
   * construction" would simply be false.
   */
  name: string | null;
}

/**
 * A line as it stands in the database before the save.
 *
 * `rawText` is the printed line the parse stored, which is where the label key
 * comes from. It is optional only so a caller with no label key at all (a
 * receipt whose merchant did not parse) need not invent one.
 */
export interface PreviousLineName {
  upc: string | null;
  name: string | null;
  rawText?: string | null;
}

/**
 * The same line, plus the number that identifies it ACROSS a save.
 *
 * A line-items save deletes every row and re-inserts the payload, so no row id
 * survives it. `line` is `line_no` as the row holds it - what the read returned
 * and what the insert writes again - which makes it the only handle a replace
 * keeps on "the same line", and therefore the one `withoutDisplayNameEcho`
 * matches a payload line to the row it was read from.
 */
export interface StoredLineName extends PreviousLineName {
  line: number;
}

/** A line as the editor saved it (the repository's line input shape). */
export interface SavedLineName {
  upc?: string | null;
  nm?: string | null;
  raw?: string | null;
  tot?: number;
  unitPrice?: number;
}

function usableName(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * A key part as stored: taken verbatim when it says something, `null` when it
 * does not.
 *
 * Deliberately NOT trimmed. Both halves of the label key are compared against
 * stored columns by the read side, so a value the write "tidied" and the read
 * did not would simply never match again. Blank is rejected rather than
 * repaired, exactly as the schema's CHECK rejects an empty string.
 */
export function usableKeyPart(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

/** Record that this key carried this name before the save. */
function rememberBefore(
  before: Map<string, Set<string>>,
  key: string,
  name: string | null,
): void {
  const names = before.get(key) ?? new Set<string>();
  if (name !== null) names.add(name);
  before.set(key, names);
}

/**
 * The stored rows a save can be read against, by the number that identifies a
 * row ACROSS a replace.
 *
 * A line-items save deletes every row and re-inserts the payload, so no row id
 * survives it and `line_no` is the only handle either half of the write
 * boundary keeps on "the same line": it is what the read returned and what the
 * insert writes again. `null` marks a line number more than one stored row
 * answers to - it names no single row, so neither the un-echo nor the diff can
 * read anything from it.
 */
function storedLinesByNumber(
  previous: readonly StoredLineName[],
): Map<number, StoredLineName | null> {
  const byLine = new Map<number, StoredLineName | null>();
  for (const row of previous) {
    byLine.set(row.line, byLine.has(row.line) ? null : row);
  }
  return byLine;
}

/**
 * The name the READ put on this row's line, in the form a payload carries it
 * back.
 *
 * This is the ONE definition of "what the user was looking at", and both halves
 * of the write boundary ask it: the un-echo, to tell the screen's own answer
 * from a typed one, and the rename diff, to tell whether a typed name changed
 * anything. They used to answer that question separately - the un-echo against
 * the resolver, the diff against the stored column - and a name equal to the
 * STORED one while the screen showed the REMEMBERED one then passed the first
 * and failed the second, so "undo my correction" saved successfully and
 * reverted on the next read. One function, so the two cannot disagree again.
 */
function nameShownFor(
  remembered: RememberedNames,
  stored: PreviousLineName,
): string | null {
  return usableName(displayNameFor(remembered, stored));
}

/**
 * At most one entry per key, the LAST one in payload order.
 *
 * A receipt can print one product twice, and two different products can share a
 * printed label (two sizes rung up under one abbreviation), so the same key can
 * arrive on more than one line of a single save. Both unique constraints would
 * then reject the second write and take the whole line-items save down with it,
 * so the duplicate is resolved here rather than by the database.
 *
 * The two keys are resolved INDEPENDENTLY: an earlier line that loses the label
 * key to a later one keeps its own code key, because the code identifies a
 * different product and its correction is not the one being superseded. An
 * entry left with no key at all is dropped.
 */
function lastKeyWins(
  entries: readonly RememberedProductName[],
): RememberedProductName[] {
  const seenCodes = new Set<string>();
  const seenLabels = new Set<string>();
  const kept: RememberedProductName[] = [];
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]!;
    const upc =
      entry.upc !== null && entry.upc !== undefined && !seenCodes.has(entry.upc)
        ? entry.upc
        : null;
    const label =
      entry.abbreviation !== null &&
      entry.abbreviation !== undefined &&
      !seenLabels.has(entry.abbreviation)
        ? entry.abbreviation
        : null;
    if (upc !== null) seenCodes.add(upc);
    if (label !== null) seenLabels.add(label);
    if (upc === null && label === null) continue;
    kept.push({
      upc,
      merchant: label === null ? null : (entry.merchant ?? null),
      abbreviation: label,
      name: entry.name,
    });
  }
  return kept.reverse();
}

/**
 * The memory's answer WITHDRAWN, for a line whose name the user cleared (I9).
 *
 * Clearing a name is the one edit that cannot be expressed as a remembered
 * name: `receipt_product_names.name` is NOT NULL, so "this budget has no name
 * for it" is the absence of the row. Without this, a clear was the one name
 * edit that did not reach the memory - the record dropped the name (and with
 * it `product_canonical`, which withdraws the receipt from the community
 * pool), the next read resolved the untouched memory straight back onto the
 * screen, and the user saw NOTHING change while all of that happened. That is
 * also exactly the invariant I9 rests on: any name edit updates the memory, so
 * the memory holds the budget's latest word by construction.
 *
 * IT WITHDRAWS THE KEY THAT ANSWERED, AND ONLY THAT KEY. A line can print two
 * keys resolved by two different rows (two sizes rung up under one printed
 * label, D-073), and the user cleared the name they were SHOWN. Withdrawing the
 * other key as well would delete a correction for a product this edit never
 * displayed. The line that falls back to its label afterwards shows that other
 * name, badged as the budget's own, and clearing again withdraws that one too:
 * every step is visible and re-correctable, which is what the fallback's stated
 * bound (`rememberedNameFor`) promises.
 *
 * WHAT IS NOT A CLEAR. A payload line no single stored row answers to - one the
 * user ADDED, or a duplicated line number - was never read from a row, so a
 * blank name on it is a line with no name rather than a name removed. And a
 * line the memory answered nothing for has nothing to withdraw: the screen was
 * showing the row's own stored name, so the record taking the blank IS the
 * whole edit.
 */
function forgottenFor(
  remembered: RememberedNames,
  stored: StoredLineName | null | undefined,
  merchantKey: string | null,
): RememberedProductName | null {
  if (!stored) return null;
  const answered = resolveRememberedName(remembered, stored);
  if (answered === null) return null;
  // The key is the STORED row's, never the payload's: this withdraws the answer
  // the READ resolved, so it is that read's identity that decides which row
  // goes - a payload cannot point it at another product by editing its own
  // printed text. The merchant rule is restated (I5) rather than assumed: a
  // receipt that named no merchant has no label key to withdraw.
  const label = merchantKey === null ? null : answered.abbreviation;
  if (answered.upc === null && label === null) return null;
  return {
    upc: answered.upc,
    merchant: label === null ? null : merchantKey,
    abbreviation: label,
    name: null,
  };
}

/**
 * The name CHANGES a save carries, under every key the receipt printed for
 * them.
 *
 * The editor sends every line back on every save, so "what did the user
 * actually correct" is a diff, not the payload. A line's keys are:
 *
 *   - its printed product code, when it satisfies the one shared contract
 *     (`isPrintedProductCode`). This becomes an identity KEY, so a junk key
 *     would remember a name for the wrong product - worse than remembering
 *     nothing (D1);
 *   - the merchant plus the printed label, when the receipt named a merchant
 *     (I5) and the line's printed text yields a usable label (I2). A line with
 *     both keys produces ONE entry carrying both, so the same correction is
 *     found by either.
 *
 * A pair is recorded when the saved name is a non-empty string, DIFFERS from
 * what the read showed on that line, and the line still carries a key this
 * receipt printed before the save. A saved name that is EMPTY is the other
 * kind of name edit - the user cleared it - and it withdraws the memory's
 * answer for that line instead of recording one (`forgottenFor`). Skipping it,
 * as this did until the clear was read as an edit, left the one name change the
 * memory never heard: the record dropped the name while the next read put the
 * remembered one straight back on screen, so the user's edit was invisible and
 * I9 was false. A name that did not change is the parser's,
 * not the user's, and recording it would turn a model guess into a remembered
 * "correction". A key the receipt did not print before is a line the user added
 * by hand, which is a different act than correcting a read, and is deliberately
 * not remembered - which is also what stops a client from attaching a name to a
 * key it invented, since every key written here is one the STORED rows printed.
 *
 * THE DIFF BASIS IS WHAT THE SCREEN SHOWED, NOT WHAT THE ROW STORES (I.5). Once
 * a display path re-derives the name, the two are different questions, and the
 * user answers the first one: they type over the name in front of them. Diffing
 * against `name_normalized` therefore discarded exactly the edit that returns a
 * line to the scanner's read - the user retypes `GW Org Whl Milk`, it matches
 * the stored column, no entry is written, and the next read resolves the old
 * correction back onto the screen. So the before-name of a line is
 * `nameShownFor` - the memory's answer for its STORED identity where it has
 * one, and the stored column where it does not - matched to the payload line by
 * LINE NUMBER, the one row identity a replace preserves. A payload line no
 * single stored row answers to (one the user ADDED, or a duplicated line
 * number) was never read from a row at all, and falls back to the set of names
 * this receipt DISPLAYED for that key.
 *
 * A receipt can print one product twice (the two `SBR 8OZ PN` lines on the
 * receipt that opened D-073), and two products can share a printed label, so
 * the result carries at most one entry per key, the last CHANGED one in payload
 * order. A sibling row that kept the old name does not cancel a change on
 * another - the edit is the signal, the untouched row is silence.
 *
 * `merchant` is the receipt's own `merchant_normalized`, passed in rather than
 * derived, so one receipt's merchant is spelled the same way here as in the
 * column the read side joins on. `null` means the receipt named no merchant,
 * and then no label key exists on any of its lines (I5).
 */
export function collectRenamedProducts(
  previous: readonly StoredLineName[],
  saved: readonly (SavedLineName & { line: number })[],
  merchant: string | null,
  remembered: RememberedNames,
): RememberedProductName[] {
  const merchantKey = usableKeyPart(merchant);
  const labelOf = (rawText: string | null | undefined): string | null =>
    merchantKey === null ? null : normalizeReceiptLineAbbreviation(rawText);

  const storedByLine = storedLinesByNumber(previous);
  const beforeByCode = new Map<string, Set<string>>();
  const beforeByLabel = new Map<string, Set<string>>();
  for (const line of previous) {
    const shown = nameShownFor(remembered, line);
    if (isPrintedProductCode(line.upc)) {
      rememberBefore(beforeByCode, line.upc, shown);
    }
    const label = labelOf(line.rawText);
    if (label !== null) rememberBefore(beforeByLabel, label, shown);
  }

  const renamed: RememberedProductName[] = [];
  for (const line of saved) {
    const name = usableName(line.nm);
    if (name === null) {
      // A name CLEARED is a name edit, and the memory has to hear it (I9).
      const forgotten = forgottenFor(
        remembered,
        storedByLine.get(line.line),
        merchantKey,
      );
      if (forgotten !== null) renamed.push(forgotten);
      continue;
    }
    const code = isPrintedProductCode(line.upc, {
      totalCents: line.tot ?? null,
      unitCents: line.unitPrice ?? null,
    })
      ? line.upc
      : null;
    const label = labelOf(line.raw);
    // Only a key this receipt already printed can be corrected.
    const codeNames = code === null ? undefined : beforeByCode.get(code);
    const labelNames = label === null ? undefined : beforeByLabel.get(label);
    const codeKey = codeNames === undefined ? null : code;
    const labelKey = labelNames === undefined ? null : label;
    // Against what this line SHOWED where it was read from a row, and against
    // what the receipt showed for its keys where it was not.
    const stored = storedByLine.get(line.line);
    const changed = stored
      ? nameShownFor(remembered, stored) !== name
      : (codeNames !== undefined && !codeNames.has(name)) ||
        (labelNames !== undefined && !labelNames.has(name));
    if (!changed) continue;
    renamed.push({
      upc: codeKey,
      merchant: labelKey === null ? null : merchantKey,
      abbreviation: labelKey,
      name,
    });
  }
  return lastKeyWins(renamed);
}

/**
 * A parsed line, reduced to what resolving a memory reads.
 *
 * `rawText` is the printed line, which is where the LABEL key comes from - the
 * only identity a line has at five of the six sampled chains. It is optional so
 * a caller that has no printed text at all (a hand-added line) can still be
 * resolved on its code.
 */
export interface NameableLine {
  upc: string | null;
  name: string | null;
  rawText?: string | null;
}

/**
 * What this budget remembers, indexed by the two keys a line can be found by
 * (I1).
 *
 * `byLabel` is ALREADY scoped to one merchant, so nothing downstream has to
 * re-check it (I7): the read binds the receipt's own `merchant_normalized` on
 * the label arm, and `indexRememberedNames` compares that merchant against
 * every row it indexes - which is what keeps a row returned by the (deliberately
 * unscoped) CODE arm from smuggling another store's label in. Keeping the two
 * indexes apart rather than merging them into one synthetic key is decision I1:
 * they answer different questions, and merged, a code collision would be
 * indistinguishable from a label collision.
 */
export interface RememberedNames {
  /** Printed product code -> the name this budget last gave that product. */
  byCode: ReadonlyMap<string, string>;
  /** Printed label -> the same, at THIS receipt's merchant only. */
  byLabel: ReadonlyMap<string, string>;
  /**
   * Printed label -> the NAME of the trade item a barcode pairing resolves
   * that label to, at THIS receipt's merchant only (photo-first capture B.2,
   * P5; representation decision 3).
   *
   * THE THIRD LAYER OF THE ONE DISPLAY RESOLVER, below the two the memory
   * holds and above the parse. A pairing is written by a scan (a package held
   * up to a camera), so a name it supplies is a fact about the trade item
   * rather than a budget's judgment, and it ranks below anything a person
   * typed for the line: typed (`byCode` / `byLabel`) > the paired record >
   * the parse's stored name (D8). It is keyed on the same migration-134
   * abbreviation key the pairing table uses, so a line's label looks it up the
   * same way it looks up the memory's label arm.
   *
   * WHY IT LIVES HERE AND NOT ONLY IN THE READ. The line-items editor sends
   * every displayed name back on save, so a name this layer supplied arrives
   * at the write boundary looking like a typed one. `withoutDisplayNameEcho`
   * and `collectRenamedProducts` both ask `displayNameFor` what the screen
   * showed, and `rememberedNamesToken` pins the answers, so a layer that only
   * the read knew about would turn every scanned name into a typed memory row
   * on the next save and let a scan made mid-edit go undetected. One resolver,
   * three layers, and every reader of it agrees.
   *
   * A record with NO name contributes nothing here: the pairing still tells a
   * caller the line is a known product, but there is no name to show for it,
   * and the display falls through to the parse.
   */
  byPairing: ReadonlyMap<string, string>;
}

/** A budget that has never named any of these products, and no pairing names them. */
export const NO_REMEMBERED_NAMES: RememberedNames = {
  byCode: new Map(),
  byLabel: new Map(),
  byPairing: new Map(),
};

/** No pairing supplies a name: the layer every caller without pairings holds. */
export const NO_PAIRED_NAMES: ReadonlyMap<string, string> = new Map();

/**
 * The pairing layer, built from the records a receipt's labels resolve to
 * (`findPairedProducts` on the product-record repository): label -> the
 * record's name, for the records that HAVE one. Pure, and structural on the
 * record: only the name is read, so the memory module learns nothing about
 * what a product record is.
 */
export function pairedNamesByLabel(
  paired: ReadonlyMap<string, { nm?: string | null }>,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const [label, record] of paired) {
    const name = usableName(record.nm);
    if (name !== null) names.set(label, name);
  }
  return names;
}

/**
 * The same answers, with the BUDGET'S OWN half kept separately (R2, B5).
 *
 * The read merges both owners because that is what a person should SEE: their
 * own correction follows them into every budget they open (B4), and the
 * budget's row is what they and every other member fall back to. But the two
 * halves are not interchangeable at a WRITE. A name resolved from the person's
 * own row is theirs; a name resolved from this budget's row is a correction
 * somebody actually made HERE, and B5 draws the line exactly there: "nothing
 * from anyone's private budget ever leaks in - only corrections actually made
 * in the shared budget are shared".
 *
 * So the merged view is for display and the `budgetOwned` view is for anything
 * that PERSISTS a name into a row every member of the budget reads
 * (`receipt_line_items.name_normalized`, which `displayNameFor` falls back to).
 * A caller that persisted the merged answer would publish one member's private
 * name to the whole household - silently, because the stored row then looks
 * exactly like a name the scanner read.
 *
 * The split is carried on the read rather than recomputed by callers for the
 * ordinary reason: it is known for free where the rows are (each row says which
 * owner it came from), it costs no second query, and a caller re-deriving it
 * would have to ask the same question the merge already answered.
 */
export interface RememberedNamesByOwner extends RememberedNames {
  /** Only what THIS budget recorded: the corrections made inside it. */
  budgetOwned: RememberedNames;
}

/** Nothing remembered under either owner. */
export const NO_REMEMBERED_NAMES_BY_OWNER: RememberedNamesByOwner = {
  ...NO_REMEMBERED_NAMES,
  budgetOwned: NO_REMEMBERED_NAMES,
};

/** The two key sets a scan asks the memory about, plus the merchant scoping
 * the second one. */
export interface RememberedNameQuery {
  /** Printed codes, deduped, each held to the shared printed-code contract. */
  codes: string[];
  /** The merchant the label keys are scoped by; null when there are none. */
  merchant: string | null;
  /** Printed labels, deduped, normalized by the one shared key function. */
  labels: string[];
}

/**
 * What to ASK the memory, derived from the lines a scan produced.
 *
 * Kept here rather than in the repository so the key derivation exists once: a
 * lookup key computed a second way would simply never match the key the write
 * recorded, and the failure would be silent - the memory would look empty
 * rather than broken. The same two rules the write applies apply here:
 *
 *   - a code is a key only when it satisfies the shared printed-code contract
 *     (`isPrintedProductCode`), so an internal item number - what Target and
 *     AutoZone print - looks nothing up rather than looking the wrong thing up;
 *   - a label key exists only when the receipt named a merchant (I5). Without
 *     one, every store would share a single namespace of abbreviations, so a
 *     receipt whose merchant did not parse asks about its codes alone.
 *
 * Deduped because a receipt prints one product on more than one line, and the
 * lookup asks about identities rather than lines.
 */
export function rememberedNameQuery(
  lines: readonly NameableLine[],
  merchant: string | null,
): RememberedNameQuery {
  const merchantKey = usableKeyPart(merchant);
  const codes = new Set<string>();
  const labels = new Set<string>();
  for (const line of lines) {
    if (isPrintedProductCode(line.upc)) codes.add(line.upc);
    if (merchantKey === null) continue;
    const label = normalizeReceiptLineAbbreviation(line.rawText);
    if (label !== null) labels.add(label);
  }
  return {
    codes: [...codes],
    merchant: labels.size === 0 ? null : merchantKey,
    labels: [...labels],
  };
}

/**
 * One remembered row as the read returns it: BOTH halves of both keys, and the
 * name.
 *
 * `merchant` is not decoration. A row can be returned because its CODE matched,
 * and that arm is deliberately not merchant-scoped (a code identifies a product
 * at a manufacturer, so it is the same product at every store), so a row
 * recorded at another merchant can legitimately arrive here carrying that
 * merchant's label. Without the merchant column there is no way to tell that
 * label apart from one recorded at this receipt's own store, which is exactly
 * the confusion I7 forbids.
 */
export interface RememberedNameRow {
  upc: string | null;
  /** Normalized merchant the label key belongs to; null when the row has none. */
  merchant: string | null;
  abbreviation: string | null;
  name: string;
}

/**
 * The rows a read returned, indexed by the keys that were ASKED about - each
 * key WHOLE.
 *
 * Pure, and separate from the query for a reason beyond testability: a row can
 * carry a key this receipt never printed. A coded row also holds the label the
 * line printed when it was corrected, and a receipt that never prints that
 * label must not be able to resolve on it - that would be a lookup on a key the
 * caller never derived.
 *
 * THE LABEL KEY IS (MERCHANT, LABEL), AND BOTH HALVES ARE CHECKED HERE (I7).
 * The read's label ARM is merchant-scoped in SQL, so no row is ever fetched for
 * a label recorded at another store - but the CODE arm is deliberately not
 * scoped (a code names the same product at every merchant), so a row fetched
 * for its code can arrive carrying another store's label. Matching that label
 * on its text alone would put merchant A's correction in merchant B's map and
 * rename a B line with it: the label the register printed means something only
 * at the register that printed it. So the merchant is compared WITH the label,
 * never separately - which also settles I5 without a second rule: a receipt
 * whose merchant did not parse asks about no labels at all, so there is nothing
 * for a row to match.
 */
export function indexRememberedNames(
  rows: readonly RememberedNameRow[],
  query: RememberedNameQuery,
): RememberedNames {
  const askedCodes = new Set(query.codes);
  const askedLabels = new Set(query.labels);
  const byCode = new Map<string, string>();
  const byLabel = new Map<string, string>();
  for (const row of rows) {
    if (row.upc !== null && askedCodes.has(row.upc)) {
      byCode.set(row.upc, row.name);
    }
    if (
      row.abbreviation !== null &&
      row.merchant === query.merchant &&
      askedLabels.has(row.abbreviation)
    ) {
      byLabel.set(row.abbreviation, row.name);
    }
  }
  // The memory rows carry no pairing layer: that comes from the pairing read
  // and is merged in by `findRememberedProductNames`, beside these two.
  return { byCode, byLabel, byPairing: NO_PAIRED_NAMES };
}

/**
 * This budget's name for the product on this line, or `undefined` when it has
 * never named it.
 *
 * CODE FIRST, THEN THE LABEL (I1). The code is the stronger identity: it names
 * one product at one manufacturer, while a label names one product at ONE
 * REGISTER and two sizes can be rung up under a single abbreviation. So a line
 * whose code this budget has named takes that name even when its label is
 * remembered as something else.
 *
 * The label is a FALLBACK rather than a coded line's second opinion, and both
 * halves of that matter:
 *
 *   - a line with no usable code has no other identity at all, which is the
 *     case at five of the six sampled chains and the whole reason this key
 *     exists;
 *   - a line WITH a code the budget has not named still falls back, because a
 *     register that printed the code on one visit and not the next (or an OCR
 *     read that differed) is the ordinary way a correction would otherwise be
 *     lost.
 *
 * WHAT BOUNDS THE FALLBACK TODAY, AND WHAT DOES NOT. Two products at one store
 * can normalize to the same printed label, so the fallback can rename a line to
 * another product's remembered name. One thing contains that, and it is the
 * WRITE path: a label belongs to one product at a time within one merchant
 * (`releaseLabelKey`, D-I2-b/c), so the fallback can only ever return the name
 * that merchant's label most recently stood for.
 *
 * The "Your name" badge is the second half of that bound (I.4). `getLineItems`
 * marks a line whose stored name is the one THIS function resolves for it, on
 * either key, so a name that came from the label - the uncoded line and the
 * coded fallback alike - is visible as the budget's own rather than reading like
 * a fresh parse. A fallback that returned the wrong product's name is therefore
 * something the user can SEE and re-correct.
 *
 * Pure: the label is computed by the one shared normalizer, from the line's own
 * printed text, so the value looked up here and the value a correction recorded
 * cannot be computed two ways (I2).
 */
export function rememberedNameFor(
  remembered: RememberedNames,
  line: NameableLine,
): string | undefined {
  return resolveRememberedName(remembered, line)?.name;
}

/**
 * The memory's answer for a line, WITH the key that gave it.
 *
 * Precedence lives here and only here (I1: the code first, then this merchant's
 * printed label), so the name a display shows and the key a clear withdraws are
 * decided by one function rather than by two that can drift. `rememberedNameFor`
 * is this without the key, which is all a display needs.
 *
 * Exactly one of `upc` / `abbreviation` is set: the answer came from one row,
 * found under one key, and a clear has to name THAT key rather than every key
 * the line happens to print - withdrawing a key that did not answer would delete
 * a correction the user was not even looking at (two products can share one
 * printed label at one store, D-073).
 */
function resolveRememberedName(
  remembered: RememberedNames,
  line: NameableLine,
): { upc: string | null; abbreviation: string | null; name: string } | null {
  if (line.upc !== null && line.upc !== undefined) {
    const byCode = remembered.byCode.get(line.upc);
    if (byCode !== undefined) {
      return { upc: line.upc, abbreviation: null, name: byCode };
    }
  }
  if (remembered.byLabel.size === 0) return null;
  const label = normalizeReceiptLineAbbreviation(line.rawText);
  if (label === null) return null;
  const byLabel = remembered.byLabel.get(label);
  return byLabel === undefined
    ? null
    : { upc: null, abbreviation: label, name: byLabel };
}

/**
 * The name to SHOW for this line: this budget's own where it has one, the
 * paired product record's where a scan named the trade item and nobody typed
 * over it, and the name the row stores where neither answers (I9, I.5; photo-
 * first capture B.2, P5/D8: typed > scanned record > parse).
 *
 * A DISPLAY path always asks this rather than reading `name_normalized`
 * directly, and that is the whole of decision I9: any name edit updates the
 * memory, so the memory holds the budget's latest word on that product by
 * construction, and there is no precedence puzzle to solve at read time.
 * Correcting a product therefore changes how it reads on every past receipt in
 * the budget, which is the point - a user who fixes `GW ORG LS BLK BNS` once
 * should not have to fix it again on the twelve receipts already filed. A
 * scanned name is the same kind of thing one layer down: the record names the
 * trade item on every receipt whose line pairs to it, and a rename on any one
 * of them wins because the rename is the later deliberate act (D8).
 *
 * ONLY THE LABEL MOVES. `null` in, `null` out: this returns a NAME, and every
 * money column, quantity, unit and canonical product is untouched by it. The
 * memory has no column for any of them (D3), and the resolution happens on the
 * way OUT of the database, so nothing stored is rewritten (strategy 6.3).
 *
 * A RECORD path must NOT ask this, and there are two of them. The before-image
 * inside `replaceLineItems` feeds both `collectRenamedProducts` and
 * `lineSaveChangesSharedData`: re-deriving it would compare a DERIVED before
 * against a STORED after, so a save that changed nothing would read as a
 * rename, write a spurious memory entry and could flip `user_corrected` -
 * withdrawing a receipt from the community pool for an edit the user never
 * made. A backup export is a record of what was STORED, not of how it currently
 * displays.
 *
 * AND WHAT THIS TRANSFORMS ON THE WAY OUT, THE WRITE UNDOES ON THE WAY IN. The
 * before-image staying stored is only half of the round trip: the editor sends
 * back the names this function produced, so the AFTER side arrives derived
 * instead. `withoutDisplayNameEcho` inverts it once at the write boundary, which
 * is what keeps the diff below comparing record against record in BOTH
 * directions.
 */
export function displayNameFor(
  remembered: RememberedNames,
  line: NameableLine,
): string | null {
  return (
    rememberedNameFor(remembered, line) ??
    pairedNameFor(remembered, line) ??
    line.name
  );
}

/**
 * The name the paired product record supplies for this line, or `undefined`
 * when no pairing names it (photo-first capture B.2, P5).
 *
 * The label is the line's own printed text through the one shared normalizer,
 * exactly as the memory's label arm looks it up: a key computed a second way
 * would silently never match the key the scan recorded. It says nothing about
 * precedence; `displayNameFor` ranks it below the memory and `nameIsScanned`
 * says whether it is what the screen shows.
 */
export function pairedNameFor(
  remembered: RememberedNames,
  line: NameableLine,
): string | undefined {
  if (remembered.byPairing.size === 0) return undefined;
  const label = normalizeReceiptLineAbbreviation(line.rawText);
  return label === null ? undefined : remembered.byPairing.get(label);
}

/**
 * Did the PAIRED RECORD supply the name this line displays (P5, `scn`)?
 *
 * True exactly when the memory answers nothing for the line (`rem` is false)
 * and a pairing names it: the two marks are exclusive by the resolver's own
 * precedence, and a line with neither shows the parse's name. Asked of the
 * same resolver as `nm`, so the mark cannot claim a name the display does not
 * show.
 */
export function nameIsScanned(
  remembered: RememberedNames,
  line: NameableLine,
): boolean {
  return (
    rememberedNameFor(remembered, line) === undefined &&
    pairedNameFor(remembered, line) !== undefined
  );
}

/** True when no layer of the resolver holds an answer for anything. */
function resolvesNothing(remembered: RememberedNames): boolean {
  return (
    remembered.byCode.size === 0 &&
    remembered.byLabel.size === 0 &&
    remembered.byPairing.size === 0
  );
}

/**
 * The save payload in RECORD terms: `displayNameFor`, undone (I.5).
 *
 * `getLineItems` RESOLVES the name it returns, and the line-items editor sends
 * EVERY line back on every save, so the name that arrives for a line nobody
 * touched is the resolver's own answer echoed off the screen. Read as a record
 * it is a rename of a line the user never edited, and that is not cosmetic:
 *
 *   - `collectRenamedProducts` would record a memory entry for it, and an entry
 *     carrying a label CLAIMS that label, which deletes the uncoded row holding
 *     it (`releaseLabelKey`). Two sizes rung up under one printed label is the
 *     ordinary case (D-073), so saving an edit to one line could destroy the
 *     correction the user made on a different product - nobody having typed
 *     anything;
 *   - `insertLineItems` would write the resolved name into `name_normalized`,
 *     overwriting the stored parser read that a backup export is a record of. So
 *     "nothing stored moves" would hold only until the next save.
 *
 * A read that transforms and a write that does not invert cannot round-trip, so
 * the inversion happens HERE, once, at the boundary of the write: everything
 * below it compares record against record, exactly as it did before the display
 * re-derived anything.
 *
 * WHAT COUNTS AS AN ECHO. A payload name is one when it is exactly what the
 * resolver currently shows for that line's STORED identity - the memory's
 * answer, or the paired record's where the memory has none (B.2, P5) - and it
 * is then replaced by the name the row actually stores. The resolution is
 * `displayNameFor`, the same function the display asked, so the value undone
 * here and the value shown cannot be computed two ways: an echoed scanned name
 * is an echo, never a rename that would turn a record's fact into a typed
 * memory row and claim its label key. A name that differs from the resolved one is a correction and passes
 * through untouched, so this can never swallow a real edit; a user who re-typed
 * the name already on screen changed nothing visible either, so suppressing that
 * loses no intent. A CLEARED name is a correction too, and the bluntest one, so
 * it also passes through and the record takes the blank; the memory's answer for
 * that line is withdrawn beside it (`forgottenFor`), which is what stops the
 * next read from re-deriving the name the user just deleted.
 *
 * WHICH STORED ROW A PAYLOAD LINE IS. Its LINE NUMBER, which is the only row
 * identity a delete-and-reinsert replace preserves: `line` is what the read
 * returned and what `insertLineItems` writes back as `line_no`. A payload line
 * the before-image has no row for is one the user ADDED, whose name is theirs by
 * construction; a line number the before-image holds twice identifies no single
 * stored name, so both stand as sent. Neither can be an echo of THIS receipt's
 * read without a row to have been read from.
 *
 * IT ASKS THE MEMORY AS IT STANDS AT SAVE TIME, so it can only tell an echo from
 * an edit while the payload was built from that same memory. A correction made
 * elsewhere in the budget between the read and the save moves the resolver's
 * answer, and an untouched line's echo would then read as a typed name - a
 * rename nobody made, rewriting a stored name and claiming a printed label. That
 * is not left to judgment: `rememberedNamesToken` pins the answers a read was
 * built from, the save presents that token back, and `replaceLineItems` refuses
 * a save whose token has moved (D-I5-c) rather than guessing. So by the time
 * this runs, the memory below IS the one the screen was drawn from.
 *
 * Only the name is ever touched, and only by substituting a value the database
 * already holds - so this cannot introduce a name from anywhere, least of all
 * from the payload it is guarding against. Pure: no I/O, no database.
 */
export function withoutDisplayNameEcho<
  T extends SavedLineName & { line: number },
>(
  saved: readonly T[],
  previous: readonly StoredLineName[],
  remembered: RememberedNames,
): T[] {
  if (resolvesNothing(remembered)) return [...saved];
  const storedByLine = storedLinesByNumber(previous);
  return saved.map((line) => {
    const name = usableName(line.nm);
    if (name === null) return line;
    const stored = storedByLine.get(line.line);
    if (!stored) return line;
    // Not what this line SHOWED: a name the user typed, and the record's to
    // take. The diff reads the same comparison and records it.
    if (nameShownFor(remembered, stored) !== name) return line;
    // Already the record's own name: nothing to undo.
    if (usableName(stored.name) === name) return line;
    return { ...line, nm: stored.name ?? undefined } as T;
  });
}

/**
 * WHICH ANSWERS the memory gave a read, as one opaque string (I.5, D-I5-c).
 *
 * The line-items card renders resolved names and sends every line back on save,
 * so the payload is only interpretable against the memory it was drawn from.
 * Telling an untouched line's echo from a typed name asks what the resolver
 * answers - and if a correction landed elsewhere in the budget in between (a
 * shared budget, or the same user on a second device), the resolver answers
 * something else and every untouched line reads as a rename: stored names
 * rewritten, another product's printed label claimed and deleted, and the
 * receipt withdrawn from the community pool, with nobody having typed anything.
 *
 * So the read hands the editor this token and the save presents it back, and
 * `replaceLineItems` refuses a save whose token has moved. It is the SAME
 * optimistic-concurrency contract the receipt's own `version` already carries,
 * for the second thing this payload depends on. The client is not made the
 * authority on anything by holding it (D-I5-b): it is opaque, it is only ever
 * echoed, and a token that does not match is a refusal, never a licence.
 *
 * IT PINS THE ANSWERS, NOT THE TABLE. A correction to a product this receipt
 * does not print changes no answer here and must not interrupt an edit, so the
 * token is computed over the resolved maps - which is also why a row inserted,
 * renamed or DELETED for a key this receipt does print all move it, where a
 * "latest updated_at" would miss the delete.
 *
 * Both arms are labelled and both halves of every pair are separated, so a name
 * that looks like a key cannot impersonate one, and the pairs are sorted so the
 * same answers hash the same way whatever order the rows arrived in.
 */
export function rememberedNamesToken(remembered: RememberedNames): string {
  const parts: string[] = [];
  const add = (arm: string, entries: ReadonlyMap<string, string>): void => {
    for (const key of [...entries.keys()].sort()) {
      parts.push(`${arm}\u001f${key}\u001f${entries.get(key)!}`);
    }
  };
  add('c', remembered.byCode);
  add('l', remembered.byLabel);
  // The pairing layer too (B.2): a scan that writes a record mid-edit moves
  // the name the screen would show, and a save built before it must be
  // refused for exactly the reason a correction elsewhere is.
  add('p', remembered.byPairing);
  return createHash('sha256').update(parts.join('\u001e')).digest('hex');
}

/**
 * Did the memory SUPPLY the name this line displays (S8, I.4, redefined by
 * I.5)?
 *
 * This is the "Your name" badge, and it is one question asked of one resolver:
 * does `rememberedNameFor` answer for this line at all? It is therefore true on
 * EITHER key - the printed code where a register prints one, and the merchant
 * plus the printed label everywhere else - without the badge holding a second
 * opinion about which key answers. Before I.4 the flag was a SQL join on the
 * code alone, so it could never light at five of the six sampled chains, and a
 * label-resolved name was indistinguishable on screen from a fresh read.
 *
 * WHY IT IS NO LONGER AN EQUALITY. Until I.5 it asked whether the name the row
 * STORES equals the name the resolver gives it. Once `displayNameFor` supplies
 * the displayed name that comparison is trivially true wherever a memory exists
 * and carries no information at all: it would light on every resolved line and
 * be silent only where the resolver already declined. The badge's claim is
 * "this name is yours, not the scanner's", and what makes that true is that the
 * memory PRODUCED it - which is exactly what the resolver answering means.
 *
 * PRECEDENCE IS STILL THE RESOLVER'S. A coded line whose code the budget has
 * named displays that name (I1), and the badge describes that same answer, so
 * the badge and the next scan cannot disagree about what this budget calls a
 * product: they are the same function over the same read.
 *
 * A line the memory does not answer for is not badged, whatever it stores -
 * including a line with no stored name, which the memory cannot name either.
 * Pure, so the derivation is testable without a database, while the SQL it
 * reads from is exercised against a real one.
 */
export function nameIsRemembered(
  remembered: RememberedNames,
  line: NameableLine,
): boolean {
  return rememberedNameFor(remembered, line) !== undefined;
}

/**
 * Replace the model's name with this budget's remembered one, and change
 * NOTHING else (S7b, D3).
 *
 * The line is copied field for field and only `name` is substituted, which is
 * the whole safety property of this step: `product_canonical`, `quantity` and
 * `unit` are what the community rollups aggregate on, so a memory that could
 * touch them would let one budget's judgment re-enter shared data through the
 * next scan - a scan that still carries `user_corrected = false`. The table has
 * no column for them and this function has no way to write them, and a test
 * asserts the applied line differs from the parsed line in `name` ALONE, field
 * by field, so a later edit that widens this fails there rather than in
 * production.
 *
 * A line neither key resolves is returned unchanged, as the same object, so a
 * caller can tell "no memory" from "the same name again" by identity.
 */
export function applyRememberedNames<T extends NameableLine>(
  lines: readonly T[],
  remembered: RememberedNames,
): T[] {
  if (remembered.byCode.size === 0 && remembered.byLabel.size === 0) {
    return [...lines];
  }
  return lines.map((line) => {
    const name = rememberedNameFor(remembered, line);
    return name === undefined || name === line.name ? line : { ...line, name };
  });
}
