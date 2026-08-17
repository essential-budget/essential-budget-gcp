/**
 * The budget's own product names, resolved on the way OUT of the database
 * (receipt identity layer I.5, decision I9).
 *
 * WHY THIS EXISTS. A correction is recorded per budget against the printed
 * product code or the merchant plus the printed label (`receipt-name-memory.ts`),
 * and until I.5 it only reached the NEXT scan. So a user who fixed
 * `GW ORG LS BLK BNS` once still met the misread name on every receipt already
 * filed, in the line-items card, in the reports, in the tax report and in a
 * price-low push. Decision I9 settles that: the memory holds the budget's latest
 * word on a product by construction, so it always wins on a DISPLAY path, and
 * correcting a product changes how it reads everywhere it is shown
 * (strategy 6.3, "always re-derive product identity").
 *
 * NOTHING STORED MOVES. The resolution happens at read time and touches the NAME
 * alone. `receipt_line_items` is not rewritten, no money column is re-derived,
 * and no transaction changes: the reports group on `product_canonical` and price
 * from quantity/unit/price, so a corrected label cannot move a total, a rate or a
 * basis - it only makes the label converge on the name the user chose.
 *
 * WHY IT IS A SEPARATE MODULE FROM THE MEMORY. The per-scan paths resolve ONE
 * receipt, so they read the memory by key and scope the label arm to that
 * receipt's merchant. A report spans many receipts and therefore many merchants,
 * and the label key is (merchant, label), so it needs the memory indexed BY
 * merchant. That is the only difference: the actual resolution - code first, then
 * this receipt's merchant plus the printed label - is `rememberedNameFor` in the
 * memory module, asked here through `displayNameFor`, so a display name and the
 * name the next scan would apply cannot be derived two different ways.
 *
 * WHAT A DISPLAY PATH IS, AND WHAT IT IS NOT. Re-derive where a person reads a
 * product name: the line read, the reports, the tax report and the price-low
 * push. Do NOT re-derive on a RECORD path - the before-image inside
 * `replaceLineItems` (a derived before against a stored after would read a save
 * that changed nothing as a rename) or a backup export (a record of what was
 * stored, not of how it currently displays).
 *
 * AND WHERE A DISPLAY PATH FEEDS AN EDITOR, THE WRITE INVERTS IT. The
 * line-items card renders resolved names and sends every line back on save, so
 * the save's payload is in display terms even though its before-image is not.
 * `withoutDisplayNameEcho` undoes the resolution once at the write boundary
 * (`receipt-name-memory.ts`), so a line the user never touched cannot be read as
 * a rename in the other direction either.
 */

import type postgres from 'postgres';
import {
  displayNameFor,
  NO_PAIRED_NAMES,
  type NameableLine,
  type RememberedNameRow,
  type RememberedNames,
} from './receipt-name-memory';

type Sql = postgres.Sql | postgres.TransactionSql;

/** No labels remembered for a merchant this budget has never corrected at. */
const NO_LABELS: ReadonlyMap<string, string> = new Map();

/**
 * What one budget remembers, across the MANY merchants a report spans.
 *
 * The two indexes are shaped by what each key MEANS (I1). A printed code names
 * the same product at every store, so the code index is budget-wide. A printed
 * label means something only at the register that printed it (I7, D-075), so the
 * label index is nested under the merchant that recorded it - which makes the
 * merchant half of that key structural here rather than a comparison a caller
 * has to remember to make.
 */
export interface RememberedNamesByMerchant {
  /** Printed product code -> the name this budget last gave that product. */
  byCode: ReadonlyMap<string, string>;
  /** Normalized merchant -> its printed labels -> the same. */
  byMerchant: ReadonlyMap<string, ReadonlyMap<string, string>>;
}

/** A budget that has never corrected a product name. */
export const NO_REMEMBERED_NAMES_BY_MERCHANT: RememberedNamesByMerchant = {
  byCode: new Map(),
  byMerchant: new Map(),
};

/**
 * The rows a whole-budget read returned, indexed by both keys.
 *
 * Pure. A row is indexed under each key it actually carries: a row holding only
 * a code has no label to file, and a label with no merchant is half of a
 * two-part key and can look nothing up (I5).
 *
 * There is no "asked keys" filter here, and none is needed: unlike the per-scan
 * read this index is not assembled from two differently-scoped SQL arms, and a
 * lookup is always by the key the LINE itself derives, so a row can only ever
 * answer for a code the line printed or a label the line printed at the merchant
 * that recorded it.
 */
export function indexRememberedNamesByMerchant(
  rows: readonly RememberedNameRow[],
): RememberedNamesByMerchant {
  const byCode = new Map<string, string>();
  const byMerchant = new Map<string, Map<string, string>>();
  for (const row of rows) {
    if (row.upc !== null) byCode.set(row.upc, row.name);
    if (row.abbreviation !== null && row.merchant !== null) {
      const labels = byMerchant.get(row.merchant) ?? new Map<string, string>();
      labels.set(row.abbreviation, row.name);
      byMerchant.set(row.merchant, labels);
    }
  }
  return { byCode, byMerchant };
}

