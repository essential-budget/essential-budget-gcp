/**
 * Unit tests: which names a line-items save actually CORRECTED
 * (receipt scan accuracy S7a, D1/D2/D3).
 *
 * The editor sends every line back on every save, so the difference between
 * "the user renamed this product" and "the parser named it and the user left it
 * alone" is a diff, not the payload. Getting that wrong would turn a model
 * guess into a remembered correction, which is the opposite of the point.
 */

import { describe, it, expect } from 'bun:test';
import {
  applyRememberedNames,
  nameIsScanned,
  pairedNameFor,
  pairedNamesByLabel,
  NO_PAIRED_NAMES,
  collectRenamedProducts,
  displayNameFor,
  indexRememberedNames,
  nameIsRemembered,
  rememberedNameFor,
  rememberedNameQuery,
  rememberedNamesToken,
  withoutDisplayNameEcho,
  NO_REMEMBERED_NAMES,
  type PreviousLineName,
  type RememberedNames,
  type SavedLineName,
  type StoredLineName,
} from '../receipt-name-memory';

const SABRA = '040822346130';
const PAPER_TOWELS = '194346066780';

/** No merchant on the receipt, so no label key exists on any line (I5). */
const NO_MERCHANT = null;
const PUBLIX = 'PUBLIX';
const WALMART = 'WALMART';

/** The printed line the Walmart fixture's hummus row carries. */
const SABRA_RAW = 'SBR 8OZ PN 040822346130 F 2.97 N';
const SABRA_LABEL = 'SBR 8OZ PN 040822346130 F';
/** Publix: no code at all, a multi-buy offer, and a dual tax mark. */
const BEANS_RAW = 'GW ORG LS BLK BNS 1 @ 10 FOR 10.00 1.00 F';
const BEANS_LABEL = 'GW ORG LS BLK BNS';
const VEGGIE_RAW = 'VEGGIE COMBO BRW R 7.99 T F';
const VEGGIE_LABEL = 'VEGGIE COMBO BRW R';

/** An entry keyed on the printed code alone. */
const codeOnly = (upc: string, name: string) => ({
  upc,
  merchant: null,
  abbreviation: null,
  name,
});

/**
 * `collectRenamedProducts` over fixtures that leave the line numbers implicit.
 *
 * A real save carries `line` on every stored row and every payload line - the
 * only row identity a delete-and-reinsert replace preserves - so the diff
 * matches a payload line to the row it was READ from by that number. The cases
 * below are about keys and names, so the numbers are filled in here in payload
 * order: each fixture row pairs with the payload line in the same position, and
 * any extra payload line stands as one the user ADDED, which is what those
 * cases mean by it. The display-aware cases further down pass their own numbers.
 */
function renamedFrom(
  previous: readonly PreviousLineName[],
  saved: readonly SavedLineName[],
  merchant: string | null,
  remembered: RememberedNames = NO_REMEMBERED_NAMES,
) {
  return collectRenamedProducts(
    previous.map((row, i) => ({ ...row, line: i + 1 })),
    saved.map((row, i) => ({ ...row, line: i + 1 })),
    merchant,
    remembered,
  );
}

describe('collectRenamedProducts', () => {
  it('records a name the user changed', () => {
    const previous: PreviousLineName[] = [
      { upc: SABRA, name: "Sweet Baby Ray's Barbecue Sauce" },
    ];
    const saved: SavedLineName[] = [
      { upc: SABRA, nm: 'Sabra Roasted Pine Nut Hummus', tot: 297 },
    ];
    expect(renamedFrom(previous, saved, NO_MERCHANT)).toEqual([
      codeOnly(SABRA, 'Sabra Roasted Pine Nut Hummus'),
    ]);
  });

  it('records nothing when the name is the parser and the user left it', () => {
    const previous: PreviousLineName[] = [{ upc: SABRA, name: 'Sabra Hummus' }];
    const saved: SavedLineName[] = [
      { upc: SABRA, nm: 'Sabra Hummus', tot: 297 },
      // A money-only edit on another line is still not a name correction.
      { upc: PAPER_TOWELS, nm: null, tot: 897 },
    ];
    expect(renamedFrom(previous, saved, NO_MERCHANT)).toEqual([]);
  });

  it('trims, and treats a blank name as no name at all', () => {
    const previous: PreviousLineName[] = [{ upc: SABRA, name: 'Wrong' }];
    expect(
      renamedFrom(
        previous,
        [{ upc: SABRA, nm: '  Sabra Hummus  ', tot: 297 }],
        NO_MERCHANT,
      ),
    ).toEqual([codeOnly(SABRA, 'Sabra Hummus')]);
    expect(
      renamedFrom(previous, [{ upc: SABRA, nm: '   ', tot: 297 }], NO_MERCHANT),
    ).toEqual([]);
  });

  it('remembers a name the user gave a line that had none', () => {
    // The parse could not name the line, so it stored nothing; the user typed
    // one. That IS a correction of this receipt's read.
    const previous: PreviousLineName[] = [{ upc: SABRA, name: null }];
    expect(
      renamedFrom(
        previous,
        [{ upc: SABRA, nm: 'Sabra Hummus', tot: 297 }],
        NO_MERCHANT,
      ),
    ).toEqual([codeOnly(SABRA, 'Sabra Hummus')]);
  });

  it('ignores a line with no printed code: there is nothing to key on', () => {
    const previous: PreviousLineName[] = [{ upc: null, name: 'Deli Counter' }];
    expect(
      renamedFrom(
        previous,
        [
          { upc: null, nm: 'Deli Sandwich', tot: 464 },
          { nm: 'No code at all', tot: 100 },
        ],
        NO_MERCHANT,
      ),
    ).toEqual([]);
  });

  it('ignores a code that is not a printed product code (D1)', () => {
    // The key is IDENTITY: a junk key remembers a name for the wrong product,
    // which is worse than remembering nothing. Both sides are held to the same
    // contract, so a bad code cannot get in as the "previous" name either.
    const previous: PreviousLineName[] = [
      { upc: 'not-a-code', name: 'Old' },
      { upc: '1234', name: 'Old' },
    ];
    expect(
      renamedFrom(
        previous,
        [
          { upc: 'not-a-code', nm: 'New', tot: 100 },
          // A 4-digit run outside the produce PLU band is not a code.
          { upc: '1234', nm: 'New', tot: 100 },
        ],
        NO_MERCHANT,
      ),
    ).toEqual([]);
  });

  it('ignores a code that is only the line price wearing PLU clothes (D1)', () => {
    // `3499` is a shape-valid PLU and also $34.99, and the contract rejects a
    // code equal to the line's own money. The name memory must not be the one
    // write path that skips that check.
    const previous: PreviousLineName[] = [{ upc: '3499', name: 'Old' }];
    expect(
      renamedFrom(
        previous,
        [{ upc: '3499', nm: 'New', tot: 3499 }],
        NO_MERCHANT,
      ),
    ).toEqual([]);
    expect(
      renamedFrom(
        previous,
        [{ upc: '3499', nm: 'New', tot: 100, unitPrice: 3499 }],
        NO_MERCHANT,
      ),
    ).toEqual([]);
  });

  it('does not remember a code the receipt did not have before', () => {
    // A line the user ADDED by hand is a different act from correcting a read,
    // and nothing about it says the parser would have got this product wrong.
    expect(
      renamedFrom(
        [{ upc: SABRA, name: 'Sabra Hummus' }],
        [
          { upc: SABRA, nm: 'Sabra Hummus', tot: 297 },
          { upc: PAPER_TOWELS, nm: 'Great Value Paper Towels', tot: 897 },
        ],
        NO_MERCHANT,
      ),
    ).toEqual([]);
  });

  it('collapses one product printed twice into a single mapping', () => {
    // The receipt that opened D-073 prints `SBR 8OZ PN` twice under one code,
    // and the editor collapses identical printed lines, so the same correction
    // arrives twice.
    const previous: PreviousLineName[] = [
      { upc: SABRA, name: "Sweet Baby Ray's Barbecue Sauce" },
      { upc: SABRA, name: "Sweet Baby Ray's Barbecue Sauce" },
    ];
    const saved: SavedLineName[] = [
      { upc: SABRA, nm: 'Sabra Hummus', tot: 297 },
      { upc: SABRA, nm: 'Sabra Hummus', tot: 297 },
    ];
    expect(renamedFrom(previous, saved, NO_MERCHANT)).toEqual([
      codeOnly(SABRA, 'Sabra Hummus'),
    ]);
  });

  it('takes the LAST name when one save gives a code two different ones', () => {
    const previous: PreviousLineName[] = [
      { upc: SABRA, name: 'Old' },
      { upc: SABRA, name: 'Old' },
    ];
    expect(
      renamedFrom(
        previous,
        [
          { upc: SABRA, nm: 'First', tot: 297 },
          { upc: SABRA, nm: 'Second', tot: 297 },
        ],
        NO_MERCHANT,
      ),
    ).toEqual([codeOnly(SABRA, 'Second')]);
  });

  it('a changed name wins over a sibling row that kept the old one', () => {
    // Two rows under one code where the user renamed one and left the other:
    // the edit is the signal and the untouched row is silence, so the change is
    // remembered rather than cancelled by its sibling.
    const previous: PreviousLineName[] = [{ upc: SABRA, name: 'Sabra Hummus' }];
    expect(
      renamedFrom(
        previous,
        [
          { upc: SABRA, nm: 'Sabra Roasted Pine Nut Hummus', tot: 297 },
          { upc: SABRA, nm: 'Sabra Hummus', tot: 297 },
        ],
        NO_MERCHANT,
      ),
    ).toEqual([codeOnly(SABRA, 'Sabra Roasted Pine Nut Hummus')]);
  });

  it('produces keys and a name, and nothing else (D3)', () => {
    // The shape itself is the boundary: there is no field here that could carry
    // a canonical product, a quantity or a unit into another receipt. Adding a
    // second KEY widens what a correction can be found by, never what it holds.
    const [entry] = renamedFrom(
      [{ upc: SABRA, name: 'Wrong', rawText: SABRA_RAW }],
      [
        {
          upc: SABRA,
          raw: SABRA_RAW,
          nm: 'Sabra Hummus',
          tot: 297,
          unitPrice: 297,
        },
      ],
      WALMART,
    );
    expect(Object.keys(entry!).sort()).toEqual([
      'abbreviation',
      'merchant',
      'name',
      'upc',
    ]);
    for (const forbidden of ['prod', 'canonicalProduct', 'quantity', 'unit']) {
      expect(entry).not.toHaveProperty(forbidden);
    }
  });

  it('handles an empty receipt and an empty save', () => {
    expect(renamedFrom([], [], NO_MERCHANT)).toEqual([]);
    expect(
      renamedFrom([], [{ upc: SABRA, nm: 'Sabra', tot: 297 }], NO_MERCHANT),
    ).toEqual([]);
    expect(renamedFrom([{ upc: SABRA, name: 'X' }], [], NO_MERCHANT)).toEqual(
      [],
    );
  });
});

