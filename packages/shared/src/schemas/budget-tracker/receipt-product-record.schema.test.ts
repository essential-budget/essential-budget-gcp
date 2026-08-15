import { describe, it, expect } from 'vitest';
import {
  FACT_WITHOUT_PROVENANCE_MESSAGE,
  PRODUCT_NAME_BLANK_MESSAGE,
  PRODUCT_NAME_SIZE_MESSAGE,
  PRODUCT_SIZE_PAIR_MESSAGE,
  PROVENANCE_WITHOUT_FACT_MESSAGE,
  ProductSizeSchema,
  ReceiptFactProvenanceSchema,
  ReceiptGtinProvenanceSchema,
  ReceiptNameOrSizeProvenanceSchema,
  ReceiptPhotoProvenanceSchema,
  ReceiptProductRecordFactsSchema,
  ReceiptProductRecordSchema,
  productNameCarriesSize,
  productNameSchema,
  type ReceiptProductRecordFacts,
} from './receipt-product-record.schema';
import {
  RECEIPT_PACK_ALIASES,
  RECEIPT_UNIT_ALIASES,
  RECEIPT_UNIT_TOKENS,
  toStoredProductSize,
  type StoredProductSize,
} from '../../utils/receiptUnits';

/**
 * These schemas are the friendly half of migration 136's CHECK constraints, so
 * every case below is a case that constraint also refuses. The lists of names
 * are deliberately the SAME lists the migration's integration test uses: two
 * statements of one rule that disagree are worse than either alone, and the
 * only way to notice is to try them on both.
 */

/** A real, check-digit-valid GTIN in its canonical 14-digit form. */
const GTIN = '00049000028911';

function facts(
  overrides: Partial<ReceiptProductRecordFacts> = {},
): Record<string, unknown> {
  return { gtin: GTIN, gtinSrc: 'decoder_verified', ...overrides };
}

describe('the provenance vocabulary (R1)', () => {
  it('is the five origins a fact can have, and nothing else', () => {
    for (const origin of [
      'decoder_verified',
      'camera_read',
      'typed',
      'remembered',
      'model_guessed',
    ]) {
      expect(ReceiptFactProvenanceSchema.safeParse(origin).success).toBe(true);
    }
    expect(ReceiptFactProvenanceSchema.safeParse('imported').success).toBe(
      false,
    );
    expect(ReceiptFactProvenanceSchema.safeParse('').success).toBe(false);
  });

  it('refuses the two origins that could produce a wrong GTIN (B1)', () => {
    // A transposed GTIN is a valid-LOOKING key for somebody else's product, so
    // a camera and a model are refused as origins outright rather than
    // second-guessed later.
    for (const origin of ['decoder_verified', 'typed', 'remembered']) {
      expect(ReceiptGtinProvenanceSchema.safeParse(origin).success).toBe(true);
    }
    for (const origin of ['camera_read', 'model_guessed']) {
      expect(ReceiptGtinProvenanceSchema.safeParse(origin).success).toBe(false);
    }
  });

  it('refuses decoder_verified as the origin of a name or a size', () => {
    // A decoder returns DIGITS. It produces neither a name nor a size, so the
    // strongest origin in the vocabulary is not one either fact can earn - and
    // written there it would outrank every legitimate origin and never be
    // correctable, in the value B10, B11 and B15 all order their decisions on.
    expect(
      ReceiptNameOrSizeProvenanceSchema.safeParse('decoder_verified').success,
    ).toBe(false);
    for (const origin of [
      'camera_read',
      'typed',
      'remembered',
      'model_guessed',
    ]) {
      expect(ReceiptNameOrSizeProvenanceSchema.safeParse(origin).success).toBe(
        true,
      );
    }
  });

  it('gives a photograph exactly two origins (B7, R13)', () => {
    // A person pointed a camera at the package, or this record inherited the
    // photo already taken for this barcode. A model never produces one and
    // nothing outside the app ever supplies one.
    for (const origin of ['camera_read', 'remembered']) {
      expect(ReceiptPhotoProvenanceSchema.safeParse(origin).success).toBe(true);
    }
    for (const origin of ['decoder_verified', 'typed', 'model_guessed']) {
      expect(ReceiptPhotoProvenanceSchema.safeParse(origin).success).toBe(
        false,
      );
    }
  });
});

