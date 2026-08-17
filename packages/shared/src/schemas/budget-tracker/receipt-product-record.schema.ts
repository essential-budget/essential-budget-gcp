import { z } from 'zod';
import { canonicalGtinSchema } from '../../utils/receiptProductCode';
import {
  PRODUCT_SIZE_QUANTITY_MAX,
  PRODUCT_SIZE_QUANTITY_SCALE,
  RECEIPT_MEASURE_UNIT_TOKENS,
  RECEIPT_PACK_ALIASES,
  RECEIPT_UNIT_ALIASES,
} from '../../utils/receiptUnits';

/**
 * The product record: what a trade item IS, keyed on the GTIN a barcode
 * decoder read off its package (barcode identity milestone, slice A.4;
 * requirement R1, decisions B1 and B2).
 *
 * THIS FILE IS THE FRIENDLY HALF OF A RULE THE DATABASE ALSO STATES.
 * `receipt_product_records` (migration 136) carries every constraint below as
 * a CHECK, because a schema is not a guarantee: a hand-edited backup, a
 * repository written against the column and a future route all reach the table
 * without passing here. What this file adds is the message and the moment - a
 * caller learns "the name still has the size in it" at the API boundary, in
 * words it can show a user, instead of discovering a constraint name in a
 * failed transaction. So these schemas track the migration exactly; where they
 * differ, the migration is right and this file has a defect.
 *
 * Field names are the API layer's (abbreviated), and the repository maps them
 * to the columns:
 *
 * | here           | receipt_product_records |
 * | -------------- | ----------------------- |
 * | `gtin`         | `gtin`                  |
 * | `gtinSrc`      | `gtin_provenance`       |
 * | `nm`           | `name`                  |
 * | `nmSrc`        | `name_provenance`       |
 * | `sizeQuantity` | `size_quantity`         |
 * | `sizeUnit`     | `size_unit`             |
 * | `packCount`    | `pack_count`            |
 * | `sizeSrc`      | `size_provenance`       |
 * | `photo`        | `photo_object_path`     |
 * | `photoSrc`     | `photo_provenance`      |
 *
 * The three size fields keep the names `toStoredProductSize` already gives
 * them (`packages/shared/src/utils/receiptUnits.ts`) rather than shorter ones,
 * so the routing helper's result is spread straight into a record with no
 * per-call-site renaming. Renaming three fields by hand at every write path is
 * where one of them gets dropped.
 */

/**
 * Where one stored fact came from, strongest to weakest. The same five values
 * as the `receipt_fact_provenance` enum, and the vocabulary every rule in the
 * milestone is stated in: only `camera_read` may leave a budget (B10), an
 * agreeing photo check never RAISES a value (B11), and the line view names the
 * origin of each value (B15).
 */
export const ReceiptFactProvenanceSchema = z.enum([
  'decoder_verified', // a barcode decoder read it and the check digit passed
  'camera_read', // read off a photograph of the package front
  'typed', // a person entered it deliberately
  'remembered', // carried over from a record that already held it
  'model_guessed', // the parser's or the model's guess, nothing more
]);
export type ReceiptFactProvenance = z.infer<typeof ReceiptFactProvenanceSchema>;

/**
 * How a GTIN may have been obtained. Never `camera_read` and never
 * `model_guessed`: a transposed GTIN is a valid-LOOKING key for somebody
 * else's product (B1), so the two origins that could produce one are refused
 * outright rather than checked afterwards. What remains is a decoder that
 * validated the check digit, a person who typed it deliberately, or a value
 * carried over from a record that already had it.
 */
export const ReceiptGtinProvenanceSchema = ReceiptFactProvenanceSchema.exclude([
  'camera_read',
  'model_guessed',
]);
export type ReceiptGtinProvenance = z.infer<typeof ReceiptGtinProvenanceSchema>;

/**
 * How a name or a package size may have been obtained: anything except
 * `decoder_verified`.
 *
 * A decoder returns DIGITS. It never produces a name and never produces a
 * size, so the strongest origin in the vocabulary is not one either fact can
 * have earned - and if it could be written there it would outrank every
 * legitimate origin and never be correctable, in a value B10, B11 and B15 all
 * order their decisions on. One schema covers both facts because it is one
 * rule about one kind of claim, stated once.
 */
export const ReceiptNameOrSizeProvenanceSchema =
  ReceiptFactProvenanceSchema.exclude(['decoder_verified']);
export type ReceiptNameOrSizeProvenance = z.infer<
  typeof ReceiptNameOrSizeProvenanceSchema
>;

