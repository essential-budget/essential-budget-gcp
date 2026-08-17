import { BaseRepository, type RepositoryOptions } from './base.repository';
import { budgetIsSharedWithOthers } from './budget-sharing';
import { toVerifiedGtin } from '@my-eb-app/shared';
import type {
  ReceiptPhotoProvenance,
  ReceiptProductRecord,
  ReceiptProductRecordFacts,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  indexPairedProducts,
  pairedProductsByLine,
  productPairingQuery,
  type PairableLine,
  type PairedProductRow,
  type PairingKeySource,
} from '../services/receipt-product-identity';

/**
 * What a trade item IS, and what a merchant's printed shorthand resolves to
 * (barcode identity milestone, slice A.5; requirements R2, R4, R5, decisions
 * B1 to B5).
 *
 * Two tables, one owner model. `receipt_product_records` (migration 136) holds
 * the name, the package size and the front-of-package photo of the trade item a
 * decoder read off a package; `receipt_product_pairings` (migration 137) records
 * that at THIS merchant, this printed abbreviation IS that trade item. The
 * second is the one that pays: five of the six sampled chains print no barcode,
 * so a scan helps the next receipt only through the pairing (B3, R4).
 *
 * OWNERSHIP: EXACTLY ONE OF A PERSON OR A BUDGET, AND THE WRITE SHAPE FOLLOWS
 * FROM IT (R2, B4/B5).
 *
 *   - A scan ALWAYS writes the person's row. A product record follows the USER
 *     across every budget they open, which is the boundary B4 deliberately
 *     reverses: today a correction has to be repeated in each budget.
 *   - A scan made INSIDE a shared budget ALSO writes that budget's row, so the
 *     other members' next scan gets it. Nothing from a private budget ever
 *     reaches anyone: only the budget's OWN row is read by other members, and
 *     only a scan actually made in that budget writes it.
 *   - A scan in a PRIVATE budget writes ONE row, the person's. A budget row
 *     there would say nothing the person's row does not already say.
 *
 * The two are never one row wearing both owners: the CHECK in each migration
 * refuses that, and `budgetIsSharedWithOthers` decides the second write inside
 * the same statement that performs it, so no membership change can be raced.
 *
 * PRECEDENCE ON THE WAY BACK: THE PERSON'S ROW WINS. A household member who has
 * corrected a product for themselves sees THEIR name for it even in a budget
 * whose row says something else; the budget's row is what everyone else falls
 * back to. One `DISTINCT ON` per label resolves that in the read, so no caller
 * can forget to.
 *
 * ACCESS: EVERY STATEMENT CARRIES ITS OWN CHECK (R5). Reads join `budget_access`
 * and writes embed `EXISTS (... permission IN ('edit', 'owner'))` in the
 * statement that writes, never a read followed by a write - a permission
 * revoked between the two would otherwise be raced. `pgUserId` is the
 * PostgreSQL id throughout; `firebaseUid` reaches this class only through
 * `RepositoryOptions`, for SSE routing, and is never a query parameter.
 */

/** Which line of which receipt a scan was made on. */
export interface ReceiptProductScanTarget {
  receiptId: string;
  lineNo: number;
}

/**
 * A photograph this barcode already has, and whose record row holds it (R13).
 *
 * `mine` is not decoration. It is what decides whether the photo is this
 * person's own or one they are inheriting from the budget they share, which is
 * the whole of the difference between `camera_read` and `remembered` (B6).
 */
export interface StoredProductPhoto {
  path: string;
  provenance: ReceiptPhotoProvenance;
  /** True when the row holding it is the caller's own, false for a budget's. */
  mine: boolean;
}

/** One product-record row as the reads select it. */
interface ProductRecordRow {
  id: string;
  owner_user_id: string | null;
  gtin: string;
  gtin_provenance: string;
  name: string | null;
  name_provenance: string | null;
  /** `numeric` arrives as a string from postgres.js; never as a float. */
  size_quantity: string | null;
  size_unit: string | null;
  pack_count: number | null;
  size_provenance: string | null;
  photo_object_path: string | null;
  photo_provenance: string | null;
  /**
   * The row's clock, bumped by every write that touches it. It is what the
   * photograph's version is read from (photo-first capture B.2, P4): a
   * capture REPLACES the owner's photograph at the same derived path, so the
   * bytes at one address change, and the client needs a value that changes
   * with them to defeat the photo route's day-long cache.
   */
  updated_at: Date;
}