/**
 * The second key (I.2, decisions I1/I2/I5): the merchant plus the label the
 * register printed.
 *
 * Five of the six sampled chains print no usable product code, so without this
 * key the correction below is recorded against nothing and the next receipt
 * from the same store repeats the error.
 */
describe('collectRenamedProducts: the merchant + label key (I.2)', () => {
  it('a coded line records BOTH keys, as one thing remembered', () => {
    const previous: PreviousLineName[] = [
      {
        upc: SABRA,
        name: "Sweet Baby Ray's Barbecue Sauce",
        rawText: SABRA_RAW,
      },
    ];
    expect(
      renamedFrom(
        previous,
        [
          {
            upc: SABRA,
            raw: SABRA_RAW,
            nm: 'Sabra Roasted Pine Nut Hummus',
            tot: 297,
          },
        ],
        WALMART,
      ),
    ).toEqual([
      {
        upc: SABRA,
        merchant: WALMART,
        abbreviation: SABRA_LABEL,
        name: 'Sabra Roasted Pine Nut Hummus',
      },
    ]);
  });

  it('an uncoded line records the label key alone (the Publix case)', () => {
    const previous: PreviousLineName[] = [
      { upc: null, name: 'Green Beans', rawText: BEANS_RAW },
    ];
    expect(
      renamedFrom(
        previous,
        [
          {
            raw: BEANS_RAW,
            nm: 'Greenwise Organic Low-Sodium Black Beans',
            tot: 100,
          },
        ],
        PUBLIX,
      ),
    ).toEqual([
      {
        upc: null,
        merchant: PUBLIX,
        abbreviation: BEANS_LABEL,
        name: 'Greenwise Organic Low-Sodium Black Beans',
      },
    ]);
  });

  it('a line with neither key records nothing', () => {
    // No printed code, and a printed line that normalizes to no usable label:
    // there is no identity to attach the name to, so nothing is remembered.
    expect(
      renamedFrom(
        [{ upc: null, name: 'Something', rawText: '7.99 T' }],
        [{ raw: '7.99 T', nm: 'A name with nowhere to live', tot: 799 }],
        PUBLIX,
      ),
    ).toEqual([]);
  });

  it('a receipt that named no merchant records no label key (I5)', () => {
    // An unnamed merchant would put every store in one namespace, so the label
    // key simply does not exist on that receipt - the code key still does.
    const previous: PreviousLineName[] = [
      { upc: SABRA, name: 'Wrong', rawText: SABRA_RAW },
      { upc: null, name: 'Also wrong', rawText: BEANS_RAW },
    ];
    const saved: SavedLineName[] = [
      { upc: SABRA, raw: SABRA_RAW, nm: 'Sabra Hummus', tot: 297 },
      { raw: BEANS_RAW, nm: 'Black Beans', tot: 100 },
    ];
    expect(renamedFrom(previous, saved, null)).toEqual([
      codeOnly(SABRA, 'Sabra Hummus'),
    ]);
    // A blank merchant is no merchant: it must not become a namespace either.
    expect(renamedFrom(previous, saved, '   ')).toEqual([
      codeOnly(SABRA, 'Sabra Hummus'),
    ]);
  });

  it('keys on the PRINTED line, never on the name being corrected (I2)', () => {
    // Keying on the model's name would remember the correction against the very
    // mistake it fixes, and the next receipt would look up a name nobody prints.
    const [entry] = renamedFrom(
      [{ upc: null, name: 'Veggie Burger', rawText: VEGGIE_RAW }],
      [{ raw: VEGGIE_RAW, nm: 'Veggie Combo Brown Rice Bowl', tot: 799 }],
      PUBLIX,
    );
    expect(entry!.abbreviation).toBe(VEGGIE_LABEL);
    expect(entry!.abbreviation).not.toBe('Veggie Combo Brown Rice Bowl');
    // The till's own columns (the price, both tax marks) are not in the key,
    // or the same product would key differently on the next visit.
    expect(entry!.abbreviation).not.toContain('7.99');
    expect(entry!.abbreviation).not.toContain('T F');
  });

  it('a label the receipt never printed cannot be introduced by the payload', () => {
    // The keys come from the STORED rows; a client that sends a printed line
    // the receipt does not have is describing a line it added by hand, which is
    // not a correction of anything this parse read.
    expect(
      renamedFrom(
        [{ upc: null, name: 'Green Beans', rawText: BEANS_RAW }],
        [
          { raw: BEANS_RAW, nm: 'Green Beans', tot: 100 },
          {
            raw: 'INVENTED PRODUCT LINE 9.99 F',
            nm: 'Free real estate',
            tot: 999,
          },
        ],
        PUBLIX,
      ),
    ).toEqual([]);
  });

  it('an edited printed line cannot smuggle in a label key', () => {
    // The code's correction is real, but the printed text the payload carries
    // is not one this receipt printed, so it is not an identity: recording it
    // would let a client attach a name to any label it liked, at a merchant it
    // does not shop at, for every future receipt.
    expect(
      renamedFrom(
        [{ upc: SABRA, name: 'Wrong', rawText: SABRA_RAW }],
        [
          {
            upc: SABRA,
            raw: 'A LABEL THIS RECEIPT NEVER PRINTED 2.97 N',
            nm: 'Sabra Hummus',
            tot: 297,
          },
        ],
        WALMART,
      ),
    ).toEqual([codeOnly(SABRA, 'Sabra Hummus')]);
  });

  it('a code the receipt did not print is not remembered by the label edit', () => {
    // The mirror of the case above: the LABEL is the receipt's, the code is
    // typed in, so the correction is recorded under the label alone.
    expect(
      renamedFrom(
        [{ upc: null, name: 'Green Beans', rawText: BEANS_RAW }],
        [{ upc: SABRA, raw: BEANS_RAW, nm: 'Black Beans', tot: 100 }],
        PUBLIX,
      ),
    ).toEqual([
      {
        upc: null,
        merchant: PUBLIX,
        abbreviation: BEANS_LABEL,
        name: 'Black Beans',
      },
    ]);
  });

  it('an unchanged name records nothing on either key', () => {
    expect(
      renamedFrom(
        [{ upc: SABRA, name: 'Sabra Hummus', rawText: SABRA_RAW }],
        [{ upc: SABRA, raw: SABRA_RAW, nm: 'Sabra Hummus', tot: 299 }],
        WALMART,
      ),
    ).toEqual([]);
  });

  it('one label claimed twice in a save goes to the LAST line, per key', () => {
    // Two sizes rung up under one printed label, each with its own code. The
    // later line takes the label; the earlier one keeps its own code key rather
    // than losing its correction to a collision it did not cause.
    const previous: PreviousLineName[] = [
      { upc: SABRA, name: 'Old small', rawText: 'SBR PN 2.97 N' },
      { upc: PAPER_TOWELS, name: 'Old large', rawText: 'SBR PN 5.97 N' },
    ];
    expect(
      renamedFrom(
        previous,
        [
          { upc: SABRA, raw: 'SBR PN 2.97 N', nm: 'Sabra 8oz', tot: 297 },
          {
            upc: PAPER_TOWELS,
            raw: 'SBR PN 5.97 N',
            nm: 'Sabra 16oz',
            tot: 597,
          },
        ],
        WALMART,
      ),
    ).toEqual([
      codeOnly(SABRA, 'Sabra 8oz'),
      {
        upc: PAPER_TOWELS,
        merchant: WALMART,
        abbreviation: 'SBR PN',
        name: 'Sabra 16oz',
      },
    ]);
  });

  it('a correction seen only through the label still records it', () => {
    // The user typed a code onto a line that never printed one. The code is not
    // a key this receipt had, so it is not remembered; the label is, and the
    // correction is not lost.
    expect(
      renamedFrom(
        [{ upc: null, name: 'Green Beans', rawText: BEANS_RAW }],
        [
          {
            upc: SABRA,
            raw: BEANS_RAW,
            nm: 'Greenwise Organic Black Beans',
            tot: 100,
          },
        ],
        PUBLIX,
      ),
    ).toEqual([
      {
        upc: null,
        merchant: PUBLIX,
        abbreviation: BEANS_LABEL,
        name: 'Greenwise Organic Black Beans',
      },
    ]);
  });
});

/** A memory holding whatever the case under test needs, under either key,
 * plus the names the paired records supply (B.2, the third layer). */
function memory(
  byCode: Record<string, string> = {},
  byLabel: Record<string, string> = {},
  byPairing: Record<string, string> = {},
): RememberedNames {
  return {
    byCode: new Map(Object.entries(byCode)),
    byLabel: new Map(Object.entries(byLabel)),
    byPairing: new Map(Object.entries(byPairing)),
  };
}