describe('the name never carries the size (B2)', () => {
  it('rejects a name with a size in it, in every way a package writes one', () => {
    for (const name of [
      'Sabra Roasted Pine Nut Hummus 10 oz',
      'Coke 2 L',
      'Paper Towels 12 Pack',
      'Gatorade Frost 32oz', // nothing at all between the number and the unit
      'Milk 1 Gallon',
      'Eggs 12 ct',
      'Tide 100 fl oz',
      // A hyphen is the commonest spelling of a pack size.
      'Paper Towels 12-Pack',
      'Sabra Roasted Pine Nut Hummus 10-oz',
      'Gatorade Frost 16.9-oz',
      'Milk 1-Gallon',
      'Eggs 18-Count',
      'Coke 2-Liter',
      'Cans 12 - Pack',
      // The abbreviating period a register and a package both print.
      'Tide 100 fl. oz',
      'Kirkland Rice 5 lb.',
      // The count family, whose spellings outnumber every other unit's.
      'Batteries 4 ea',
      'Eggs 12 Each',
      'Extra Gum 35 Piece',
      'Straws 24 pc',
      'Napkins 200 pcs',
      'Eggs 12 cnt',
      'Water 24 pk',
      'Solo Cups 50-ea',
    ]) {
      expect(productNameCarriesSize(name)).toBe(true);
      const parsed = productNameSchema.safeParse(name);
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues[0]?.message).toBe(PRODUCT_NAME_SIZE_MESSAGE);
      }
    }
  });

  it('accepts a name whose numbers are part of the product', () => {
    // The rule refuses ONE shape - a number followed by a unit this app
    // recognises - and not numbers generally. 'Ear' is not 'ea', 'Piecemeal'
    // is not 'piece', 'Grain' is not 'gram', 'Liquid' is not 'L', and a 'Pack'
    // with no number in front of it is not a size at all.
    for (const name of [
      'Sabra Roasted Pine Nut Hummus',
      '7 Up',
      'Advil 200 mg',
      "Trader Joe's 5 Grain Bread",
      "Nature's Own 100% Whole Wheat Bread",
      'Vitamin B 12 Liquid',
      'Vitamin D-3',
      '7-Eleven Coffee',
      'Bounty Select-A-Size',
      'Chex Mix 100 Calorie',
      "Mack's 50 Ear Plugs",
      'Nabisco 100 Calorie Packs',
      "Reese's Pieces Party Pack",
      'Hershey 5 Piecemeal Bar',
      'Progresso 99 Percent Fat Free Soup',
    ]) {
      expect(productNameCarriesSize(name)).toBe(false);
      expect(productNameSchema.safeParse(name).success).toBe(true);
    }
  });

  it('refuses every unit spelling the app recognises, in all three separators', () => {
    // THE DRIFT TEST. The rule is "a unit this app recognises", so the
    // vocabulary is not a list written here to be trusted: it is
    // `RECEIPT_UNIT_ALIASES`, every spelling `normalizeReceiptUnit` accepts,
    // plus the pack spellings it refuses for pricing but a package still
    // prints. An alias the shared module gains reddens this rather than
    // storing a size inside a name - which is how the migration's pattern
    // came to miss the whole count family twice.
    const spellings = [...RECEIPT_UNIT_ALIASES, ...RECEIPT_PACK_ALIASES];
    for (const spelling of spellings) {
      for (const name of [
        `Test Product 12 ${spelling}`,
        `Test Product 12-${spelling}`,
        `Test Product 12${spelling}`,
      ]) {
        expect(productNameCarriesSize(name)).toBe(true);
      }
    }
    // The vocabulary a TEXT rule needs is wider than the tokens a size field
    // may STORE: 'each' and 'ct' are never stored as units at all (a count is
    // the pack count), and both carry a size in a name.
    expect(RECEIPT_UNIT_ALIASES.length).toBeGreaterThan(
      RECEIPT_UNIT_TOKENS.length,
    );
  });

  it('is not a name if it is blank', () => {
    for (const blank of ['', '   ']) {
      const parsed = productNameSchema.safeParse(blank);
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues[0]?.message).toBe(
          PRODUCT_NAME_BLANK_MESSAGE,
        );
      }
    }
  });

  it('lets an 8 oz and a 16 oz of one product share a name (R1)', () => {
    // The whole point of B2: two trade items, two barcodes, ONE name, and the
    // difference held where a report can price it. With the size inside the
    // name, correcting one would leave the other wrong.
    const eightOz = ReceiptProductRecordFactsSchema.parse(
      facts({
        nm: 'Sabra Roasted Pine Nut Hummus',
        nmSrc: 'camera_read',
        sizeQuantity: 8,
        sizeUnit: 'oz',
        sizeSrc: 'camera_read',
      }),
    );
    const sixteenOz = ReceiptProductRecordFactsSchema.parse(
      facts({
        // A different trade item with its own barcode and its own check digit.
        gtin: '00049000028928',
        nm: 'Sabra Roasted Pine Nut Hummus',
        nmSrc: 'camera_read',
        sizeQuantity: 16,
        sizeUnit: 'oz',
        sizeSrc: 'camera_read',
      }),
    );
    expect(sixteenOz.gtin).not.toBe(eightOz.gtin);
    expect(sixteenOz.nm).toBe(eightOz.nm);
    expect(sixteenOz.sizeQuantity).not.toBe(eightOz.sizeQuantity);
  });
});