/** A pairing row joined to the trade item it resolves to. */
interface PairedProductRecordRow extends ProductRecordRow {
  merchant_normalized: string;
  abbreviation: string;
}

/** The line a scan was made on, and the merchant that printed it. */
interface ScannedLineRow {
  raw_text: string | null;
  upc: string | null;
  merchant_normalized: string | null;
}

/**
 * The line a scan is being recorded on, as the write path reads it (photo-
 * first capture B.2): the printed text and code the two name-memory keys are
 * derived from, and the receipt's merchant that scopes the label key.
 */
export interface ScannedLine {
  rawText: string | null;
  upc: string | null;
  merchant: string | null;
}

/**
 * A stored row in the API's terms. The provenance columns are a database ENUM
 * whose five values ARE the schema's five, so they cross unchanged; the cast is
 * the one place that is asserted, and `ReceiptProductRecordSchema` is what
 * proves it in the route tests.
 */
function toApiFormat(row: ProductRecordRow): ReceiptProductRecord {
  return {
    id: row.id,
    own: row.owner_user_id !== null ? 'user' : 'budget',
    gtin: row.gtin,
    gtinSrc: row.gtin_provenance as ReceiptProductRecord['gtinSrc'],
    ...(row.name !== null && {
      nm: row.name,
      nmSrc: row.name_provenance as ReceiptProductRecord['nmSrc'],
    }),
    // The measure is both-or-neither and the pack count is independent of it,
    // so each is read on its own column rather than on the shared provenance.
    ...(row.size_quantity !== null && {
      sizeQuantity: Number(row.size_quantity),
    }),
    ...(row.size_unit !== null && { sizeUnit: row.size_unit }),
    ...(row.pack_count !== null && { packCount: row.pack_count }),
    ...(row.size_provenance !== null && {
      sizeSrc: row.size_provenance as ReceiptProductRecord['sizeSrc'],
    }),
    ...(row.photo_object_path !== null && {
      photo: row.photo_object_path,
      photoSrc: row.photo_provenance as ReceiptProductRecord['photoSrc'],
      // The photograph's version (P4, representation decision 4): the row's
      // `updated_at`, which every capture write bumps. The client appends it
      // to the photo URL as `?v=`, so a replaced photograph at the same path
      // shows at once instead of after the route's day-long cache. A record
      // with no photograph has nothing to version.
      photoVer: row.updated_at.toISOString(),
    }),
  };
}