describe('rememberedNameQuery (I.3)', () => {
  it('asks about the printed codes, deduped', () => {
    // The receipt that opened D-073 prints one product on two lines; the
    // lookup is about identities, not lines.
    const query = rememberedNameQuery(
      [
        { upc: SABRA, name: null, rawText: SABRA_RAW },
        { upc: SABRA, name: null, rawText: SABRA_RAW },
        { upc: PAPER_TOWELS, name: null, rawText: 'GV PREM 6M 8.97 X' },
      ],
      NO_MERCHANT,
    );
    expect(query.codes.sort()).toEqual([PAPER_TOWELS, SABRA].sort());
  });

  it('asks about no code a register did not print as one', () => {
    // Target and AutoZone print a 9-digit internal item number. It is not a
    // barcode, the write path refuses it as a key, and asking about it here
    // would look up an identity nothing was ever recorded under.
    const query = rememberedNameQuery(
      [
        { upc: '081020322', name: null, rawText: 'TGT TEE 081020322 12.99 T' },
        { upc: null, name: null, rawText: 'PLAIN TEE 12.99' },
      ],
      NO_MERCHANT,
    );
    expect(query.codes).toEqual([]);
  });

  it('asks about the printed labels when the receipt named a merchant', () => {
    const query = rememberedNameQuery(
      [
        { upc: null, name: null, rawText: BEANS_RAW },
        { upc: null, name: null, rawText: VEGGIE_RAW },
      ],
      PUBLIX,
    );
    expect(query.merchant).toBe(PUBLIX);
    expect(query.labels.sort()).toEqual([BEANS_LABEL, VEGGIE_LABEL].sort());
  });

  it('asks about the label under the SAME key a correction records', () => {
    // The one property that makes the two sides meet: the lookup key and the
    // recorded key are the same function of the same printed line. Asserted as
    // a pair rather than by restating the normalizer's output.
    const [recorded] = renamedFrom(
      [{ upc: null, name: 'Beans', rawText: BEANS_RAW }],
      [{ upc: null, nm: 'Greenwise Organic Black Beans', raw: BEANS_RAW }],
      PUBLIX,
    );
    const query = rememberedNameQuery(
      [{ upc: null, name: null, rawText: BEANS_RAW }],
      PUBLIX,
    );
    expect(query.labels).toEqual([recorded!.abbreviation!]);
    expect(query.merchant).toBe(recorded!.merchant!);
  });

  it('asks about NO label when the receipt named no merchant (I5)', () => {
    // An unnamed merchant would put every store in one namespace, so a receipt
    // whose merchant did not parse asks about its codes alone.
    const query = rememberedNameQuery(
      [{ upc: SABRA, name: null, rawText: BEANS_RAW }],
      NO_MERCHANT,
    );
    expect(query.labels).toEqual([]);
    expect(query.merchant).toBeNull();
    expect(query.codes).toEqual([SABRA]);
  });

  it('asks about no label a line printed nothing usable for', () => {
    const query = rememberedNameQuery(
      [
        { upc: null, name: null, rawText: '2.97' },
        { upc: null, name: null, rawText: null },
      ],
      PUBLIX,
    );
    expect(query.labels).toEqual([]);
    // With no label to scope, the merchant is not carried either: half a
    // two-part key cannot look anything up.
    expect(query.merchant).toBeNull();
  });

  it('asks about the labels deduped', () => {
    const query = rememberedNameQuery(
      [
        { upc: null, name: null, rawText: 'GW ORG LS BLK BNS 1.00 F' },
        {
          upc: null,
          name: null,
          rawText: 'GW ORG LS BLK BNS 1 @ 10 FOR 10.00 1.00 F',
        },
      ],
      PUBLIX,
    );
    expect(query.labels).toEqual([BEANS_LABEL]);
  });

  it('asks about nothing at all when a receipt has neither key', () => {
    const query = rememberedNameQuery(
      [{ upc: null, name: null, rawText: BEANS_RAW }],
      NO_MERCHANT,
    );
    expect(query).toEqual({ codes: [], merchant: null, labels: [] });
  });
});

describe('indexRememberedNames (I.3)', () => {
  it('indexes a row under both keys when both were asked about', () => {
    const query = rememberedNameQuery(
      [{ upc: SABRA, name: null, rawText: SABRA_RAW }],
      WALMART,
    );
    const indexed = indexRememberedNames(
      [
        {
          upc: SABRA,
          merchant: WALMART,
          abbreviation: SABRA_LABEL,
          name: 'Sabra Hummus',
        },
      ],
      query,
    );
    expect(indexed.byCode.get(SABRA)).toBe('Sabra Hummus');
    expect(indexed.byLabel.get(SABRA_LABEL)).toBe('Sabra Hummus');
  });

  it('indexes a row only under the key it was ASKED about', () => {
    // A coded row also holds the label the line printed when it was corrected.
    // This receipt never printed that label, so resolving on it would be a
    // lookup on a key the caller never derived.
    const query = rememberedNameQuery(
      [{ upc: SABRA, name: null, rawText: SABRA_RAW }],
      WALMART,
    );
    const indexed = indexRememberedNames(
      [
        {
          upc: SABRA,
          merchant: WALMART,
          abbreviation: VEGGIE_LABEL,
          name: 'Sabra Hummus',
        },
      ],
      query,
    );
    expect(indexed.byCode.get(SABRA)).toBe('Sabra Hummus');
    expect(indexed.byLabel.size).toBe(0);
  });

  it("never indexes ANOTHER merchant's label off a row matched on its CODE (I7)", () => {
    // The leak this check exists for. The code arm of the read is deliberately
    // NOT merchant-scoped - a printed code names the same product at every
    // store - so a row recorded at Publix, carrying BOTH keys, comes back for
    // this Walmart receipt's coded line. Its Publix label must not then answer
    // for the Walmart line that happens to print the same abbreviation: the
    // label means something only at the register that printed it.
    const query = rememberedNameQuery(
      [
        { upc: SABRA, name: null, rawText: SABRA_RAW },
        { upc: null, name: null, rawText: BEANS_RAW },
      ],
      WALMART,
    );
    const indexed = indexRememberedNames(
      [
        {
          upc: SABRA,
          merchant: PUBLIX,
          abbreviation: BEANS_LABEL,
          name: 'Greenwise Black Beans (named at Publix)',
        },
      ],
      query,
    );
    // The CODE arm still answers: a code is the same product anywhere.
    expect(indexed.byCode.get(SABRA)).toBe(
      'Greenwise Black Beans (named at Publix)',
    );
    expect([...indexed.byLabel]).toEqual([]);
  });

  it("indexes that same label when the row IS this receipt's merchant", () => {
    // The control for the case above: identical row and identical query, with
    // only the recorded merchant changed, so the silence there is the merchant
    // comparison and not a label that never matched.
    const query = rememberedNameQuery(
      [
        { upc: SABRA, name: null, rawText: SABRA_RAW },
        { upc: null, name: null, rawText: BEANS_RAW },
      ],
      WALMART,
    );
    const indexed = indexRememberedNames(
      [
        {
          upc: SABRA,
          merchant: WALMART,
          abbreviation: BEANS_LABEL,
          name: 'Greenwise Black Beans',
        },
      ],
      query,
    );
    expect(indexed.byLabel.get(BEANS_LABEL)).toBe('Greenwise Black Beans');
  });

  it('indexes no label at all for a receipt with no merchant (I5)', () => {
    // Without a merchant there is no label key, so a row whose merchant column
    // is also null must not pair with it: two absent halves are not a match.
    const query = rememberedNameQuery(
      [{ upc: SABRA, name: null, rawText: SABRA_RAW }],
      NO_MERCHANT,
    );
    const indexed = indexRememberedNames(
      [
        {
          upc: SABRA,
          merchant: null,
          abbreviation: SABRA_LABEL,
          name: 'Sabra Hummus',
        },
      ],
      query,
    );
    expect(indexed.byCode.get(SABRA)).toBe('Sabra Hummus');
    expect([...indexed.byLabel]).toEqual([]);
  });

  it('indexes a keyless-for-this-receipt row under nothing', () => {
    const query = rememberedNameQuery(
      [{ upc: null, name: null, rawText: BEANS_RAW }],
      PUBLIX,
    );
    const indexed = indexRememberedNames(
      [
        {
          upc: PAPER_TOWELS,
          merchant: null,
          abbreviation: null,
          name: 'Paper Towels',
        },
      ],
      query,
    );
    expect(indexed.byCode.size).toBe(0);
    expect(indexed.byLabel.size).toBe(0);
  });

  it('indexes nothing from no rows', () => {
    const indexed = indexRememberedNames(
      [],
      rememberedNameQuery(
        [{ upc: SABRA, name: null, rawText: SABRA_RAW }],
        WALMART,
      ),
    );
    expect(indexed.byCode.size).toBe(0);
    expect(indexed.byLabel.size).toBe(0);
  });
});

describe('rememberedNameFor (I.3, code first then label)', () => {
  it('resolves a coded line on its code', () => {
    expect(
      rememberedNameFor(memory({ [SABRA]: 'Sabra Hummus' }), {
        upc: SABRA,
        name: "Sweet Baby Ray's Barbecue Sauce",
        rawText: SABRA_RAW,
      }),
    ).toBe('Sabra Hummus');
  });

  it('the CODE wins when both keys match and disagree (I1)', () => {
    // A code names one product at one manufacturer; a label names one only at
    // the register that printed it, and two sizes can be rung up under a single
    // abbreviation. So the stronger identity answers.
    expect(
      rememberedNameFor(
        memory(
          { [SABRA]: 'Sabra Hummus 8oz' },
          { [SABRA_LABEL]: 'Sabra Hummus 16oz' },
        ),
        { upc: SABRA, name: 'Hummus', rawText: SABRA_RAW },
      ),
    ).toBe('Sabra Hummus 8oz');
  });

  it('resolves an UNCODED line on the merchant label', () => {
    // The case at five of the six sampled chains, and the whole point of I.3.
    expect(
      rememberedNameFor(
        memory({}, { [BEANS_LABEL]: 'Greenwise Organic Black Beans' }),
        {
          upc: null,
          name: 'GW Org Beans',
          rawText: BEANS_RAW,
        },
      ),
    ).toBe('Greenwise Organic Black Beans');
  });

  it('falls back to the label when the code names nothing', () => {
    // A register that printed the code on one visit and not the next, or an OCR
    // read that differed, is the ordinary way a correction would be lost.
    expect(
      rememberedNameFor(memory({}, { [SABRA_LABEL]: 'Sabra Hummus' }), {
        upc: SABRA,
        name: 'Hummus',
        rawText: SABRA_RAW,
      }),
    ).toBe('Sabra Hummus');
  });

  it('resolves nothing for a line neither key names', () => {
    expect(
      rememberedNameFor(
        memory({ [SABRA]: 'Sabra Hummus' }, { [BEANS_LABEL]: 'Beans' }),
        {
          upc: PAPER_TOWELS,
          name: 'Paper Towels',
          rawText: 'GV PREM 6M 194346066780 8.97 X',
        },
      ),
    ).toBeUndefined();
  });

  it('resolves nothing for a line with no printed text and no code', () => {
    expect(
      rememberedNameFor(memory({}, { [BEANS_LABEL]: 'Beans' }), {
        upc: null,
        name: 'Hand-added line',
      }),
    ).toBeUndefined();
  });

  it('never resolves a label on the model NAME (I2)', () => {
    // The name is the thing being corrected, so keying on it would remember a
    // correction against the mistake it fixes. Only the PRINTED text is a key.
    expect(
      rememberedNameFor(
        memory({}, { [BEANS_LABEL]: 'Greenwise Organic Black Beans' }),
        {
          upc: null,
          name: BEANS_LABEL,
          rawText: 'SOMETHING ELSE ENTIRELY 1.00 F',
        },
      ),
    ).toBeUndefined();
  });
});