/**
 * How a front-of-package photograph may have been obtained: the person pointed
 * a camera at the package, or this record inherited the photo already taken
 * for this barcode (R13 stores one per barcode per owner). Nothing else
 * produces one - a model never does, and none is ever fetched from outside the
 * app (B7).
 */
export const ReceiptPhotoProvenanceSchema = ReceiptFactProvenanceSchema.extract(
  ['camera_read', 'remembered'],
);
export type ReceiptPhotoProvenance = z.infer<
  typeof ReceiptPhotoProvenanceSchema
>;

/**
 * The one shape a product name may not have: a number followed by a unit this
 * app recognises (B2).
 *
 * WHY THE NAME REFUSES A SIZE AT ALL. An 8 oz and a 16 oz jar of the same
 * hummus are two trade items with two barcodes and one name; with the size
 * inside the name, correcting one leaves the other wrong, neither is
 * comparable to the other, and no report can price either.
 *
 * THE VOCABULARY IS DERIVED, NOT LISTED. The rule is "a unit this app
 * recognises", so it reads `RECEIPT_UNIT_ALIASES` - every spelling
 * `normalizeReceiptUnit` accepts, which is wider than the ten tokens
 * `sizeUnit` may STORE - plus the pack spellings the normalizer refuses for
 * pricing but a package front still prints. A hand-written list here would
 * miss the same way the migration's first pattern did twice: it listed 'ct'
 * and 'count' out of the count family and stored "Batteries 4 ea", "Eggs 12
 * Each" and "Straws 24 pc".
 *
 * THE SEPARATOR IS PART OF THE RULE. A pack size is written "12 Pack",
 * "12-Pack" and "12Pack", and each of the three has to be refused: the
 * migration's first pattern allowed only whitespace, so the commonest spelling
 * of its own worked example stored. A unit may also carry the abbreviating
 * period a register and a package both print ("100 fl. oz", "5 lb.").
 *
 * AND THE BOUNDARY IS WHAT KEEPS IT A RULE ABOUT SIZES. A digit run must
 * precede the unit and a non-alphanumeric must follow it, so "Advil 200 mg",
 * "Mack's 50 Ear Plugs", "Hershey 5 Piecemeal Bar", "Vitamin B 12 Liquid" and
 * "Trader Joe's 5 Grain Bread" are all ordinary names and all store.
 *
 * The migration states this same rule as a CHECK on `name`; a caller that
 * skips this schema meets that one instead, with a constraint name for a
 * message.
 */

/** One alias as a pattern fragment: "fl oz" also matches "fl. oz" and "floz". */
function unitAlternative(alias: string): string {
  return alias
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[.]?\\s*');
}

const SIZE_IN_NAME_PATTERN = new RegExp(
  `(^|[^0-9])[0-9]+([.,][0-9]+)?\\s*-?\\s*(${[
    ...RECEIPT_UNIT_ALIASES,
    ...RECEIPT_PACK_ALIASES,
  ]
    .map(unitAlternative)
    .join('|')})([^0-9a-z]|$)`,
  'i',
);

/** True when `name` carries a package size that belongs in the size fields. */
export function productNameCarriesSize(name: string): boolean {
  return SIZE_IN_NAME_PATTERN.test(name);
}

export const PRODUCT_NAME_BLANK_MESSAGE = 'A blank name is not a name';

export const PRODUCT_NAME_SIZE_MESSAGE =
  'The name carries a size: put the quantity, unit and pack count in the size fields, so one product keeps one name';

/**
 * A trade item's display name: present, and with no size in it.
 *
 * A caller that holds "Sabra Hummus 10 oz" splits it before writing; reaching
 * the database constraint instead means it skipped this schema and the routes.
 */
export const productNameSchema = z.string().superRefine((value, ctx) => {
  if (value.trim() === '') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: PRODUCT_NAME_BLANK_MESSAGE,
    });
    return;
  }
  if (productNameCarriesSize(value)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: PRODUCT_NAME_SIZE_MESSAGE,
    });
  }
});

/**
 * `size_quantity numeric(12, 4)`: eight digits of measure and four of fraction.
 * A quantity outside that is not rejected by the column, it is silently ROUNDED
 * into it, so a value this schema let through would read back as a different
 * size than the one written - a disagreement against the record that wrote it,
 * on the fact B11 and B10 both compare.
 *
 * The scale and the ceiling are `receiptUnits.ts`'s, imported rather than
 * restated: `toStoredProductSize` is what PRODUCES the value this refuses, and
 * two copies of the number are two rules that can drift into a helper emitting
 * what its own schema rejects.
 */