export class ReceiptProductRecordRepository extends BaseRepository<ReceiptProductRecord> {
  /**
   * Record a barcode scanned on a receipt line: what the trade item is, and
   * that this merchant's printed shorthand means it (R2, R4, B3).
   *
   * ONE ACID TRANSACTION, and the order inside it is load-bearing: each
   * pairing's foreign key points at a product record held by its OWN owner
   * (migration 137), so the record is written first and the pairing only lands
   * where that record did. A rolled-back scan leaves neither.
   *
   * THE PAIRING KEY IS READ OFF THE RECEIPT, NEVER OFF THE PAYLOAD. The
   * merchant is the receipt's own `merchant_normalized` and the abbreviation is
   * the shared normalizer applied to the line's STORED printed text, so a
   * client cannot invent an identity to attach a trade item to, and the value
   * written here is the same value the read derives. A line whose printed text
   * yields no usable label - or a receipt that named no merchant - records the
   * product record alone: the trade item is still known, it simply cannot be
   * recognised again from this store's paper.
   *
   * A RESCAN NEVER ERASES A FACT IT DOES NOT CARRY. A known product is
   * decode-only (R11): the second scan sends the GTIN and nothing else, and the
   * name, size and photo an earlier scan established must survive it. Each fact
   * moves with its own provenance in one `CASE`, so the two can never separate
   * and leave a value whose origin describes a different value.
   *
   * Returns the person's record, or null when this receipt line is not one the
   * caller may write to: the route has already refused a viewer, so null there
   * means the line does not exist.
   */
  async recordScan(
    pgUserId: string,
    budgetId: string,
    target: ReceiptProductScanTarget,
    facts: ReceiptProductRecordFacts,
  ): Promise<ReceiptProductRecord | null> {
    // The one call a write path makes (A.4): the canonical 14-digit form AND a
    // check digit that holds. The route's schema says the same thing, and this
    // says it again because a repository is reached by more than one route: a
    // transposed GTIN is a valid-LOOKING key for somebody else's product (B1),
    // so it fails loudly here rather than keying a record on it.
    const gtin = toVerifiedGtin(facts.gtin);
    if (gtin === null) {
      throw new Error(
        'A product record is keyed on a check-digit-verified canonical GTIN',
      );
    }
    const size = {
      quantity: facts.sizeQuantity ?? null,
      unit: facts.sizeUnit ?? null,
      packCount: facts.packCount ?? null,
    };
    const hasSize =
      size.quantity !== null || size.unit !== null || size.packCount !== null;

    return this.executeInTransaction(async () => {
      // The scanned line, and the merchant that printed it. Access-checked in
      // the statement itself, so this cannot read a line the caller may not
      // write; it does NOT authorize the writes below, which carry their own
      // check for exactly the reason a check-then-act is forbidden here.
      const line = await this.findScannedLine(pgUserId, budgetId, target);
      if (!line) return null;

      const [mine] = await this.upsertRecord(
        pgUserId,
        budgetId,
        'user',
        gtin,
        facts,
        { hasSize, ...size },
      );
      if (!mine) return null;
      await this.upsertRecord(pgUserId, budgetId, 'budget', gtin, facts, {
        hasSize,
        ...size,
      });

      const label = productPairingQuery([line], line.merchant);
      if (label.merchant !== null && label.labels[0] !== undefined) {
        await this.upsertPairing(
          pgUserId,
          budgetId,
          'user',
          label.merchant,
          label.labels[0],
          gtin,
          facts.gtinSrc,
        );
        await this.upsertPairing(
          pgUserId,
          budgetId,
          'budget',
          label.merchant,
          label.labels[0],
          gtin,
          facts.gtinSrc,
        );
      }
      return toApiFormat(mine);
    });
  }

  /**
   * Bump the clock of every OTHER record that points at the caller's own
   * photograph of this trade item (D-090; P4's household clause).
   *
   * `photoVer` is a record row's `updated_at`, and the pairing read resolves
   * the person's own row before the budget's. A household member who scanned
   * Barcode only earlier therefore holds a row of their OWN that INHERITED the
   * photographer's object (B6), and its clock is what their `?v=` carries.
   * When the photographer REPLACES the object the bytes change under an
   * address that row still names, but its clock does not move, so the
   * member's browser keeps the old thumbnail for the cache's whole day. This
   * moves it. The capture write calls it only after an upload actually
   * happened; an inherited or unchanged object bumps nobody.
   *
   * SCOPED BY THE CALLER'S OWN ROW, not by a path the caller supplies: the
   * anchor is `mine`, the caller's user-owned record of this GTIN, and the
   * rows touched are exactly those sharing ITS `photo_object_path`. A caller
   * can therefore only ever move the clock of rows that point at their own
   * object, and moves nothing else on them. No budget check applies because
   * no budget's data is read or changed: the rows are the caller's object's
   * inheritors wherever they sit, and the one column that changes is a cache
   * version. Keyed on `gtin` too, so the update rides the record's key index
   * rather than scanning on the path.
   */
  async touchPhotoInheritors(pgUserId: string, gtin: string): Promise<number> {
    const verified = toVerifiedGtin(gtin);
    if (verified === null) {
      throw new Error(
        'A product record is keyed on a check-digit-verified canonical GTIN',
      );
    }
    // toctou-ignore: one UPDATE, anchored on the caller's own row in the
    // statement itself.
    const touched = await this.sqlClient<Array<{ id: string }>>`
      UPDATE receipt_product_records r
      SET updated_at = now()
      FROM receipt_product_records mine
      WHERE mine.owner_user_id = ${pgUserId}::uuid
        AND mine.gtin = ${verified}
        AND mine.photo_object_path IS NOT NULL
        AND r.gtin = mine.gtin
        AND r.photo_object_path = mine.photo_object_path
        AND r.id <> mine.id
      RETURNING r.id
    `;
    return touched.length;
  }