describe('displayNameFor (I.5: the name a display path shows)', () => {
  it("shows this budget's name for a coded line", () => {
    expect(
      displayNameFor(memory({ [SABRA]: 'Sabra Roasted Pine Nut Hummus' }), {
        upc: SABRA,
        name: "Sweet Baby Ray's Barbecue Sauce",
        rawText: SABRA_RAW,
      }),
    ).toBe('Sabra Roasted Pine Nut Hummus');
  });

  it('shows it on a line recorded BEFORE the correction (the point of I.5)', () => {
    // The receipt was filed months ago and stores the parser's read. Nothing
    // stored is rewritten; what changes is what the user is shown.
    const filedLine = {
      upc: null,
      name: 'GW Org Beans',
      rawText: BEANS_RAW,
    };
    expect(
      displayNameFor(
        memory({}, { [BEANS_LABEL]: 'Greenwise Organic Black Beans' }),
        filedLine,
      ),
    ).toBe('Greenwise Organic Black Beans');
    // The line itself is untouched by the call.
    expect(filedLine.name).toBe('GW Org Beans');
  });

  it('keeps the stored name when the budget has never named the product', () => {
    expect(
      displayNameFor(NO_REMEMBERED_NAMES, {
        upc: SABRA,
        name: "Sweet Baby Ray's Barbecue Sauce",
        rawText: SABRA_RAW,
      }),
    ).toBe("Sweet Baby Ray's Barbecue Sauce");
  });

  it('follows the CODE when the two keys disagree (I1)', () => {
    // Same precedence as the next scan, because it is the same resolver: a
    // display that preferred the label would show a name the next scan would
    // immediately replace.
    expect(
      displayNameFor(
        memory(
          { [SABRA]: 'Sabra Hummus 8oz' },
          { [SABRA_LABEL]: 'Sabra Hummus 16oz' },
        ),
        { upc: SABRA, name: 'Sabra Hummus 16oz', rawText: SABRA_RAW },
      ),
    ).toBe('Sabra Hummus 8oz');
  });

  it('returns null for a line with no stored name and no memory', () => {
    // A display path shows nothing rather than inventing a label.
    expect(
      displayNameFor(NO_REMEMBERED_NAMES, {
        upc: null,
        name: null,
        rawText: BEANS_RAW,
      }),
    ).toBeNull();
  });

  it('names a line that stores no name at all when the budget named it', () => {
    expect(
      displayNameFor(memory({}, { [BEANS_LABEL]: 'Greenwise Black Beans' }), {
        upc: null,
        name: null,
        rawText: BEANS_RAW,
      }),
    ).toBe('Greenwise Black Beans');
  });

  it("never shows another merchant's label answer (I7)", () => {
    // `byLabel` is already scoped to one merchant by the read, so a memory
    // recorded elsewhere simply is not in it - and the stored name stands.
    expect(
      displayNameFor(memory({}, {}), {
        upc: null,
        name: 'GW Org Beans',
        rawText: BEANS_RAW,
      }),
    ).toBe('GW Org Beans');
    // Control: the same line under this merchant's memory does move.
    expect(
      displayNameFor(memory({}, { [BEANS_LABEL]: 'Greenwise Beans' }), {
        upc: null,
        name: 'GW Org Beans',
        rawText: BEANS_RAW,
      }),
    ).toBe('Greenwise Beans');
  });
});

describe('withoutDisplayNameEcho (I.5: the display resolution, undone)', () => {
  /** A stored row as the before-image holds it. */
  const stored = (
    overrides: Partial<StoredLineName> & { line: number },
  ): StoredLineName => ({
    upc: null,
    name: null,
    rawText: null,
    ...overrides,
  });

  /** The payload shape the line-items editor actually sends back. */
  const payload = (
    overrides: Partial<SavedLineName> & { line: number },
  ): SavedLineName & { line: number } => ({
    upc: null,
    nm: null,
    raw: null,
    tot: 297,
    ...overrides,
  });

  it('restores the stored name when the payload is the resolver echoed back', () => {
    // The read showed 'Sabra Hummus 8oz' for a line STORING 'Sbr 8oz Pn'; the
    // editor sent that display name back for a line nobody edited.
    const [line] = withoutDisplayNameEcho(
      [
        payload({
          line: 1,
          upc: SABRA,
          nm: 'Sabra Hummus 8oz',
          raw: SABRA_RAW,
        }),
      ],
      [stored({ line: 1, upc: SABRA, name: 'Sbr 8oz Pn', rawText: SABRA_RAW })],
      memory({ [SABRA]: 'Sabra Hummus 8oz' }),
    );
    expect(line!.nm).toBe('Sbr 8oz Pn');
  });

  it('restores it on the LABEL key too, which is where five chains in six live', () => {
    const [line] = withoutDisplayNameEcho(
      [
        payload({
          line: 4,
          nm: 'Greenwise Organic Black Beans',
          raw: BEANS_RAW,
        }),
      ],
      [stored({ line: 4, name: 'GW Org Beans', rawText: BEANS_RAW })],
      memory({}, { [BEANS_LABEL]: 'Greenwise Organic Black Beans' }),
    );
    expect(line!.nm).toBe('GW Org Beans');
  });

  it('lets a REAL correction through untouched', () => {
    // The user typed something that is neither the stored name nor the one on
    // screen. That is the edit this whole memory exists to record.
    const [line] = withoutDisplayNameEcho(
      [
        payload({
          line: 1,
          upc: SABRA,
          nm: 'Sabra Roasted Pine Nut Hummus',
          raw: SABRA_RAW,
        }),
      ],
      [stored({ line: 1, upc: SABRA, name: 'Sbr 8oz Pn', rawText: SABRA_RAW })],
      memory({ [SABRA]: 'Sabra Hummus 8oz' }),
    );
    expect(line!.nm).toBe('Sabra Roasted Pine Nut Hummus');
  });

  it('touches the name and NOTHING else', () => {
    // The guard rewrites one field of a save payload, so what it leaves alone
    // is the property worth asserting field by field.
    const sent = {
      ...payload({
        line: 1,
        upc: SABRA,
        nm: 'Sabra Hummus 8oz',
        raw: SABRA_RAW,
      }),
      prod: 'hummus',
      qty: 1,
      unit: 'ea',
      unitPrice: 297,
      disc: false,
      ded: true,
    };
    const [line] = withoutDisplayNameEcho(
      [sent],
      [stored({ line: 1, upc: SABRA, name: 'Sbr 8oz Pn', rawText: SABRA_RAW })],
      memory({ [SABRA]: 'Sabra Hummus 8oz' }),
    );
    expect(line).toEqual({ ...sent, nm: 'Sbr 8oz Pn' });
  });

  it('lets a CLEARED name through, so the record takes the clear', () => {
    // Emptying the input is an edit, not an echo: the record loses the name and
    // the memory's answer is withdrawn beside it, or the next read puts the
    // deleted name straight back on screen.
    for (const nm of [undefined, '', '  ']) {
      const [line] = withoutDisplayNameEcho(
        [payload({ line: 4, nm, raw: BEANS_RAW })],
        [stored({ line: 4, name: 'GW Org Beans', rawText: BEANS_RAW })],
        memory({}, { [BEANS_LABEL]: 'Greenwise Organic Black Beans' }),
      );
      expect(line!.nm).toBe(nm);
    }
  });

  it('leaves a payload that already carries the stored name alone', () => {
    const sent = [
      payload({ line: 1, upc: SABRA, nm: 'Sbr 8oz Pn', raw: SABRA_RAW }),
    ];
    expect(
      withoutDisplayNameEcho(
        sent,
        [
          stored({
            line: 1,
            upc: SABRA,
            name: 'Sbr 8oz Pn',
            rawText: SABRA_RAW,
          }),
        ],
        memory({ [SABRA]: 'Sabra Hummus 8oz' }),
      )[0],
    ).toBe(sent[0]!);
  });

  it('undoes the echo LINE BY LINE, so one real edit still records', () => {
    // The save the trap is about: the user renamed line 2 and line 1 came back
    // exactly as the screen showed it.
    const undone = withoutDisplayNameEcho(
      [
        payload({
          line: 1,
          upc: SABRA,
          nm: 'Sabra Hummus 8oz',
          raw: SABRA_RAW,
        }),
        payload({ line: 2, nm: 'Greenwise Black Beans', raw: BEANS_RAW }),
      ],
      [
        stored({
          line: 1,
          upc: SABRA,
          name: 'Sbr 8oz Pn',
          rawText: SABRA_RAW,
        }),
        stored({ line: 2, name: 'GW Org Beans', rawText: BEANS_RAW }),
      ],
      memory({ [SABRA]: 'Sabra Hummus 8oz' }),
    );
    expect(undone.map((l) => l.nm)).toEqual([
      'Sbr 8oz Pn',
      'Greenwise Black Beans',
    ]);
  });

  it('does not restore across lines: the echo is matched to its OWN row', () => {
    // Same product remembered, but the payload's line number belongs to the
    // other row. Nothing may be copied from a row this line is not.
    const [line] = withoutDisplayNameEcho(
      [
        payload({
          line: 2,
          upc: SABRA,
          nm: 'Sabra Hummus 8oz',
          raw: SABRA_RAW,
        }),
      ],
      [stored({ line: 1, upc: SABRA, name: 'Sbr 8oz Pn', rawText: SABRA_RAW })],
      memory({ [SABRA]: 'Sabra Hummus 8oz' }),
    );
    expect(line!.nm).toBe('Sabra Hummus 8oz');
  });

  it('leaves a line the user ADDED alone: it was never read from a row', () => {
    const [line] = withoutDisplayNameEcho(
      [
        payload({
          line: 9,
          nm: 'Greenwise Organic Black Beans',
          raw: BEANS_RAW,
        }),
      ],
      [stored({ line: 1, name: 'GW Org Beans', rawText: BEANS_RAW })],
      memory({}, { [BEANS_LABEL]: 'Greenwise Organic Black Beans' }),
    );
    expect(line!.nm).toBe('Greenwise Organic Black Beans');
  });

  it('restores nothing from a line number two stored rows answer to', () => {
    // No unique constraint holds line numbers apart, and two rows answering to
    // one line number name no single stored value, so the payload stands as
    // sent rather than taking an arbitrary row's.
    const [line] = withoutDisplayNameEcho(
      [
        payload({
          line: 1,
          nm: 'Greenwise Organic Black Beans',
          raw: BEANS_RAW,
        }),
      ],
      [
        stored({ line: 1, name: 'GW Org Beans', rawText: BEANS_RAW }),
        stored({ line: 1, name: 'GW Organic Beans', rawText: BEANS_RAW }),
      ],
      memory({}, { [BEANS_LABEL]: 'Greenwise Organic Black Beans' }),
    );
    expect(line!.nm).toBe('Greenwise Organic Black Beans');
  });

  it('gives an empty memory back exactly what it was sent', () => {
    const sent = [
      payload({ line: 1, upc: SABRA, nm: 'Sabra Hummus 8oz', raw: SABRA_RAW }),
    ];
    expect(
      withoutDisplayNameEcho(
        sent,
        [
          stored({
            line: 1,
            upc: SABRA,
            name: 'Sbr 8oz Pn',
            rawText: SABRA_RAW,
          }),
        ],
        NO_REMEMBERED_NAMES,
      ),
    ).toEqual(sent);
  });

  it('restores a row that stored NO name at all', () => {
    // The parse could not name the line, the memory named it on screen, and the
    // echo would have written that display value into the record.
    const [line] = withoutDisplayNameEcho(
      [
        payload({
          line: 1,
          nm: 'Greenwise Organic Black Beans',
          raw: BEANS_RAW,
        }),
      ],
      [stored({ line: 1, name: null, rawText: BEANS_RAW })],
      memory({}, { [BEANS_LABEL]: 'Greenwise Organic Black Beans' }),
    );
    expect(line!.nm).toBeUndefined();
  });

  it('follows the resolver the DISPLAY used: the code, when the keys disagree', () => {
    // The screen showed the code's answer (I1), so that is the only value that
    // can be an echo. The label's answer arriving instead is a user picking it.
    const undone = withoutDisplayNameEcho(
      [
        payload({
          line: 1,
          upc: SABRA,
          nm: 'Sabra Hummus 8oz',
          raw: SABRA_RAW,
        }),
        payload({
          line: 2,
          upc: SABRA,
          nm: 'Sabra Hummus 16oz',
          raw: SABRA_RAW,
        }),
      ],
      [
        stored({
          line: 1,
          upc: SABRA,
          name: 'Sbr 8oz Pn',
          rawText: SABRA_RAW,
        }),
        stored({
          line: 2,
          upc: SABRA,
          name: 'Sbr 8oz Pn',
          rawText: SABRA_RAW,
        }),
      ],
      memory(
        { [SABRA]: 'Sabra Hummus 8oz' },
        { [SABRA_LABEL]: 'Sabra Hummus 16oz' },
      ),
    );
    expect(undone.map((l) => l.nm)).toEqual([
      'Sbr 8oz Pn',
      'Sabra Hummus 16oz',
    ]);
  });
});