describe('the size is three typed fields, never a phrase (R1, D12)', () => {
  it('takes a measure as a quantity and its unit, together or not at all', () => {
    expect(
      ProductSizeSchema.safeParse({ sizeQuantity: 12.5, sizeUnit: 'oz' })
        .success,
    ).toBe(true);
    expect(ProductSizeSchema.safeParse({ packCount: 12 }).success).toBe(true);
    expect(ProductSizeSchema.safeParse({}).success).toBe(true);
    // A 12-pack of 12 fl oz cans has both, and they are independent facts.
    expect(
      ProductSizeSchema.safeParse({
        sizeQuantity: 12,
        sizeUnit: 'floz',
        packCount: 12,
      }).success,
    ).toBe(true);
    for (const half of [{ sizeQuantity: 12 }, { sizeUnit: 'oz' }]) {
      const parsed = ProductSizeSchema.safeParse(half);
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues[0]?.message).toBe(PRODUCT_SIZE_PAIR_MESSAGE);
      }
    }
  });

  it('refuses a count as a unit, so one package has one stored shape (D12)', () => {
    // 'ct', 'each' and 'pc' all normalise to the count token, and "12 Pack"
    // normalises to nothing at all. If a count could ALSO be a measure, which
    // shape a record ended up in would be decided by the SPELLING its package
    // printed - and every comparison downstream (an upsert per owner and GTIN,
    // an agreement check, cross-owner pooling) would read one product as two.
    expect(
      ProductSizeSchema.safeParse({ sizeQuantity: 12, sizeUnit: 'ea' }).success,
    ).toBe(false);
    expect(
      ProductSizeSchema.safeParse({ sizeQuantity: 12, sizeUnit: 'ct' }).success,
    ).toBe(false);
    // Nor a unit no report could price, which is the same rule from the other
    // side: the field holds what `normalizeReceiptUnit` can emit.
    expect(
      ProductSizeSchema.safeParse({ sizeQuantity: 1, sizeUnit: 'bottle' })
        .success,
    ).toBe(false);
    expect(
      ProductSizeSchema.safeParse({ sizeQuantity: 200, sizeUnit: 'mg' })
        .success,
    ).toBe(false);
  });

  it('holds the bounds the column holds', () => {
    // A pack of one is what the ABSENCE of a pack count already says, and half
    // an item is not a count.
    expect(ProductSizeSchema.safeParse({ packCount: 1 }).success).toBe(false);
    expect(ProductSizeSchema.safeParse({ packCount: 0 }).success).toBe(false);
    expect(ProductSizeSchema.safeParse({ packCount: 2.5 }).success).toBe(false);
    // A zero or negative measure is not a size.
    for (const quantity of [0, -1]) {
      expect(
        ProductSizeSchema.safeParse({ sizeQuantity: quantity, sizeUnit: 'oz' })
          .success,
      ).toBe(false);
    }
    // `numeric(12, 4)` does not REJECT a finer value, it silently rounds one,
    // so a size that stored would read back as a different size than the one
    // written - a disagreement against the record that wrote it.
    expect(
      ProductSizeSchema.safeParse({ sizeQuantity: 1.75, sizeUnit: 'l' })
        .success,
    ).toBe(true);
    expect(
      ProductSizeSchema.safeParse({ sizeQuantity: 16.9, sizeUnit: 'floz' })
        .success,
    ).toBe(true);
    expect(
      ProductSizeSchema.safeParse({ sizeQuantity: 12.00005, sizeUnit: 'oz' })
        .success,
    ).toBe(false);
    expect(
      ProductSizeSchema.safeParse({ sizeQuantity: 1e9, sizeUnit: 'oz' })
        .success,
    ).toBe(false);
  });

  it('is the shape `toStoredProductSize` already returns', () => {
    // The routing helper decides which field one printed quantity-and-unit
    // belongs in; this schema is where that result lands, with no renaming in
    // between. Renaming three fields by hand at every write path is where one
    // of them gets dropped.
    const counted = toStoredProductSize(12, 'ct');
    expect(counted).toEqual({
      sizeQuantity: null,
      sizeUnit: null,
      packCount: 12,
    });
    // Parsed back UNCHANGED, field for field: a schema that renamed one of
    // the three would strip it here rather than reject it, and a size would go
    // missing on the way in with nothing failing.
    expect(ProductSizeSchema.parse(counted)).toEqual(counted);
    const measured = toStoredProductSize(10, 'fl. oz');
    expect(ProductSizeSchema.parse(measured)).toEqual({
      sizeQuantity: 10,
      sizeUnit: 'floz',
      packCount: null,
    });
    // ... and the same shape drops straight into a whole record. The
    // annotation says which type is being spread; the assertion is what
    // PROVES it, since the workspace's type-check excludes test files.
    const size: StoredProductSize = measured!;
    const record = ReceiptProductRecordFactsSchema.parse(
      facts({ ...size, sizeSrc: 'camera_read' }),
    );
    expect(record.sizeQuantity).toBe(10);
    expect(record.sizeUnit).toBe('floz');
  });

  it('never emits a measure this schema refuses (one scale, one rule)', () => {
    // The helper PRODUCES what this schema refuses, so a finer value than
    // `numeric(12, 4)` holds had two ways to end badly: rejected at the API
    // boundary as if the caller had typed it, or written straight to the column
    // and silently rounded there into a row that disagrees with the record that
    // wrote it. The rounding is stated once, in the helper, and every value it
    // returns is storable exactly as returned.
    for (const [quantity, unit] of [
      [10.98765, 'oz'],
      [12.00005, 'oz'],
      [0.123456, 'litres'],
      [16.9, 'fl. oz'],
      [1.75, 'l'],
    ] as const) {
      const routed = toStoredProductSize(quantity, unit);
      expect(routed, `${quantity} ${unit} must route somewhere`).not.toBeNull();
      expect(
        ProductSizeSchema.safeParse(routed).success,
        `${quantity} ${unit} must be storable as routed`,
      ).toBe(true);
    }
    expect(toStoredProductSize(10.98765, 'oz')?.sizeQuantity).toBe(10.9877);
    expect(toStoredProductSize(12.00005, 'oz')?.sizeQuantity).toBe(12.0001);
    // A measure that rounds away to nothing is not a size, and one the column
    // cannot hold at all is not storable: both are "the size is unknown".
    expect(toStoredProductSize(0.00004, 'oz')).toBeNull();
    expect(toStoredProductSize(1e9, 'oz')).toBeNull();
  });
});