  /**
   * The line a scan is being recorded on, or null when it is not one the
   * caller may write to (photo-first capture B.2).
   *
   * Access-checked in the statement itself (`edit` or `owner`, accepted), so
   * this cannot read a line the caller may not write. `recordScan` reads the
   * line through it, and the capture write asks it FIRST, before any byte
   * moves: a photograph for a line that does not exist must not be uploaded
   * over the person's existing one. It authorizes nothing that follows - every
   * write carries its own check - because a check-then-act across statements
   * is exactly what an embedded check exists to make unnecessary.
   */
  async findScannedLine(
    pgUserId: string,
    budgetId: string,
    target: ReceiptProductScanTarget,
  ): Promise<ScannedLine | null> {
    const [line] = await this.sqlClient<[ScannedLineRow | undefined]>`
      SELECT rli.raw_text, rli.upc, r.merchant_normalized
      FROM receipt_line_items rli
      INNER JOIN receipts r
        ON r.id = rli.receipt_id AND r.budget_id = rli.budget_id
      INNER JOIN budget_access ba ON ba.budget_id = rli.budget_id
      WHERE rli.receipt_id = ${target.receiptId}::uuid
        AND rli.budget_id = ${budgetId}::uuid
        AND rli.line_no = ${target.lineNo}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND ba.permission IN ('edit', 'owner')
    `;
    if (!line) return null;
    return {
      rawText: line.raw_text,
      upc: line.upc,
      merchant: line.merchant_normalized,
    };
  }

  /**
   * The trade item each line of this receipt resolves to, with no second scan
   * (R4).
   *
   * This is the whole point of the pairing: a receipt parsed today at a store
   * that prints no barcodes resolves its lines from scans made on earlier
   * receipts, because the key is (merchant, printed abbreviation) rather than
   * anything this receipt has to carry.
   *
   * RESOLVED ON EVERY READ, NEVER STORED ON THE LINE, exactly as the name memory
   * is: a stored answer goes stale against a scan made after the receipt was
   * filed, and the abbreviation key is computed by a shared normalizer that no
   * SQL predicate can restate. Reads the receipt's lines under an accepted
   * membership, then asks `findPairedProducts` for them; the receipt line view
   * (`getLineItemsView`), which already holds the lines, asks the latter
   * directly, so both resolve one label the same way.
   */
  async findPairedProductsForReceipt(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
  ): Promise<Map<number, ReceiptProductRecord>> {
    const rows = await this.sqlClient<
      Array<{
        line_no: number;
        raw_text: string | null;
        merchant_normalized: string | null;
      }>
    >`
      SELECT rli.line_no, rli.raw_text, r.merchant_normalized
      FROM receipt_line_items rli
      INNER JOIN receipts r
        ON r.id = rli.receipt_id AND r.budget_id = rli.budget_id
      INNER JOIN budget_access ba ON ba.budget_id = rli.budget_id
      WHERE rli.receipt_id = ${receiptId}::uuid
        AND rli.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY rli.line_no
    `;
    const lines: PairableLine[] = rows.map((row) => ({
      lineNo: Number(row.line_no),
      rawText: row.raw_text,
    }));
    const paired = await this.findPairedProducts(
      pgUserId,
      budgetId,
      lines,
      rows[0]?.merchant_normalized ?? null,
    );
    return pairedProductsByLine(paired, lines);
  }