describe('nameIsRemembered (S8, I.4; redefined by I.5)', () => {
  it('flags a coded line the budget has named', () => {
    expect(
      nameIsRemembered(memory({ [SABRA]: 'Sabra Hummus' }), {
        upc: SABRA,
        name: 'Sabra Hummus',
        rawText: SABRA_RAW,
      }),
    ).toBe(true);
  });

  it('flags an UNCODED line named under its label', () => {
    // The whole of I.4: at five of the six sampled chains the line prints no
    // code, so a code-only derivation could never mark the user's own name.
    expect(
      nameIsRemembered(
        memory({}, { [BEANS_LABEL]: 'Greenwise Organic Black Beans' }),
        {
          upc: null,
          name: 'Greenwise Organic Black Beans',
          rawText: BEANS_RAW,
        },
      ),
    ).toBe(true);
  });

  it('flags a coded line that fell back to its label', () => {
    // The line prints a code the budget has never named, so the name it shows
    // came from the label - and it is still the budget's own name.
    expect(
      nameIsRemembered(memory({}, { [SABRA_LABEL]: 'Sabra Hummus' }), {
        upc: SABRA,
        name: 'Sabra Hummus',
        rawText: SABRA_RAW,
      }),
    ).toBe(true);
  });

  it('flags a line whose STORED name is stale, because the display is not (I.5)', () => {
    // Before I.5 this was the "do not badge" case: the row still held the
    // parser's read, so claiming it as the user's name would have been a lie.
    // Now the same memory SUPPLIES what the line displays, so the badge is
    // exactly true - and it is the same answer `displayNameFor` gives.
    const line = { upc: null, name: 'GW Org Beans', rawText: BEANS_RAW };
    const remembered = memory(
      {},
      { [BEANS_LABEL]: 'Greenwise Organic Black Beans' },
    );
    expect(nameIsRemembered(remembered, line)).toBe(true);
    expect(displayNameFor(remembered, line)).toBe(
      'Greenwise Organic Black Beans',
    );
  });

  it('does NOT flag a line the memory cannot answer for', () => {
    // The label is remembered at this merchant, but for a DIFFERENT printed
    // line, so nothing resolves and the row shows the parser's read.
    const line = { upc: null, name: 'GW Org Beans', rawText: BEANS_RAW };
    expect(
      nameIsRemembered(memory({}, { [VEGGIE_LABEL]: 'Veggie Combo' }), line),
    ).toBe(false);
    // Control: the SAME line under a memory holding its own label does flag, so
    // the absence above is the key and not a derivation that never fires.
    expect(
      nameIsRemembered(memory({}, { [BEANS_LABEL]: 'GW Org Beans' }), line),
    ).toBe(true);
  });

  it('agrees with the resolver when the two keys disagree (I1)', () => {
    // The code answers, so the code's name is what the line displays and what
    // the badge describes. A badge derived separately from the display could
    // claim the label's answer while the screen showed the code's.
    const line = { upc: SABRA, name: 'Sabra Hummus 16oz', rawText: SABRA_RAW };
    const remembered = memory(
      { [SABRA]: 'Sabra Hummus 8oz' },
      { [SABRA_LABEL]: 'Sabra Hummus 16oz' },
    );
    expect(nameIsRemembered(remembered, line)).toBe(true);
    expect(displayNameFor(remembered, line)).toBe('Sabra Hummus 8oz');
  });

  it('flags a line with no stored name that the memory names', () => {
    // The badge describes what is ON SCREEN, and what is on screen here is the
    // remembered name.
    const line = { upc: null, name: null, rawText: BEANS_RAW };
    const remembered = memory({}, { [BEANS_LABEL]: 'Greenwise Beans' });
    expect(nameIsRemembered(remembered, line)).toBe(true);
    expect(displayNameFor(remembered, line)).toBe('Greenwise Beans');
  });

  it('never flags anything when the budget remembers nothing', () => {
    expect(
      nameIsRemembered(NO_REMEMBERED_NAMES, {
        upc: SABRA,
        name: 'Sabra Hummus',
        rawText: SABRA_RAW,
      }),
    ).toBe(false);
  });
});