describe('no fact without its provenance, no provenance without its fact (R1)', () => {
  it('accepts a record that is nothing but its verified key', () => {
    // A scan with no photo yet is the ordinary first state of a record.
    const parsed = ReceiptProductRecordFactsSchema.safeParse(facts());
    expect(parsed.success).toBe(true);
  });

  it('rejects a fact written with no origin', () => {
    for (const [field, value, provenanceField] of [
      ['nm', 'Sabra Roasted Pine Nut Hummus', 'nmSrc'],
      ['photo', 'receipts/u1/front.jpg', 'photoSrc'],
    ] as const) {
      const parsed = ReceiptProductRecordFactsSchema.safeParse(
        facts({ [field]: value }),
      );
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues[0]?.path).toEqual([provenanceField]);
        expect(parsed.error.issues[0]?.message).toBe(
          FACT_WITHOUT_PROVENANCE_MESSAGE,
        );
      }
    }
  });

  it('rejects an origin describing nothing', () => {
    // Each with an origin its own field allows, so what fails is the missing
    // fact and not the vocabulary.
    for (const [provenanceField, origin] of [
      ['nmSrc', 'typed'],
      ['sizeSrc', 'typed'],
      ['photoSrc', 'camera_read'],
    ] as const) {
      const parsed = ReceiptProductRecordFactsSchema.safeParse(
        facts({ [provenanceField]: origin }),
      );
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues[0]?.message).toBe(
          PROVENANCE_WITHOUT_FACT_MESSAGE,
        );
      }
    }
  });

  it('covers the whole size triple with one origin', () => {
    // The three fields are read as ONE fact - what is in the package - so a
    // pack count alone still needs an origin, exactly as the column CHECK
    // names all three.
    expect(
      ReceiptProductRecordFactsSchema.safeParse(facts({ packCount: 12 }))
        .success,
    ).toBe(false);
    expect(
      ReceiptProductRecordFactsSchema.safeParse(
        facts({ packCount: 12, sizeSrc: 'camera_read' }),
      ).success,
    ).toBe(true);
    expect(
      ReceiptProductRecordFactsSchema.safeParse(
        facts({ sizeQuantity: 10, sizeUnit: 'oz', sizeSrc: 'typed' }),
      ).success,
    ).toBe(true);
  });

  it('refuses a name that still carries its size, at the API boundary', () => {
    const parsed = ReceiptProductRecordFactsSchema.safeParse(
      facts({ nm: 'Sabra Hummus 10 oz', nmSrc: 'camera_read' }),
    );
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.path).toEqual(['nm']);
    }
  });

  it('refuses a decoder as the origin of a name (B1)', () => {
    expect(
      ReceiptProductRecordFactsSchema.safeParse(
        facts({ nm: 'Coke', nmSrc: 'decoder_verified' }),
      ).success,
    ).toBe(false);
    expect(
      ReceiptProductRecordFactsSchema.safeParse(
        facts({ packCount: 12, sizeSrc: 'decoder_verified' }),
      ).success,
    ).toBe(false);
  });

  it('requires the key to be canonical and check-digit valid', () => {
    expect(
      ReceiptProductRecordFactsSchema.safeParse(facts({ gtin: '049000028911' }))
        .success,
    ).toBe(false); // uncanonicalized
    expect(
      ReceiptProductRecordFactsSchema.safeParse(
        facts({ gtin: '00049000082911' }),
      ).success,
    ).toBe(false); // a transposition the check digit catches
    expect(
      ReceiptProductRecordFactsSchema.safeParse(
        facts({ gtinSrc: 'model_guessed' }),
      ).success,
    ).toBe(false);
  });

  it('refuses an empty photo path', () => {
    expect(
      ReceiptProductRecordFactsSchema.safeParse(
        facts({ photo: '', photoSrc: 'camera_read' }),
      ).success,
    ).toBe(false);
  });
});