  /**
   * The trade item each printed LABEL among these lines resolves to, at this
   * merchant, for this caller (R4; photo-first capture B.2).
   *
   * One indexed statement for both owners, the person's first, over the labels
   * the lines print. This is the read the receipt line view feeds its display
   * resolver from (the paired record's name is the resolver's third layer, P5)
   * and the read `findPairedProductsForReceipt` answers a whole receipt with,
   * so a label resolves one way wherever it is asked. A merchant that did not
   * parse, or lines that yield no usable label, short-circuit without a query.
   */
  async findPairedProducts(
    pgUserId: string,
    budgetId: string,
    lines: readonly PairingKeySource[],
    merchant: string | null,
  ): Promise<ReadonlyMap<string, ReceiptProductRecord>> {
    const query = productPairingQuery(lines, merchant);
    if (query.merchant === null) return new Map();

    // BOTH OWNERS IN ONE STATEMENT, THE PERSON'S FIRST. `DISTINCT ON` keeps one
    // row per label and the ordering decides which: `owner_user_id IS NULL` is
    // false on the person's row and true on the budget's, and false sorts
    // first, so a label held by both resolves to the person's trade item (R2).
    // Doing it here rather than in the caller is deliberate - a precedence rule
    // spread over two maps is one a later reader merges the wrong way round.
    //
    // The person's arm needs no `budget_access` term of its own: it selects the
    // authenticated user's OWN rows, and the whole statement is already gated
    // on their membership of this budget, which is also what produced the
    // labels being asked about.
    const paired = await this.sqlClient<PairedProductRecordRow[]>`
      SELECT DISTINCT ON (p.abbreviation)
             p.merchant_normalized, p.abbreviation,
             rec.id, rec.owner_user_id, rec.gtin, rec.gtin_provenance,
             rec.name, rec.name_provenance,
             rec.size_quantity, rec.size_unit, rec.pack_count,
             rec.size_provenance,
             rec.photo_object_path, rec.photo_provenance, rec.updated_at
      FROM receipt_product_pairings p
      INNER JOIN receipt_product_records rec
        ON rec.gtin = p.gtin
       AND rec.owner_user_id IS NOT DISTINCT FROM p.owner_user_id
       AND rec.owner_budget_id IS NOT DISTINCT FROM p.owner_budget_id
      WHERE p.merchant_normalized = ${query.merchant}
        AND p.abbreviation = ANY(${query.labels}::text[])
        AND (
          p.owner_user_id = ${pgUserId}::uuid
          OR p.owner_budget_id = ${budgetId}::uuid
        )
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
        )
      ORDER BY p.abbreviation, (p.owner_user_id IS NULL)
    `;
    const indexed: PairedProductRow[] = paired.map((row) => ({
      merchant: row.merchant_normalized,
      abbreviation: row.abbreviation,
      record: toApiFormat(row),
    }));
    return indexPairedProducts(indexed, query);
  }

  /**
   * The photograph this barcode already has, if any (R13, B6).
   *
   * THIS IS WHAT STOPS A SECOND PHOTO BEING TAKEN OR UPLOADED. The object path
   * is derived from the person and the trade item, so a second purchase could
   * never address a second object anyway; this read is what stops the second
   * purchase spending a shopper's data re-uploading bytes to the address that
   * already holds them, and what lets a household member inherit a photo
   * somebody else in the budget took rather than being asked for one (R11).
   *
   * BOTH OWNERS, THE PERSON'S FIRST, exactly as the pairing read resolves
   * precedence: `owner_user_id IS NULL` is false on the person's row and true
   * on the budget's, and false sorts first, so their own photo wins where both
   * exist. The caller needs to know WHICH answered - a person re-recording
   * their own photograph has not inherited it - so the row reports that rather
   * than leaving it to be guessed from the path.
   *
   * EDIT ACCESS, NOT MERE MEMBERSHIP, is the bar. Unlike the pairing read, the
   * only caller of this is deciding whether to write bytes on behalf of a scan,
   * and a member who may not record a scan must not be told a path they could
   * then upload over. It does NOT authorize the record write that follows: that
   * statement carries its own check, because a permission revoked between the
   * two would otherwise be raced.
   *
   * The key is canonicalized here rather than trusted. `049000028911` and
   * `00049000028911` are one trade item, and a lookup on the unpadded form
   * would miss the stored row and report a photographed package as new.
   */
  async findStoredPhoto(
    pgUserId: string,
    budgetId: string,
    gtin: string,
  ): Promise<StoredProductPhoto | null> {
    const verified = toVerifiedGtin(gtin);
    if (verified === null) return null;

    const [row] = await this.sqlClient<
      [
        | {
            photo_object_path: string;
            photo_provenance: ReceiptPhotoProvenance;
            mine: boolean;
          }
        | undefined,
      ]
    >`
      SELECT rec.photo_object_path, rec.photo_provenance,
             (rec.owner_user_id IS NOT NULL) AS mine
      FROM receipt_product_records rec
      WHERE rec.gtin = ${verified}
        AND rec.photo_object_path IS NOT NULL
        AND (
          rec.owner_user_id = ${pgUserId}::uuid
          OR rec.owner_budget_id = ${budgetId}::uuid
        )
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      ORDER BY (rec.owner_user_id IS NULL)
      LIMIT 1
    `;
    if (!row) return null;
    return {
      path: row.photo_object_path,
      provenance: row.photo_provenance,
      mine: row.mine,
    };
  }