describe('applyRememberedNames (S7b, I.3)', () => {
  /** A parsed line with every field the persist path reads. */
  const parsedLine = (over: Record<string, unknown> = {}) => ({
    lineNo: 1,
    rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
    upc: SABRA,
    name: "Sweet Baby Ray's Barbecue Sauce",
    brand: "Sweet Baby Ray's",
    canonicalProduct: 'condiments',
    quantity: 1,
    unit: 'ea',
    unitPriceCents: 297,
    totalPriceCents: 297,
    isDiscount: false,
    isTaxable: false,
    categoryHint: 'Groceries',
    ...over,
  });

  /** The Publix bean line: no printed code, so the label is its only identity. */
  const uncodedLine = (over: Record<string, unknown> = {}) =>
    parsedLine({
      rawText: BEANS_RAW,
      upc: null,
      name: 'GW Org Beans',
      brand: 'Greenwise',
      canonicalProduct: 'black beans',
      unitPriceCents: 100,
      totalPriceCents: 100,
      ...over,
    });

  it('substitutes the remembered name for the model name', () => {
    const [applied] = applyRememberedNames(
      [parsedLine()],
      memory({ [SABRA]: 'Sabra Roasted Pine Nut Hummus' }),
    );
    expect(applied!.name).toBe('Sabra Roasted Pine Nut Hummus');
  });

  it('substitutes on an UNCODED line, from the merchant label (I.3)', () => {
    const [applied] = applyRememberedNames(
      [uncodedLine()],
      memory({}, { [BEANS_LABEL]: 'Greenwise Organic Black Beans' }),
    );
    expect(applied!.name).toBe('Greenwise Organic Black Beans');
  });

  it('changes the NAME and nothing else, field by field (D3)', () => {
    // The tripwire this slice carries: a memory may touch the display name and
    // no other field, because `product_canonical`, `quantity` and `unit` are
    // what the community rollups aggregate on. Compared key by key so a future
    // edit that widens the substitution fails HERE rather than in production.
    const parsed = parsedLine();
    const [applied] = applyRememberedNames(
      [parsed],
      memory({ [SABRA]: 'Sabra Roasted Pine Nut Hummus' }),
    );
    expect(Object.keys(applied!).sort()).toEqual(Object.keys(parsed).sort());
    for (const key of Object.keys(parsed) as Array<keyof typeof parsed>) {
      if (key === 'name') continue;
      expect(applied![key]).toEqual(parsed[key]);
    }
    // And the parsed line itself is untouched: the substitution is a copy.
    expect(parsed.name).toBe("Sweet Baby Ray's Barbecue Sauce");
  });

  it('changes the NAME and nothing else on the LABEL key too (D3)', () => {
    // The same tripwire, asserted on the new key rather than assumed to carry
    // over from the code key: the label path is the one five of six chains use.
    const parsed = uncodedLine();
    const [applied] = applyRememberedNames(
      [parsed],
      memory({}, { [BEANS_LABEL]: 'Greenwise Organic Black Beans' }),
    );
    expect(Object.keys(applied!).sort()).toEqual(Object.keys(parsed).sort());
    for (const key of Object.keys(parsed) as Array<keyof typeof parsed>) {
      if (key === 'name') continue;
      expect(applied![key]).toEqual(parsed[key]);
    }
    // The printed line in particular: it is the KEY, so rewriting it would
    // change what the next correction and the next scan agree on.
    expect(applied!.rawText).toBe(BEANS_RAW);
    expect(parsed.name).toBe('GW Org Beans');
  });

  it('leaves a line whose code this budget has never named', () => {
    const parsed = parsedLine({
      upc: PAPER_TOWELS,
      name: 'Paper Towels',
      rawText: 'GV PREM 6M 194346066780 8.97 X',
    });
    const [applied] = applyRememberedNames(
      [parsed],
      memory({ [SABRA]: 'Sabra Hummus' }),
    );
    expect(applied).toBe(parsed);
  });

  it('leaves an uncoded line whose label this budget has never named', () => {
    const parsed = uncodedLine({ rawText: VEGGIE_RAW, name: 'Veggie Combo' });
    const [applied] = applyRememberedNames(
      [parsed],
      memory({}, { [BEANS_LABEL]: 'Greenwise Organic Black Beans' }),
    );
    expect(applied).toBe(parsed);
  });

  it('leaves a line with neither key: there is nothing to look up', () => {
    const parsed = parsedLine({
      upc: null,
      name: 'Deli Counter',
      rawText: '2.97',
    });
    const [applied] = applyRememberedNames(
      [parsed],
      memory({ [SABRA]: 'Sabra Hummus' }, { [BEANS_LABEL]: 'Beans' }),
    );
    expect(applied).toBe(parsed);
  });

  it('applies to EVERY line printing that code', () => {
    // The receipt that opened D-073 prints `SBR 8OZ PN` twice.
    const applied = applyRememberedNames(
      [parsedLine({ lineNo: 1 }), parsedLine({ lineNo: 2 })],
      memory({ [SABRA]: 'Sabra Hummus' }),
    );
    expect(applied.map((line) => line.name)).toEqual([
      'Sabra Hummus',
      'Sabra Hummus',
    ]);
  });

  it('applies to EVERY line printing that label', () => {
    const applied = applyRememberedNames(
      [uncodedLine({ lineNo: 1 }), uncodedLine({ lineNo: 2 })],
      memory({}, { [BEANS_LABEL]: 'Greenwise Organic Black Beans' }),
    );
    expect(applied.map((line) => line.name)).toEqual([
      'Greenwise Organic Black Beans',
      'Greenwise Organic Black Beans',
    ]);
  });

  it('an empty memory returns the same lines', () => {
    const parsed = [parsedLine()];
    expect(applyRememberedNames(parsed, NO_REMEMBERED_NAMES)).toEqual(parsed);
  });

  it('a remembered name identical to the parsed one changes nothing', () => {
    const parsed = parsedLine({ name: 'Sabra Hummus' });
    const [applied] = applyRememberedNames(
      [parsed],
      memory({ [SABRA]: 'Sabra Hummus' }),
    );
    expect(applied).toBe(parsed);
  });
});

/**
 * The diff basis moved with the DISPLAY (I.5).
 *
 * Once a read re-derives the name, "what the row stores" and "what the user was
 * looking at" are different questions, and the user answers the second one: they
 * type over the name in front of them. Diffing a save against `name_normalized`
 * therefore threw away exactly the edit that returns a line to the scanner's
 * read - the correction stood, and the save reported success.
 */
describe('collectRenamedProducts: diffed against what the SCREEN showed (I.5)', () => {
  /** One receipt line at Publix, stored as the scanner read it. */
  const beansBefore: StoredLineName[] = [
    { line: 1, upc: null, name: 'Green Beans', rawText: BEANS_RAW },
  ];
  const beansRemembered = memory(
    {},
    { [BEANS_LABEL]: 'Greenwise Organic Black Beans' },
  );
  const beansSaved = (nm: string) => [
    { line: 1, raw: BEANS_RAW, nm, tot: 100 },
  ];

  it('records an edit that returns a line to the name its ROW stores', () => {
    // The screen showed the correction, so retyping the scanner's read IS a
    // change - and against the stored column it reads as silence, so nothing is
    // written and the next read puts the old correction straight back up.
    expect(
      collectRenamedProducts(
        beansBefore,
        beansSaved('Green Beans'),
        PUBLIX,
        beansRemembered,
      ),
    ).toEqual([
      {
        upc: null,
        merchant: PUBLIX,
        abbreviation: BEANS_LABEL,
        name: 'Green Beans',
      },
    ]);
  });

  it('records nothing for a line that came back as the screen showed it', () => {
    expect(
      collectRenamedProducts(
        beansBefore,
        beansSaved('Greenwise Organic Black Beans'),
        PUBLIX,
        beansRemembered,
      ),
    ).toEqual([]);
  });

  it('diffs each line against ITS OWN displayed name, not the receipt set', () => {
    // Two sizes rung up under one printed label (D-073): the 8oz resolves on
    // its CODE, the 16oz on the label, so the two lines display DIFFERENT
    // names. Both names are then "on this receipt", and a set-wide diff reads
    // renaming one of them to the other's name as no change at all.
    const previous: StoredLineName[] = [
      { line: 1, upc: SABRA, name: 'Sbr 8oz Pn', rawText: 'SBR PN 2.97 N' },
      { line: 2, upc: null, name: 'Sbr Pn Lg', rawText: 'SBR PN 5.97 N' },
    ];
    expect(
      collectRenamedProducts(
        previous,
        [
          {
            line: 1,
            upc: SABRA,
            raw: 'SBR PN 2.97 N',
            nm: 'Sabra 8oz',
            tot: 297,
          },
          { line: 2, raw: 'SBR PN 5.97 N', nm: 'Sabra 8oz', tot: 597 },
        ],
        WALMART,
        memory({ [SABRA]: 'Sabra 8oz' }, { 'SBR PN': 'Sabra 16oz' }),
      ),
    ).toEqual([
      {
        upc: null,
        merchant: WALMART,
        abbreviation: 'SBR PN',
        name: 'Sabra 8oz',
      },
    ]);
  });

  it('a line the user ADDED is diffed against what the receipt DISPLAYED', () => {
    // It was never read from a row, so it has no displayed name of its own.
    const untouched = {
      line: 1,
      raw: BEANS_RAW,
      nm: 'Greenwise Organic Black Beans',
      tot: 100,
    };
    const added = (nm: string) => [
      untouched,
      { line: 2, raw: BEANS_RAW, nm, tot: 100 },
    ];
    // A second helping of the same product, carrying the name on screen: not a
    // correction of anything, and an entry would CLAIM the printed label.
    expect(
      collectRenamedProducts(
        beansBefore,
        added('Greenwise Organic Black Beans'),
        PUBLIX,
        beansRemembered,
      ),
    ).toEqual([]);
    // Naming it something else is one.
    expect(
      collectRenamedProducts(
        beansBefore,
        added('Black Beans, low sodium'),
        PUBLIX,
        beansRemembered,
      ),
    ).toEqual([
      {
        upc: null,
        merchant: PUBLIX,
        abbreviation: BEANS_LABEL,
        name: 'Black Beans, low sodium',
      },
    ]);
  });

  it('a line number two stored rows answer to falls back the same way', () => {
    // It identifies no single row, so there is no "what this line showed".
    const twice: StoredLineName[] = [
      { line: 1, upc: null, name: 'Green Beans', rawText: BEANS_RAW },
      { line: 1, upc: null, name: 'Green Beans', rawText: BEANS_RAW },
    ];
    expect(
      collectRenamedProducts(
        twice,
        beansSaved('Greenwise Organic Black Beans'),
        PUBLIX,
        beansRemembered,
      ),
    ).toEqual([]);
    expect(
      collectRenamedProducts(
        twice,
        beansSaved('Green Beans'),
        PUBLIX,
        beansRemembered,
      ),
    ).toEqual([
      {
        upc: null,
        merchant: PUBLIX,
        abbreviation: BEANS_LABEL,
        name: 'Green Beans',
      },
    ]);
  });

  it('the un-echo and the diff read the same line the same way', () => {
    // The two halves of the write boundary used to answer "did the user type
    // this?" separately - the un-echo against the resolver, the diff against
    // the stored column - and a name equal to the STORED one while the screen
    // showed the REMEMBERED one passed the first and failed the second. They
    // ask one function now, so a payload the un-echo leaves alone is exactly a
    // payload the diff records.
    for (const nm of [
      'Green Beans',
      'Greenwise Organic Black Beans',
      'Black Beans',
    ]) {
      const saved = beansSaved(nm);
      const leftAlone =
        withoutDisplayNameEcho(saved, beansBefore, beansRemembered)[0]!.nm ===
        nm;
      const recorded =
        collectRenamedProducts(beansBefore, saved, PUBLIX, beansRemembered)
          .length > 0;
      expect(recorded).toBe(leftAlone);
    }
  });
});