/**
 * The one-merchant view of this memory: the two layers a per-scan read
 * produces from the memory, so the same resolver reads either.
 *
 * A receipt whose merchant did not parse gets NO label arm (I5): without a
 * merchant every store would share one namespace of abbreviations. Its coded
 * lines still resolve, because a code needs no merchant.
 *
 * NO PAIRING LAYER HERE. The paired record's name (photo-first capture B.2,
 * P5) is resolved by the receipt line read, which holds the receipt's labels
 * and merchant and asks the pairing table once per receipt; a whole-budget
 * report has no per-receipt pairing read to draw on, so its view is typed >
 * parse. Logged as a defect candidate (a scanned name shows on the receipt's
 * rows and not yet in the reports) rather than widened here without a
 * bounded read.
 */
export function rememberedNamesAt(
  index: RememberedNamesByMerchant,
  merchant: string | null,
): RememberedNames {
  return {
    byCode: index.byCode,
    byLabel:
      merchant === null
        ? NO_LABELS
        : (index.byMerchant.get(merchant) ?? NO_LABELS),
    byPairing: NO_PAIRED_NAMES,
  };
}

/** Resolves the name to display for a line, given the merchant that printed it. */
export type DisplayNameResolver = (
  merchant: string | null,
  line: NameableLine,
) => string | null;

/**
 * A resolver over a whole budget's memory, for a caller holding lines from many
 * receipts.
 *
 * The per-merchant view is built once per merchant rather than once per line: a
 * report reads up to 50,000 lines and a budget shops at a handful of stores.
 * Resolution itself is `displayNameFor`, so the precedence (code first, then this
 * receipt's merchant plus the printed label) exists in ONE place and a report's
 * label cannot disagree with what the line-items card shows.
 */
export function displayNameResolver(
  index: RememberedNamesByMerchant,
): DisplayNameResolver {
  const views = new Map<string | null, RememberedNames>();
  return (merchant, line) => {
    let view = views.get(merchant);
    if (view === undefined) {
      view = rememberedNamesAt(index, merchant);
      views.set(merchant, view);
    }
    return displayNameFor(view, line);
  };
}

/**
 * Everything this budget remembers, in one query.
 *
 * Deliberately NOT key-bound, unlike the per-scan read. A report spans many
 * receipts at many merchants, so a key-bound read would bind tens of thousands
 * of derived labels into one statement to answer the same question; the whole
 * memory is one row per product this budget has ever corrected, which is a human
 * quantity. The tax report reads it ONCE for the year rather than once per
 * receipt in its loop.
 *
 * BOTH OWNERS, AND THE PERSON'S ANSWER WINS (R2, decisions B4/B5). A correction
 * writes the person's row and, inside a shared budget, the budget's as well, so
 * this read has to ask for both or a report would show the household's name
 * where the line-items card shows yours - one product reading two ways, which
 * is the whole defect this module exists to prevent.
 *
 * THE PRECEDENCE IS RESOLVED IN SQL, PER KEY, AND EACH ARM RETURNS ONLY THE KEY
 * IT RESOLVED. `DISTINCT ON` picks one row per code and one per (merchant,
 * label), the person's first; nulling the other key on each arm is what keeps
 * the two independent, because a stored row carries both and a budget-owned row
 * pulled in by its CODE would otherwise file its LABEL over the person's. The
 * alternative - ordering the rows and letting the index's last write win - puts
 * the rule in an `ORDER BY` that nothing downstream mentions.
 *
 * The person's arm needs no `budget_access` term of its own: it selects the
 * authenticated user's OWN rows, and the whole statement is already gated on
 * their accepted membership of the budget being reported on. Names only: there
 * is nothing else in the table to return (D3). A caller whose access has lapsed
 * gets nothing back and every line keeps its stored name.
 */
export async function fetchRememberedNamesByMerchant(
  pgUserId: string,
  budgetId: string,
  sql: Sql,
): Promise<RememberedNamesByMerchant> {
  const rows = await sql<RememberedNameRow[]>`
    WITH visible AS (
      SELECT rpn.upc, rpn.merchant_normalized AS merchant,
             rpn.abbreviation, rpn.name,
             (rpn.owner_user_id IS NOT NULL) AS mine
      FROM receipt_product_names rpn
      WHERE (
          rpn.owner_user_id = ${pgUserId}::uuid
          OR rpn.owner_budget_id = ${budgetId}::uuid
        )
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
        )
    )
    (
      SELECT DISTINCT ON (upc)
             upc, NULL::text AS merchant, NULL::text AS abbreviation, name
      FROM visible WHERE upc IS NOT NULL
      ORDER BY upc, mine DESC
    )
    UNION ALL
    (
      SELECT DISTINCT ON (merchant, abbreviation)
             NULL::text AS upc, merchant, abbreviation, name
      FROM visible WHERE abbreviation IS NOT NULL AND merchant IS NOT NULL
      ORDER BY merchant, abbreviation, mine DESC
    )
  `;
  return indexRememberedNamesByMerchant(rows);
}