describe('a stored record names its owner (R2)', () => {
  it('carries the id and which of the two owners holds it', () => {
    const parsed = ReceiptProductRecordSchema.safeParse({
      ...facts({ nm: 'Coke', nmSrc: 'typed' }),
      id: 'rec-1',
      own: 'user',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.own).toBe('user');
    // Correcting your own record and correcting the budget's are different
    // acts, so the client is told which it got; nothing else is an owner.
    expect(
      ReceiptProductRecordSchema.safeParse({
        ...facts(),
        id: 'rec-1',
        own: 'household',
      }).success,
    ).toBe(false);
  });

  it('applies the same fact rules a write does', () => {
    // Deliberately a CROSS-FIELD rule (a name with no origin) rather than a
    // field one: a name carrying its size is refused by the name field alone,
    // so it would pass here even if the read schema had dropped the record
    // refinement entirely, and this test would prove nothing about it.
    expect(
      ReceiptProductRecordSchema.safeParse({
        ...facts({ nm: 'Coke' }),
        id: 'rec-1',
        own: 'budget',
      }).success,
    ).toBe(false);
    expect(
      ReceiptProductRecordSchema.safeParse({
        ...facts({ nm: 'Coke 2 L', nmSrc: 'typed' }),
        id: 'rec-1',
        own: 'budget',
      }).success,
    ).toBe(false);
  });
});
