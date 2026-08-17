import { describe, it, expect } from 'vitest';
import {
  FACT_WITHOUT_PROVENANCE_MESSAGE,
  PRODUCT_NAME_BLANK_MESSAGE,
  PRODUCT_NAME_SIZE_MESSAGE,
  PRODUCT_SIZE_PAIR_MESSAGE,
  PROVENANCE_WITHOUT_FACT_MESSAGE,
  PackageReadFactsSchema,
  PackageReadResultSchema,
  ProductCaptureSchema,
  ProductSizeSchema,
  ReceiptFactProvenanceSchema,
  ReceiptGtinProvenanceSchema,
  ReceiptNameOrSizeProvenanceSchema,
  ReceiptPhotoProvenanceSchema,
  ReceiptProductRecordFactsSchema,
  ReceiptProductRecordSchema,
  RecordProductScanRequestSchema,
  ScannedProductPhotoSchema,
  productNameCarriesSize,
  productNameSchema,
  type PackageReadFacts,
  type ProductCapture,
  type ReceiptProductRecordFacts,
  type RecordProductScanRequest,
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

describe("the record read carries the photograph's version (photo-first P4)", () => {
  const record = (over: Record<string, unknown> = {}) => ({
    ...facts({ nm: 'Coke', nmSrc: 'typed' }),
    id: 'rec-1',
    own: 'user',
    ...over,
  });

  it('carries photoVer as a string, and lets a read leave it null or absent', () => {
    // A capture REPLACES the photograph at the same derived path, and the photo
    // route serves that path with a day-long immutable cache, so the version
    // is what the client appends as `?v=` to make the URL change when the
    // bytes do. A record with no photograph has nothing to version.
    const versioned = ReceiptProductRecordSchema.safeParse(
      record({ photoVer: '2026-08-16T12:00:00.000Z' }),
    );
    expect(versioned.success).toBe(true);
    if (versioned.success) {
      expect(versioned.data.photoVer).toBe('2026-08-16T12:00:00.000Z');
    }
    expect(
      ReceiptProductRecordSchema.safeParse(record({ photoVer: null })).success,
    ).toBe(true);
    const absent = ReceiptProductRecordSchema.safeParse(record());
    expect(absent.success).toBe(true);
    if (absent.success) expect(absent.data.photoVer).toBeUndefined();
    // A version is a string the client puts in a URL, not a number or a date
    // object: either would be serialised by whichever caller got there first.
    expect(
      ReceiptProductRecordSchema.safeParse(record({ photoVer: 1723809600 }))
        .success,
    ).toBe(false);
  });
});

/**
 * The photo-first capture contract (A.2). The one rule that matters most here
 * is the one that is easy to lose silently: the client can name NO provenance
 * for a name or a size, and "cannot" has to mean refused, not stripped -
 * `z.object` drops an unknown key by default, and a dropped `nmSrc:
 * 'camera_read'` would look exactly like a client that never claimed anything.
 */
const PHOTO = { mimeType: 'image/jpeg', base64: 'a'.repeat(120) } as const;
const READ_ID = '3f2b0f4e-6a2c-4a4e-9a1e-0f5c1c1a2b3c';

describe('the photograph on the wire (ScannedProductPhotoSchema)', () => {
  it('is bytes and a type the app can decode, within the field guard', () => {
    expect(ScannedProductPhotoSchema.safeParse(PHOTO).success).toBe(true);
    for (const mimeType of ['image/png', 'image/webp', 'image/heic']) {
      expect(
        ScannedProductPhotoSchema.safeParse({ ...PHOTO, mimeType }).success,
      ).toBe(true);
    }
    expect(
      ScannedProductPhotoSchema.safeParse({ ...PHOTO, mimeType: 'image/gif' })
        .success,
    ).toBe(false);
    // Under the security middleware's 2MB body cap, so an oversized field is
    // refused with a message rather than a severed connection; and a payload
    // too small to be a picture is not one.
    expect(
      ScannedProductPhotoSchema.safeParse({ ...PHOTO, base64: 'a'.repeat(99) })
        .success,
    ).toBe(false);
    expect(
      ScannedProductPhotoSchema.safeParse({
        ...PHOTO,
        base64: 'a'.repeat(1_900_001),
      }).success,
    ).toBe(false);
  });

  it('never carries an object path', () => {
    // A client that could name a path could name somebody else's; the server
    // derives the location from values the client does not hold.
    const parsed = ScannedProductPhotoSchema.safeParse({
      ...PHOTO,
      photo: 'receipts/u1/front.jpg',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect('photo' in parsed.data).toBe(false);
  });
});

describe('the held read on the wire (PackageReadFactsSchema, PackageReadResultSchema)', () => {
  it('is four nullable facts, every one present, in the shape the record stores', () => {
    const read = PackageReadFactsSchema.parse({
      nm: 'Sabra Roasted Pine Nut Hummus',
      sizeQuantity: 10,
      sizeUnit: 'oz',
      packCount: null,
    });
    expect(read).toEqual({
      nm: 'Sabra Roasted Pine Nut Hummus',
      sizeQuantity: 10,
      sizeUnit: 'oz',
      packCount: null,
    });
    // The parse stub's answer, and a real read of a package the model could
    // not read: a row of nulls is still a read, and it is what lets the write
    // tell "the model saw no name and the person typed one" from "the model
    // read this name and the person kept it".
    const nothing = PackageReadFactsSchema.parse({
      nm: null,
      sizeQuantity: null,
      sizeUnit: null,
      packCount: null,
    });
    expect(nothing).toEqual({
      nm: null,
      sizeQuantity: null,
      sizeUnit: null,
      packCount: null,
    });
    // Nullable, not optional: an absent fact is not "the model read nothing",
    // it is a caller that dropped the field, and the comparison downstream
    // needs like with like.
    expect(
      PackageReadFactsSchema.safeParse({ nm: null, sizeQuantity: null })
        .success,
    ).toBe(false);
  });

  it("holds the facts to the record's own rules", () => {
    const base = {
      nm: null,
      sizeQuantity: null,
      sizeUnit: null,
      packCount: null,
    };
    // A name with a size in it, a half-size, a count as a unit, a pack of one:
    // the same refusals a record write makes, so a held read can equal the
    // record it becomes.
    expect(
      PackageReadFactsSchema.safeParse({ ...base, nm: 'Sabra Hummus 10 oz' })
        .success,
    ).toBe(false);
    const half = PackageReadFactsSchema.safeParse({
      ...base,
      sizeQuantity: 10,
    });
    expect(half.success).toBe(false);
    if (!half.success) {
      expect(half.error.issues[0]?.message).toBe(PRODUCT_SIZE_PAIR_MESSAGE);
    }
    expect(
      PackageReadFactsSchema.safeParse({
        ...base,
        sizeQuantity: 12,
        sizeUnit: 'ct',
      }).success,
    ).toBe(false);
    expect(
      PackageReadFactsSchema.safeParse({ ...base, packCount: 1 }).success,
    ).toBe(false);
    expect(
      PackageReadFactsSchema.safeParse({ ...base, packCount: 12 }).success,
    ).toBe(true);
  });

  it('is the shape the held-read repository holds (one definition)', () => {
    // A compile-time assertion, proved at runtime by the parse: the backend's
    // `HeldPackageRead.facts` is THIS type, so the row, the wire and the
    // write's comparison cannot drift into three shapes.
    const held: PackageReadFacts = {
      nm: 'Coke',
      sizeQuantity: 2,
      sizeUnit: 'l',
      packCount: null,
    };
    expect(PackageReadFactsSchema.parse(held)).toEqual(held);
  });

  it('answers with the read id, the facts and when the read expires', () => {
    const parsed = PackageReadResultSchema.safeParse({
      readId: READ_ID,
      facts: { nm: null, sizeQuantity: null, sizeUnit: null, packCount: null },
      expiresAt: '2026-08-16T13:00:00.000Z',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.readId).toBe(READ_ID);
    // The id is the row's uuid and nothing else, and the expiry is an instant
    // the client can compare with its clock, not a free string.
    expect(
      PackageReadResultSchema.safeParse({
        readId: 'read-1',
        facts: {
          nm: null,
          sizeQuantity: null,
          sizeUnit: null,
          packCount: null,
        },
        expiresAt: '2026-08-16T13:00:00.000Z',
      }).success,
    ).toBe(false);
    expect(
      PackageReadResultSchema.safeParse({
        readId: READ_ID,
        facts: {
          nm: null,
          sizeQuantity: null,
          sizeUnit: null,
          packCount: null,
        },
        expiresAt: 'in an hour',
      }).success,
    ).toBe(false);
  });
});

describe('the capture a write may carry (ProductCaptureSchema, P3/D14)', () => {
  const capture = (over: Record<string, unknown> = {}) => ({
    photoData: PHOTO,
    readId: READ_ID,
    nm: 'Sabra Roasted Pine Nut Hummus',
    sizeQuantity: 10,
    sizeUnit: 'oz',
    packCount: 2,
    ...over,
  });

  it('parses a confirmed capture, and one with no readId (the read failed)', () => {
    const full = ProductCaptureSchema.safeParse(capture());
    expect(full.success).toBe(true);
    if (full.success) {
      expect(full.data.readId).toBe(READ_ID);
      expect(full.data.nm).toBe('Sabra Roasted Pine Nut Hummus');
    }
    // "Continue without details": the photograph is still stored and every
    // value the person confirmed is typed. `readId` is what a client omits;
    // it cannot gain camera_read by omitting it, so it need not be required.
    const { readId: _dropped, ...noRead } = capture();
    const parsed = ProductCaptureSchema.safeParse(noRead);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.readId).toBeUndefined();
    // And the photograph alone is a capture: a person who confirmed nothing.
    expect(ProductCaptureSchema.safeParse({ photoData: PHOTO }).success).toBe(
      true,
    );
  });

  it('REFUSES a capture that names a provenance (strict, not stripped)', () => {
    // THE rule of this contract. `z.object` strips an unknown key, and a
    // stripped `nmSrc: 'camera_read'` would look like a client that never
    // claimed anything - which is how a typed value would leak into the
    // community pool as a machine-read one (B10). So the claim is refused.
    for (const claim of [
      { nmSrc: 'camera_read' },
      { nmSrc: 'typed' },
      { sizeSrc: 'camera_read' },
      { photoSrc: 'camera_read' },
      { photo: 'receipts/u1/front.jpg' },
    ]) {
      const parsed = ProductCaptureSchema.safeParse(capture(claim));
      expect(parsed.success, JSON.stringify(claim)).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues[0]?.code).toBe('unrecognized_keys');
      }
    }
  });

  it('requires the photograph', () => {
    // A capture IS a photograph plus what was read off it; without one there
    // is nothing to hold a read against, and the barcode-only write is the
    // request with no capture at all, not a capture with no photo.
    const { photoData: _none, ...withoutPhoto } = capture();
    expect(ProductCaptureSchema.safeParse(withoutPhoto).success).toBe(false);
  });

  it("runs the record's own rules on what the person confirmed (D14)", () => {
    // A name carrying a size is refused with the shared message: this is what
    // the confirm step shows inline before Next.
    const sized = ProductCaptureSchema.safeParse(
      capture({ nm: 'Sabra Hummus 10 oz' }),
    );
    expect(sized.success).toBe(false);
    if (!sized.success) {
      expect(sized.error.issues[0]?.path).toEqual(['nm']);
      expect(sized.error.issues[0]?.message).toBe(PRODUCT_NAME_SIZE_MESSAGE);
    }
    expect(ProductCaptureSchema.safeParse(capture({ nm: '  ' })).success).toBe(
      false,
    );
    // A quantity and its unit come together; a count is the pack count and
    // never a unit; a pack is at least two; the unit is a canonical token,
    // never a label ("fl oz" is what the select SHOWS, `floz` is what it sends).
    const half = ProductCaptureSchema.safeParse(
      capture({ sizeUnit: undefined }),
    );
    expect(half.success).toBe(false);
    if (!half.success) {
      expect(half.error.issues[0]?.message).toBe(PRODUCT_SIZE_PAIR_MESSAGE);
    }
    expect(
      ProductCaptureSchema.safeParse(capture({ sizeUnit: 'ct' })).success,
    ).toBe(false);
    expect(
      ProductCaptureSchema.safeParse(capture({ sizeUnit: 'fl oz' })).success,
    ).toBe(false);
    expect(
      ProductCaptureSchema.safeParse(capture({ sizeUnit: 'floz' })).success,
    ).toBe(true);
    expect(
      ProductCaptureSchema.safeParse(capture({ packCount: 1 })).success,
    ).toBe(false);
    expect(
      ProductCaptureSchema.safeParse(capture({ packCount: 2.5 })).success,
    ).toBe(false);
    // The read id is the held row's uuid, not any string.
    expect(
      ProductCaptureSchema.safeParse(capture({ readId: 'read-1' })).success,
    ).toBe(false);
  });

  it('carries no null for a confirmed value: a value is sent or it is not', () => {
    // An absent value is "not written, the record keeps what it holds". A null
    // would need a second meaning, and the flow has none to give it.
    for (const field of ['nm', 'sizeQuantity', 'sizeUnit', 'packCount']) {
      expect(
        ProductCaptureSchema.safeParse(capture({ [field]: null })).success,
        field,
      ).toBe(false);
    }
  });
});

describe('the write request (RecordProductScanRequestSchema, P3/P4/P6)', () => {
  const request = (over: Record<string, unknown> = {}) => ({
    gtin: GTIN,
    gtinSrc: 'decoder_verified',
    ...over,
  });

  it('is a barcode with or without a capture, and an optional replace flag', () => {
    // Barcode only (D2): identity and the pairing, nothing else.
    const bare = RecordProductScanRequestSchema.safeParse(request());
    expect(bare.success).toBe(true);
    if (bare.success) {
      expect(bare.data.capture).toBeUndefined();
      expect(bare.data.replaceLineName).toBeUndefined();
    }
    const withCapture = RecordProductScanRequestSchema.safeParse(
      request({
        capture: { photoData: PHOTO, readId: READ_ID, nm: 'Coke' },
        replaceLineName: true,
      }),
    );
    expect(withCapture.success).toBe(true);
    if (withCapture.success) {
      expect(withCapture.data.capture?.nm).toBe('Coke');
      expect(withCapture.data.replaceLineName).toBe(true);
    }
    expect(
      RecordProductScanRequestSchema.safeParse(
        request({ replaceLineName: 'yes' }),
      ).success,
    ).toBe(false);
  });

  it('takes the key only from a decoder, canonical and check-digit valid', () => {
    // The capture flow's barcode step IS the live decoder; a typed or a
    // remembered key has no way in through this request.
    for (const gtinSrc of ['typed', 'remembered', 'camera_read']) {
      expect(
        RecordProductScanRequestSchema.safeParse(request({ gtinSrc })).success,
        gtinSrc,
      ).toBe(false);
    }
    expect(
      RecordProductScanRequestSchema.safeParse(
        request({ gtin: '049000028911' }),
      ).success,
    ).toBe(false);
    expect(
      RecordProductScanRequestSchema.safeParse(
        request({ gtin: '00049000082911' }),
      ).success,
    ).toBe(false);
  });

  it('REFUSES a provenance at the top level too, and any facts outside the capture', () => {
    // The old request carried the record's facts and their origins flat; the
    // new one carries facts only inside `capture`, and an origin nowhere.
    // Strict at both levels, so neither spelling of the claim survives.
    for (const stray of [
      { nmSrc: 'camera_read' },
      { sizeSrc: 'typed' },
      { nm: 'Coke' },
      { photoData: PHOTO },
      { capture: { photoData: PHOTO, nmSrc: 'camera_read' } },
    ]) {
      const parsed = RecordProductScanRequestSchema.safeParse(request(stray));
      expect(parsed.success, JSON.stringify(stray)).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues[0]?.code).toBe('unrecognized_keys');
      }
    }
  });

  it('is the type the client sends and the route validates', () => {
    // Compile-time: the inferred types are what C.2 and B.2 pass around.
    const capture: ProductCapture = { photoData: PHOTO, nm: 'Coke' };
    const body: RecordProductScanRequest = {
      gtin: GTIN,
      gtinSrc: 'decoder_verified',
      capture,
    };
    expect(RecordProductScanRequestSchema.parse(body)).toEqual(body);
  });
});