  /**
   * Write one owner's product record.
   *
   * The person's row is written whenever the caller may edit this budget; the
   * budget's row additionally requires the budget to be SHARED (B5), asked and
   * answered by the same statement that writes so the two cannot be raced.
   *
   * A fact only moves when the scan CARRIES it, and it moves with its own
   * provenance. `gtin_provenance` is the exception and is always taken from the
   * scan: it is the origin of the key itself, which is present by definition.
   */
  private async upsertRecord(
    pgUserId: string,
    budgetId: string,
    owner: 'user' | 'budget',
    gtin: string,
    facts: ReceiptProductRecordFacts,
    size: {
      hasSize: boolean;
      quantity: number | null;
      unit: string | null;
      packCount: number | null;
    },
  ): Promise<ProductRecordRow[]> {
    const isUser = owner === 'user';
    const ownerColumn = isUser
      ? this.sqlClient`owner_user_id`
      : this.sqlClient`owner_budget_id`;
    const ownerValue = isUser ? pgUserId : budgetId;
    const conflict = isUser
      ? this.sqlClient`(owner_user_id, gtin)`
      : this.sqlClient`(owner_budget_id, gtin)`;
    // The person's row is not conditional on anything beyond edit access; the
    // budget's exists only where there is somebody else to read it.
    const sharedOnly = isUser
      ? this.sqlClient`TRUE`
      : budgetIsSharedWithOthers(this.sqlClient, budgetId, pgUserId);
    // toctou-ignore: INSERT...SELECT with the atomic EXISTS check embedded
    return this.sqlClient<ProductRecordRow[]>`
      INSERT INTO receipt_product_records
        (${ownerColumn}, gtin, gtin_provenance, name, name_provenance,
         size_quantity, size_unit, pack_count, size_provenance,
         photo_object_path, photo_provenance)
      SELECT ${ownerValue}::uuid, ${gtin}, ${facts.gtinSrc}::receipt_fact_provenance,
             ${facts.nm ?? null}, ${facts.nmSrc ?? null}::receipt_fact_provenance,
             ${size.quantity}, ${size.unit}, ${size.packCount},
             ${size.hasSize ? (facts.sizeSrc ?? null) : null}::receipt_fact_provenance,
             ${facts.photo ?? null}, ${facts.photoSrc ?? null}::receipt_fact_provenance
      WHERE EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
      AND ${sharedOnly}
      ON CONFLICT ${conflict} DO UPDATE SET
        gtin_provenance = EXCLUDED.gtin_provenance,
        name = CASE WHEN EXCLUDED.name IS NOT NULL
          THEN EXCLUDED.name ELSE receipt_product_records.name END,
        name_provenance = CASE WHEN EXCLUDED.name IS NOT NULL
          THEN EXCLUDED.name_provenance
          ELSE receipt_product_records.name_provenance END,
        size_quantity = CASE WHEN EXCLUDED.size_provenance IS NOT NULL
          THEN EXCLUDED.size_quantity
          ELSE receipt_product_records.size_quantity END,
        size_unit = CASE WHEN EXCLUDED.size_provenance IS NOT NULL
          THEN EXCLUDED.size_unit ELSE receipt_product_records.size_unit END,
        pack_count = CASE WHEN EXCLUDED.size_provenance IS NOT NULL
          THEN EXCLUDED.pack_count ELSE receipt_product_records.pack_count END,
        size_provenance = CASE WHEN EXCLUDED.size_provenance IS NOT NULL
          THEN EXCLUDED.size_provenance
          ELSE receipt_product_records.size_provenance END,
        photo_object_path = CASE WHEN EXCLUDED.photo_object_path IS NOT NULL
          THEN EXCLUDED.photo_object_path
          ELSE receipt_product_records.photo_object_path END,
        -- A PHOTOGRAPH'S ORIGIN IS SETTLED THE FIRST TIME A ROW HOLDS IT, and
        -- re-recording the SAME path never rewrites it (C.2, R13). The path is
        -- derived from the person and the trade item, so the same object comes
        -- back on every later scan of that package, carried by whichever row
        -- answered the lookup - and without this branch that would relabel the
        -- row that actually holds it: a member inheriting a budget-owned photo
        -- sends remembered, and would stamp remembered over the camera_read of
        -- the row belonging to the person who took it. Unlike
        -- the name and the size, which a later scan may legitimately improve, a
        -- photo's value cannot change without its path changing too, so there
        -- is nothing a re-record could be telling us about its origin.
        photo_provenance = CASE
          WHEN EXCLUDED.photo_object_path IS NULL
            THEN receipt_product_records.photo_provenance
          WHEN EXCLUDED.photo_object_path
               IS NOT DISTINCT FROM receipt_product_records.photo_object_path
            THEN receipt_product_records.photo_provenance
          ELSE EXCLUDED.photo_provenance END,
        updated_at = now()
      RETURNING id, owner_user_id, gtin, gtin_provenance, name, name_provenance,
                size_quantity, size_unit, pack_count, size_provenance,
                photo_object_path, photo_provenance, updated_at
    `;
  }