const SIZE_QUANTITY_SCALE_PATTERN = new RegExp(
  `^\\d+(\\.\\d{1,${PRODUCT_SIZE_QUANTITY_SCALE}})?$`,
);

export const productSizeQuantitySchema = z
  .number()
  .positive()
  .max(PRODUCT_SIZE_QUANTITY_MAX)
  .refine((value) => SIZE_QUANTITY_SCALE_PATTERN.test(String(value)), {
    message: `A size quantity carries at most ${PRODUCT_SIZE_QUANTITY_SCALE} decimal places (numeric(12, ${PRODUCT_SIZE_QUANTITY_SCALE}))`,
  });

/**
 * The measure vocabulary: every token `normalizeReceiptUnit` can EMIT except
 * its count class. A count of items is `packCount` and nothing else (D12), so
 * one package has one stored shape however its front spells the count - "12
 * ct", "12 Each" and "12 Pack" all reach the same row through
 * `toStoredProductSize`.
 */
export const productSizeUnitSchema = z
  .string()
  .refine((value) => RECEIPT_MEASURE_UNIT_TOKENS.includes(value), {
    message: `A size unit is one of: ${RECEIPT_MEASURE_UNIT_TOKENS.join(', ')} (a count of items is the pack count)`,
  });

/**
 * How many items the package holds, and at least two: a single item is exactly
 * what the ABSENCE of a pack count already says, so storing 1 would give one
 * fact a second spelling and read as a disagreement against a record that left
 * it empty. Half an item is not a count, and the column is an integer.
 */
export const productPackCountSchema = z.number().int().min(2);

/** The size triple, in the fields `toStoredProductSize` already names. */
export const productSizeFields = {
  sizeQuantity: productSizeQuantitySchema.nullish(),
  sizeUnit: productSizeUnitSchema.nullish(),
  packCount: productPackCountSchema.nullish(),
};

export const PRODUCT_SIZE_PAIR_MESSAGE =
  'A quantity and its unit are both or neither: a bare number is not a size, and a unit alone measures nothing';

/**
 * The measure is both-or-neither. Shared by the size schema and the record
 * schema rather than written twice, because the record stores the triple flat
 * and both must say the same thing.
 */
export function refineProductSize(
  size: {
    sizeQuantity?: number | null;
    sizeUnit?: string | null;
  },
  ctx: z.RefinementCtx,
): void {
  if ((size.sizeQuantity == null) !== (size.sizeUnit == null)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [size.sizeUnit == null ? 'sizeUnit' : 'sizeQuantity'],
      message: PRODUCT_SIZE_PAIR_MESSAGE,
    });
  }
}

/**
 * One printed package size, routed into the fields that may hold it. This is
 * the shape `toStoredProductSize` returns, so its result parses here directly.
 */
export const ProductSizeSchema = z
  .object(productSizeFields)
  .superRefine(refineProductSize);
export type ProductSize = z.infer<typeof ProductSizeSchema>;

export const FACT_WITHOUT_PROVENANCE_MESSAGE =
  'Every stored fact carries where it came from: a fact with no provenance cannot be judged later';

export const PROVENANCE_WITHOUT_FACT_MESSAGE =
  'A provenance with no fact describes nothing';

/**
 * Each fact's provenance is present exactly when the fact is (R1).
 *
 * Both directions matter and they fail for different reasons: a value with no
 * origin is a value none of B10, B11 or B15 can act on a week later, and an
 * origin with no value is a caller that dropped the fact and kept its label.
 *
 * The size's provenance covers the whole triple, because the three fields are
 * read as ONE fact - what is in the package - exactly as the column CHECK
 * names all three.
 */
export function refineReceiptProductRecordFacts(
  record: {
    nm?: string | null;
    nmSrc?: ReceiptNameOrSizeProvenance | null;
    sizeQuantity?: number | null;
    sizeUnit?: string | null;
    packCount?: number | null;
    sizeSrc?: ReceiptNameOrSizeProvenance | null;
    photo?: string | null;
    photoSrc?: ReceiptPhotoProvenance | null;
  },
  ctx: z.RefinementCtx,
): void {
  refineProductSize(record, ctx);
  const pairs: Array<[boolean, boolean, string, string]> = [
    [record.nm != null, record.nmSrc != null, 'nm', 'nmSrc'],
    [
      record.sizeQuantity != null ||
        record.sizeUnit != null ||
        record.packCount != null,
      record.sizeSrc != null,
      'sizeQuantity',
      'sizeSrc',
    ],
    [record.photo != null, record.photoSrc != null, 'photo', 'photoSrc'],
  ];
  for (const [hasFact, hasProvenance, factPath, provenancePath] of pairs) {
    if (hasFact && !hasProvenance) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [provenancePath],
        message: FACT_WITHOUT_PROVENANCE_MESSAGE,
      });
    } else if (hasProvenance && !hasFact) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [factPath],
        message: PROVENANCE_WITHOUT_FACT_MESSAGE,
      });
    }
  }
}