/**
 * A name CLEARED is a name edit, and the memory has to hear it (I.5, I9).
 *
 * The line-items card shows the budget's OWN name for a product, so a user who
 * empties that input is deleting the name they can see. Read as "no name given"
 * it reached nothing: the record dropped the name (and `product_canonical` with
 * it, which withdraws the receipt from the community pool) while the very next
 * read re-derived the untouched memory straight back onto the screen - the same
 * name, the same badge, nothing to show that anything had happened. It also
 * falsified the invariant the whole read side rests on, that any name edit
 * updates the memory.
 *
 * The entry carries `name: null`, which the write path turns into a delete: the
 * column is NOT NULL, so "this budget has no name for it" is the row's absence.
 */
describe('collectRenamedProducts: a name CLEARED (I.5, I9)', () => {
  const beansBefore: StoredLineName[] = [
    { line: 1, upc: null, name: 'Green Beans', rawText: BEANS_RAW },
  ];
  const cleared = (line = 1, raw: string = BEANS_RAW) => [
    { line, raw, nm: undefined, tot: 100 },
  ];

  it('withdraws the answer the cleared line was showing', () => {
    expect(
      collectRenamedProducts(
        beansBefore,
        cleared(),
        PUBLIX,
        memory({}, { [BEANS_LABEL]: 'Greenwise Organic Black Beans' }),
      ),
    ).toEqual([
      { upc: null, merchant: PUBLIX, abbreviation: BEANS_LABEL, name: null },
    ]);
  });

  it('withdraws the CODE row when the code is what answered', () => {
    expect(
      collectRenamedProducts(
        [{ line: 1, upc: SABRA, name: 'Sbr 8oz Pn', rawText: SABRA_RAW }],
        [{ line: 1, upc: SABRA, raw: SABRA_RAW, nm: '', tot: 297 }],
        WALMART,
        memory({ [SABRA]: 'Sabra Hummus 8oz' }),
      ),
    ).toEqual([{ upc: SABRA, merchant: null, abbreviation: null, name: null }]);
  });

  it('an empty string and a missing name are the same clear', () => {
    const beansRemembered = memory({}, { [BEANS_LABEL]: 'Black Beans' });
    for (const nm of [undefined, '', '   ']) {
      expect(
        collectRenamedProducts(
          beansBefore,
          [{ line: 1, raw: BEANS_RAW, nm, tot: 100 }],
          PUBLIX,
          beansRemembered,
        ),
      ).toEqual([
        { upc: null, merchant: PUBLIX, abbreviation: BEANS_LABEL, name: null },
      ]);
    }
  });

  it('withdraws ONLY the key that answered, so the other product keeps its name', () => {
    // Two sizes rung up under one printed label (D-073). This line prints the
    // 8oz CODE, and the label beside it is held by the 16oz. The user cleared
    // the name the CODE put on screen; the 16oz correction is not theirs to
    // delete, and they never saw it here.
    const previous: StoredLineName[] = [
      { line: 1, upc: SABRA, name: 'Sbr Pn', rawText: 'SBR PN 2.97 N' },
    ];
    expect(
      collectRenamedProducts(
        previous,
        [{ line: 1, upc: SABRA, raw: 'SBR PN 2.97 N', nm: '', tot: 297 }],
        WALMART,
        memory({ [SABRA]: 'Sabra 8oz' }, { 'SBR PN': 'Sabra 16oz' }),
      ),
    ).toEqual([{ upc: SABRA, merchant: null, abbreviation: null, name: null }]);
    // And the mirror: with no name under the code, the LABEL is what answered,
    // so the label is what the clear withdraws.
    expect(
      collectRenamedProducts(
        previous,
        [{ line: 1, upc: SABRA, raw: 'SBR PN 2.97 N', nm: '', tot: 297 }],
        WALMART,
        memory({}, { 'SBR PN': 'Sabra 16oz' }),
      ),
    ).toEqual([
      { upc: null, merchant: WALMART, abbreviation: 'SBR PN', name: null },
    ]);
  });

  it('withdraws nothing when the memory never named the line', () => {
    // The screen was showing the row's own stored name, so the record taking
    // the blank IS the whole edit - there is no answer to withdraw, and a
    // delete here would be aimed at a key nobody corrected.
    expect(
      collectRenamedProducts(beansBefore, cleared(), PUBLIX, memory()),
    ).toEqual([]);
    // Nor when the memory holds a name for a DIFFERENT product's label.
    expect(
      collectRenamedProducts(
        beansBefore,
        cleared(),
        PUBLIX,
        memory({}, { [VEGGIE_LABEL]: 'Veggie Combo Brown Rice' }),
      ),
    ).toEqual([]);
  });

  it('withdraws nothing for a payload line no single stored row answers to', () => {
    const beansRemembered = memory({}, { [BEANS_LABEL]: 'Black Beans' });
    // A line the user ADDED, with a price and no name: never read from a row,
    // so its blank is a line with no name rather than a name removed.
    expect(
      collectRenamedProducts(
        beansBefore,
        [
          { line: 1, raw: BEANS_RAW, nm: 'Black Beans', tot: 100 },
          { line: 2, raw: BEANS_RAW, nm: undefined, tot: 100 },
        ],
        PUBLIX,
        beansRemembered,
      ),
    ).toEqual([]);
    // And a duplicated line number names no single stored row either.
    expect(
      collectRenamedProducts(
        [
          ...beansBefore,
          { line: 1, upc: null, name: 'Also', rawText: BEANS_RAW },
        ],
        cleared(),
        PUBLIX,
        beansRemembered,
      ),
    ).toEqual([]);
  });

  it('takes the key from the STORED row, not from the payload', () => {
    // The payload can say anything: it is the identity the READ resolved
    // through that decides which row is withdrawn, so an edited printed line
    // (or a code typed onto the line) cannot point the delete at another
    // product.
    expect(
      collectRenamedProducts(
        beansBefore,
        [
          {
            line: 1,
            upc: PAPER_TOWELS,
            raw: VEGGIE_RAW,
            nm: undefined,
            tot: 100,
          },
        ],
        PUBLIX,
        memory({ [PAPER_TOWELS]: 'GV Towels' }, { [BEANS_LABEL]: 'Beans' }),
      ),
    ).toEqual([
      { upc: null, merchant: PUBLIX, abbreviation: BEANS_LABEL, name: null },
    ]);
  });

  it('records no label key when the receipt named no merchant (I5)', () => {
    expect(
      collectRenamedProducts(
        beansBefore,
        cleared(),
        NO_MERCHANT,
        memory({}, { [BEANS_LABEL]: 'Black Beans' }),
      ),
    ).toEqual([]);
  });

  it('lets the LAST edit on a key win, whichever direction it went', () => {
    // Two lines printing one label, one cleared and one renamed. The same
    // last-key-wins rule a rename pair follows: both cannot be written, and the
    // later line in payload order is the user's final word.
    const previous: StoredLineName[] = [
      { line: 1, upc: null, name: 'Old small', rawText: BEANS_RAW },
      { line: 2, upc: null, name: 'Old large', rawText: BEANS_RAW },
    ];
    const remembered = memory({}, { [BEANS_LABEL]: 'Black Beans' });
    const clearThen = (first: string | undefined, second: string | undefined) =>
      collectRenamedProducts(
        previous,
        [
          { line: 1, raw: BEANS_RAW, nm: first, tot: 100 },
          { line: 2, raw: BEANS_RAW, nm: second, tot: 100 },
        ],
        PUBLIX,
        remembered,
      );
    expect(clearThen(undefined, 'Greenwise Organic Black Beans')).toEqual([
      {
        upc: null,
        merchant: PUBLIX,
        abbreviation: BEANS_LABEL,
        name: 'Greenwise Organic Black Beans',
      },
    ]);
    expect(clearThen('Greenwise Organic Black Beans', undefined)).toEqual([
      { upc: null, merchant: PUBLIX, abbreviation: BEANS_LABEL, name: null },
    ]);
  });

  it('withdraws one answer while the line beside it keeps its own', () => {
    const previous: StoredLineName[] = [
      { line: 1, upc: null, name: 'Green Beans', rawText: BEANS_RAW },
      { line: 2, upc: null, name: 'Veggie Combo', rawText: VEGGIE_RAW },
    ];
    expect(
      collectRenamedProducts(
        previous,
        [
          { line: 1, raw: BEANS_RAW, nm: undefined, tot: 100 },
          {
            line: 2,
            raw: VEGGIE_RAW,
            nm: 'Veggie Combo Brown Rice',
            tot: 799,
          },
        ],
        PUBLIX,
        memory(
          {},
          {
            [BEANS_LABEL]: 'Greenwise Organic Black Beans',
            [VEGGIE_LABEL]: 'Veggie Combo Brown Rice',
          },
        ),
      ),
    ).toEqual([
      { upc: null, merchant: PUBLIX, abbreviation: BEANS_LABEL, name: null },
    ]);
  });
});

/**
 * WHICH answers a read was resolved through, as one opaque string (I.5,
 * decision D-I5-c).
 *
 * The save can only tell an untouched line's echoed display name from a typed
 * one against the memory the payload was drawn from. This is what lets it check
 * rather than assume: the read hands the token out, the save presents it back,
 * and a token that has moved is refused.
 */