  /**
   * Write one owner's (merchant, abbreviation) to GTIN pairing.
   *
   * A LABEL RESOLVES TO ONE TRADE ITEM PER OWNER, so a later scan on the same
   * label REPLACES the pairing rather than adding a rival to it: the register
   * prints one product under one shorthand, and two answers to one label is a
   * memory that resolves the next receipt arbitrarily.
   *
   * The pairing is written only where the SAME owner already holds the product
   * record, which is what migration 137's foreign key requires. Stating it in
   * the `WHERE` rather than letting the key raise means a budget that is not
   * shared - and therefore has no budget-owned record - simply records no
   * budget-owned pairing, instead of failing the scan.
   */
  private async upsertPairing(
    pgUserId: string,
    budgetId: string,
    owner: 'user' | 'budget',
    merchant: string,
    abbreviation: string,
    gtin: string,
    provenance: ReceiptProductRecordFacts['gtinSrc'],
  ): Promise<void> {
    const isUser = owner === 'user';
    const ownerColumn = isUser
      ? this.sqlClient`owner_user_id`
      : this.sqlClient`owner_budget_id`;
    const ownerValue = isUser ? pgUserId : budgetId;
    const conflict = isUser
      ? this.sqlClient`(owner_user_id, merchant_normalized, abbreviation)`
      : this.sqlClient`(owner_budget_id, merchant_normalized, abbreviation)`;
    const ownerMatch = isUser
      ? this.sqlClient`rec.owner_user_id = ${pgUserId}::uuid`
      : this.sqlClient`rec.owner_budget_id = ${budgetId}::uuid`;
    // toctou-ignore: INSERT...SELECT with the atomic EXISTS check embedded
    await this.sqlClient`
      INSERT INTO receipt_product_pairings
        (${ownerColumn}, merchant_normalized, abbreviation, gtin,
         pairing_provenance)
      SELECT ${ownerValue}::uuid, ${merchant}, ${abbreviation}, ${gtin},
             ${provenance}::receipt_fact_provenance
      WHERE EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
      AND EXISTS (
        SELECT 1 FROM receipt_product_records rec
        WHERE rec.gtin = ${gtin} AND ${ownerMatch}
      )
      ON CONFLICT ${conflict} DO UPDATE SET
        gtin = EXCLUDED.gtin,
        pairing_provenance = EXCLUDED.pairing_provenance,
        updated_at = now()
    `;
  }
}

export function createReceiptProductRecordRepository(
  options?: RepositoryOptions,
): ReceiptProductRecordRepository {
  return new ReceiptProductRecordRepository(options);
}