/**
 * The facts a product record holds, and the shape a scan sends to write one.
 *
 * `gtin` is the canonical 14-digit key with a check digit that holds
 * (`canonicalGtinSchema`); everything else is a fact that may be unknown, and
 * each carries its own origin.
 */
export const receiptProductRecordFactsFields = {
  gtin: canonicalGtinSchema,
  gtinSrc: ReceiptGtinProvenanceSchema,
  nm: productNameSchema.nullish(),
  nmSrc: ReceiptNameOrSizeProvenanceSchema.nullish(),
  ...productSizeFields,
  sizeSrc: ReceiptNameOrSizeProvenanceSchema.nullish(),
  /** Object path in the receipt image bucket, never a URL and never the image. */
  photo: z.string().min(1).nullish(),
  photoSrc: ReceiptPhotoProvenanceSchema.nullish(),
};

export const ReceiptProductRecordFactsSchema = z
  .object(receiptProductRecordFactsFields)
  .superRefine(refineReceiptProductRecordFacts);
export type ReceiptProductRecordFacts = z.infer<
  typeof ReceiptProductRecordFactsSchema
>;

/**
 * Which of the two owners holds this record (R2, B4, B5). Exactly one does: a
 * person's own record is read in every budget they open, a budget's by every
 * member of it, and a lookup that finds both returns the person's. The client
 * needs to know which it got, because correcting a budget-owned record and
 * correcting your own are different acts.
 */
export const ReceiptProductRecordOwnerSchema = z.enum(['user', 'budget']);
export type ReceiptProductRecordOwner = z.infer<
  typeof ReceiptProductRecordOwnerSchema
>;

/** A stored product record, as a read returns it. */
export const ReceiptProductRecordSchema = z
  .object({
    ...receiptProductRecordFactsFields,
    id: z.string(),
    own: ReceiptProductRecordOwnerSchema,
    /**
     * The photograph's version (photo-first capture P4): the record row's
     * `updated_at` as an ISO string, which every capture write bumps. A
     * capture REPLACES the owner's photograph at the SAME derived path (D3),
     * and the photo route serves that path with a day-long immutable cache,
     * so the client requests the photograph as `.../product-photos/:gtin?v=`
     * this value: the URL changes when the bytes do, and a replaced photograph
     * shows at once. The route ignores `v` beyond letting it vary the cache
     * key. Absent or null where the read carries no version (a record with no
     * photograph has nothing to version, and an older reader may not send it).
     */
    photoVer: z.string().nullable().optional(),
  })
  .superRefine(refineReceiptProductRecordFacts);
export type ReceiptProductRecord = z.infer<typeof ReceiptProductRecordSchema>;

/*
 * ---------------------------------------------------------------------------
 * The photo-first capture contract (photo-first capture, slice A.2; P1, P3,
 * P4; decisions D5 and D14).
 *
 * The capture flow photographs the front of a package first, the server reads
 * name, size and pack count off it and HOLDS that read (`receipt_package_reads`,
 * migration 142), the person confirms or edits the values, and the barcode
 * scan then writes the product record. Four shapes cross the wire and every
 * one of them is stated here, once, so the read route, the write route, the
 * camera's confirm step and the page all parse the same thing.
 *
 * WHAT THE CLIENT MAY NEVER SAY: where a value came from. The write derives
 * every provenance itself by comparing the confirmed value with the held read
 * (equal: `camera_read`; different, added, or no read at all: `typed`), so the
 * request shapes below carry no `nmSrc` and no `sizeSrc`, and they are STRICT
 * rather than merely silent about it: `z.object` strips an unknown key, and a
 * stripped `nmSrc: 'camera_read'` would look like a client that never claimed
 * anything. Refusing it is the difference between a rule and a hope, on the one
 * value that decides what may leave a budget (B10).
 * ---------------------------------------------------------------------------
 */