describe('rememberedNamesToken (I.5, D-I5-c)', () => {
  it('is the same for the same answers, whatever order the rows arrived in', () => {
    expect(
      rememberedNamesToken(
        memory(
          { [SABRA]: 'Sabra 8oz', [PAPER_TOWELS]: 'GV Towels' },
          { [BEANS_LABEL]: 'Black Beans' },
        ),
      ),
    ).toBe(
      rememberedNamesToken(
        memory(
          { [PAPER_TOWELS]: 'GV Towels', [SABRA]: 'Sabra 8oz' },
          { [BEANS_LABEL]: 'Black Beans' },
        ),
      ),
    );
  });

  it('moves when an answer changes, appears, or is REMOVED', () => {
    const base = memory(
      { [SABRA]: 'Sabra 8oz' },
      { [BEANS_LABEL]: 'Black Beans' },
    );
    const token = rememberedNamesToken(base);
    expect(
      rememberedNamesToken(
        memory({ [SABRA]: 'Sabra 16oz' }, { [BEANS_LABEL]: 'Black Beans' }),
      ),
    ).not.toBe(token);
    expect(
      rememberedNamesToken(
        memory(
          { [SABRA]: 'Sabra 8oz', [PAPER_TOWELS]: 'GV Towels' },
          { [BEANS_LABEL]: 'Black Beans' },
        ),
      ),
    ).not.toBe(token);
    // The removal is the case a "latest updated_at" would miss, and deleting a
    // row is how a label key changes hands (`releaseLabelKey`).
    expect(rememberedNamesToken(memory({ [SABRA]: 'Sabra 8oz' }, {}))).not.toBe(
      token,
    );
  });

  it('tells the two arms apart', () => {
    expect(rememberedNamesToken(memory({ ABC: 'Name' }, {}))).not.toBe(
      rememberedNamesToken(memory({}, { ABC: 'Name' })),
    );
  });

  it('cannot be impersonated by a name that looks like a key', () => {
    expect(rememberedNamesToken(memory({ AB: 'C' }, {}))).not.toBe(
      rememberedNamesToken(memory({ A: 'BC' }, {})),
    );
  });

  it('gives a budget that has named nothing a token of its own', () => {
    const empty = rememberedNamesToken(NO_REMEMBERED_NAMES);
    expect(empty).toMatch(/^[0-9a-f]{64}$/);
    // So a read taken BEFORE the budget's first correction cannot pass as one
    // taken after it.
    expect(empty).not.toBe(
      rememberedNamesToken(memory({ [SABRA]: 'Sabra 8oz' })),
    );
  });
});

// ---------------------------------------------------------------------------
// The paired record's name: the third layer of the one resolver (photo-first
// capture B.2; P5, D8)
// ---------------------------------------------------------------------------

describe('the pairing layer (B.2, P5): typed > scanned record > parse', () => {
  /** A Publix line whose label a scan paired to a named trade item. */
  const scannedBeans = { upc: null, name: 'GW Org Beans', rawText: BEANS_RAW };

  it('shows the paired record’s name where nobody typed one', () => {
    const remembered = memory(
      {},
      {},
      { [BEANS_LABEL]: 'Greenwise Black Beans' },
    );
    expect(displayNameFor(remembered, scannedBeans)).toBe(
      'Greenwise Black Beans',
    );
    expect(pairedNameFor(remembered, scannedBeans)).toBe(
      'Greenwise Black Beans',
    );
    // The line itself is untouched: a display layer, never a rewrite.
    expect(scannedBeans.name).toBe('GW Org Beans');
  });

  it('a typed name outranks the record (D8: the later deliberate act wins)', () => {
    // Rename then scan: the person is asked (P9) and, keeping their name, sees
    // it; scan then rename: the rename wins with no prompt. Either way the
    // memory's answer stands above the record's, on the label key here and
    // on the code key alike.
    const remembered = memory(
      {},
      { [BEANS_LABEL]: 'My Beans' },
      { [BEANS_LABEL]: 'Greenwise Black Beans' },
    );
    expect(displayNameFor(remembered, scannedBeans)).toBe('My Beans');
    expect(
      displayNameFor(
        memory(
          { [SABRA]: 'My Hummus' },
          {},
          { [SABRA_LABEL]: 'Sabra Classic Hummus' },
        ),
        { upc: SABRA, name: 'Sabra Hummus 16oz', rawText: SABRA_RAW },
      ),
    ).toBe('My Hummus');
  });

  it('falls through to the parse where no pairing names the line', () => {
    const remembered = memory({}, {}, { [VEGGIE_LABEL]: 'Veggie Combo' });
    expect(displayNameFor(remembered, scannedBeans)).toBe('GW Org Beans');
    expect(pairedNameFor(remembered, scannedBeans)).toBeUndefined();
    // And a line with no printed text yields no label to look up.
    expect(
      pairedNameFor(remembered, { upc: null, name: null, rawText: null }),
    ).toBeUndefined();
    expect(pairedNameFor(NO_REMEMBERED_NAMES, scannedBeans)).toBeUndefined();
  });

  it('marks the line scanned exactly when the record supplied the name', () => {
    const paired = memory({}, {}, { [BEANS_LABEL]: 'Greenwise Black Beans' });
    expect(nameIsScanned(paired, scannedBeans)).toBe(true);
    // Not remembered: the two marks are exclusive by the resolver's precedence.
    expect(nameIsRemembered(paired, scannedBeans)).toBe(false);
    // A typed name over it: remembered, not scanned.
    const typedOver = memory(
      {},
      { [BEANS_LABEL]: 'My Beans' },
      { [BEANS_LABEL]: 'Greenwise Black Beans' },
    );
    expect(nameIsScanned(typedOver, scannedBeans)).toBe(false);
    expect(nameIsRemembered(typedOver, scannedBeans)).toBe(true);
    // No pairing: neither.
    expect(nameIsScanned(NO_REMEMBERED_NAMES, scannedBeans)).toBe(false);
  });

  it('is built from the paired records that HAVE a name, keyed by label', () => {
    // A barcode-only scan of a never-photographed product pairs the label to
    // a record with no name: the line is a known product, but there is
    // nothing to show for it, and the display falls through to the parse.
    const layer = pairedNamesByLabel(
      new Map([
        [BEANS_LABEL, { nm: 'Greenwise Black Beans' }],
        [VEGGIE_LABEL, { nm: null }],
        [SABRA_LABEL, {}],
        ['PADDED', { nm: '   ' }],
      ]),
    );
    expect([...layer]).toEqual([[BEANS_LABEL, 'Greenwise Black Beans']]);
    expect([...pairedNamesByLabel(new Map())]).toEqual([]);
    expect(NO_PAIRED_NAMES.size).toBe(0);
  });

  it('an echoed scanned name is an ECHO at the write boundary, never a rename', () => {
    // The card shows the record's name and the editor sends it back on save.
    // Read as a record it would be a rename: a memory row written for a name
    // nobody typed, and the record's name persisted into `name_normalized`.
    const remembered = memory(
      {},
      {},
      { [BEANS_LABEL]: 'Greenwise Black Beans' },
    );
    const stored: StoredLineName[] = [
      { line: 1, upc: null, name: 'GW Org Beans', rawText: BEANS_RAW },
    ];
    const echoed = [{ line: 1, nm: 'Greenwise Black Beans', raw: BEANS_RAW }];
    // The record keeps the parse's name...
    expect(withoutDisplayNameEcho(echoed, stored, remembered)).toEqual([
      { line: 1, nm: 'GW Org Beans', raw: BEANS_RAW },
    ]);
    // ...and no memory row is written for it.
    expect(collectRenamedProducts(stored, echoed, PUBLIX, remembered)).toEqual(
      [],
    );
  });

  it('a name typed OVER the scanned one is a rename, and typed then wins', () => {
    const remembered = memory(
      {},
      {},
      { [BEANS_LABEL]: 'Greenwise Black Beans' },
    );
    const stored: StoredLineName[] = [
      { line: 1, upc: null, name: 'GW Org Beans', rawText: BEANS_RAW },
    ];
    const typed = [{ line: 1, nm: 'Our Beans', raw: BEANS_RAW }];
    expect(withoutDisplayNameEcho(typed, stored, remembered)).toEqual(typed);
    expect(collectRenamedProducts(stored, typed, PUBLIX, remembered)).toEqual([
      {
        upc: null,
        merchant: PUBLIX,
        abbreviation: BEANS_LABEL,
        name: 'Our Beans',
      },
    ]);
    // On the next read the memory answers first (D8).
    expect(
      displayNameFor(
        memory(
          {},
          { [BEANS_LABEL]: 'Our Beans' },
          { [BEANS_LABEL]: 'Greenwise Black Beans' },
        ),
        scannedBeans,
      ),
    ).toBe('Our Beans');
  });

  it('a save that carries only the pairing layer is still un-echoed', () => {
    // The short-circuit that skips the un-echo for a budget that has named
    // nothing must not skip it for one whose only display layer is a scan.
    const remembered = memory(
      {},
      {},
      { [BEANS_LABEL]: 'Greenwise Black Beans' },
    );
    const stored: StoredLineName[] = [
      { line: 1, upc: null, name: null, rawText: BEANS_RAW },
    ];
    const [line] = withoutDisplayNameEcho(
      [{ line: 1, nm: 'Greenwise Black Beans', raw: BEANS_RAW }],
      stored,
      remembered,
    );
    // The row stores no name, so the record takes none: the echo is undone
    // to what the row holds, not kept as a name nobody typed.
    expect(line!.nm).toBeUndefined();
    expect(line!.raw).toBe(BEANS_RAW);
  });

  it('moves the token, apart from the memory arms', () => {
    // A scan that writes a record mid-edit moves the name the screen would
    // show, so a save built before it is refused for exactly the reason a
    // correction made elsewhere is (D-I5-c).
    const before = rememberedNamesToken(memory({}, {}, {}));
    const after = rememberedNamesToken(
      memory({}, {}, { [BEANS_LABEL]: 'Greenwise Black Beans' }),
    );
    expect(after).not.toBe(before);
    expect(after).not.toBe(
      rememberedNamesToken(
        memory({}, { [BEANS_LABEL]: 'Greenwise Black Beans' }),
      ),
    );
    expect(after).not.toBe(
      rememberedNamesToken(memory({ [BEANS_LABEL]: 'Greenwise Black Beans' })),
    );
  });
});