/**
 * The front-of-package photograph a capture carries, as BYTES.
 *
 * NEVER A PATH. `productPhotoPaths` derives the object path from the
 * PostgreSQL user id and the trade item, and neither of those is a value a
 * client holds: `pgUserId` never leaves the server, and a client that could
 * name an object path could name somebody else's. So the wire carries the
 * photograph and the server derives where it goes, which is why the request
 * shapes below have no `photo` and no `photoSrc`.
 *
 * The base64 cap is the receipt upload's, for its reason: the security
 * middleware refuses a request over 2MB outright, so a field guard well under
 * it answers with a message instead of a severed connection. The same shape
 * goes to the read route (one photograph) and rides the write (the same
 * photograph again, so the server can hash it and match the held read).
 */
export const ScannedProductPhotoSchema = z.object({
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/heic']),
  base64: z.string().min(100).max(1_900_000),
});
export type ScannedProductPhoto = z.infer<typeof ScannedProductPhotoSchema>;

/**
 * The facts a package read produced (P1), each after the normaliser the
 * record write applies (`productNameSchema`, `toStoredProductSize`), or null
 * where the model read nothing.
 *
 * NULLABLE, NOT OPTIONAL, ON PURPOSE. The write's provenance comparison is
 * like with like: "the model read no name" is a stored fact the write needs
 * (a person who then types one has TYPED it), so every field is present on the
 * wire and in the held row, null included. This is the shape the held-read
 * repository holds and the read route returns; the size triple obeys the same
 * both-or-neither rule the record does.
 */
export const PackageReadFactsSchema = z
  .object({
    nm: productNameSchema.nullable(),
    sizeQuantity: productSizeQuantitySchema.nullable(),
    sizeUnit: productSizeUnitSchema.nullable(),
    packCount: productPackCountSchema.nullable(),
  })
  .superRefine(refineProductSize);
export type PackageReadFacts = z.infer<typeof PackageReadFactsSchema>;

/**
 * What the read route answers: the id of the held read (the client carries it
 * to the write, and nothing else about the read), the facts to prefill the
 * confirm step with, and when the read stops being usable (`created_at` plus
 * one hour, computed by the database from the same interval the write's lock
 * binds), so the client can say "take the photo again" before the server has
 * to.
 */
export const PackageReadResultSchema = z.object({
  readId: z.uuid(),
  facts: PackageReadFactsSchema,
  expiresAt: z.iso.datetime(),
});
export type PackageReadResult = z.infer<typeof PackageReadResultSchema>;

/**
 * The capture a product-record write may carry (P3): the photograph, the held
 * read it belongs to, and what the person confirmed.
 *
 * `readId` is OPTIONAL: when the read failed and the person continued without
 * details, the photograph is still stored (it replaces, D3) and every
 * confirmed value is `typed`, so a client can never gain `camera_read` by
 * leaving it out. A confirmed field that is ABSENT is not written: the record
 * keeps what it holds, the same rule every scan write already follows. There
 * is no null on the wire for a confirmed value: a value is sent or it is not.
 *
 * The confirm step runs this schema before Next and shows its message inline
 * (D14): the name may carry no size, the unit is one of the measure tokens (a
 * count is the pack count), a quantity and its unit come together, and a pack
 * is at least two. The write route runs it again.
 */
export const ProductCaptureSchema = z
  .object({
    photoData: ScannedProductPhotoSchema,
    readId: z.uuid().optional(),
    nm: productNameSchema.optional(),
    sizeQuantity: productSizeQuantitySchema.optional(),
    sizeUnit: productSizeUnitSchema.optional(),
    packCount: productPackCountSchema.optional(),
  })
  .strict()
  .superRefine(refineProductSize);
export type ProductCapture = z.infer<typeof ProductCaptureSchema>;

/**
 * The product-record write's request (P3, P4, P6): the barcode the decoder
 * read, with or without a capture.
 *
 * `gtinSrc` is the decoder's alone. The capture flow's barcode step is the
 * live decoder, so this request never carries a typed or a remembered key;
 * the vocabulary's other two GTIN origins stay for the record itself.
 * `capture` absent is the barcode-only write (D2): identity and the store
 * pairing, no photograph, no facts, and it still inherits a household
 * photograph (B6). `replaceLineName` is the "Use the package name" answer to
 * the conflict prompt (P9): the write deletes this line's name-memory rows for
 * the caller in the same transaction, so the record's name shows through with
 * its own provenance (P6).
 */
export const RecordProductScanRequestSchema = z
  .object({
    gtin: canonicalGtinSchema,
    gtinSrc: ReceiptGtinProvenanceSchema.extract(['decoder_verified']),
    capture: ProductCaptureSchema.optional(),
    replaceLineName: z.boolean().optional(),
  })
  .strict();
export type RecordProductScanRequest = z.infer<
  typeof RecordProductScanRequestSchema
>;
