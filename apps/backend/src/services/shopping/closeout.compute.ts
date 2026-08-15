/**
 * Pure receipt close-out matching (shopping-list + recipes plan, section 7.2,
 * Phase 3). Separated from the DB orchestration (closeout.service.ts) so the
 * matching rules are unit-testable without a database.
 *
 * Match each receipt product line to AT MOST ONE open list item, and each open
 * item to at most one line. Two passes, high-confidence only (a wrong auto-check
 * is worse than a missed one):
 *   1. product_canonical within the same taxonomy_version (the same key that
 *      powers pricing + community);
 *   2. exact normalized-name equality for whatever is still unmatched.
 * Anything ambiguous or low-confidence is left for the user.
 *
 * Both names in pass 2 are the user's own words: the caller resolves each
 * line's DISPLAY name through the budget's product name memory before handing
 * it over (I.5, I9, D-078), and an item's `nm` is what the user typed onto the
 * list. Matching stays pure here - this module is handed names and compares
 * them, and has no opinion on where either came from.
 */

/** Conservative name normalization for the high-confidence name pass. */
export function normalizeForMatch(s: string | null | undefined): string | null {
  if (!s) return null;
  const t = s
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t || null;
}

export interface CloseoutLine {
  /** product_canonical, or null for an unkeyed line. */
  prod: string | null;
  taxonomyVer: number;
  /**
   * The line's DISPLAY name, for the second-pass name match: the budget's own
   * word on the product where it has one, else the stored `name_normalized`
   * (I.5, I9, D-078). Never the raw column: a user who has corrected a product
   * has told the app what that product is called, and the list item they typed
   * is in the same terms.
   */
  name: string | null;
  /** the matched item's actual unit price, cents (effective price of the line). */
  effPrice: number;
}

export interface CloseoutItem {
  id: string;
  prod: string | null;
  taxonomyVer: number;
  nm: string;
}

export interface CloseoutMatch {
  itemId: string;
  actualUnitPrice: number;
}

/**
 * Returns one match per matched (line, item) pair. Pure + order-stable: lines
 * are consumed in order, each claiming the first still-unmatched item.
 */
export function matchReceiptLinesToItems(
  lines: CloseoutLine[],
  items: CloseoutItem[],
): CloseoutMatch[] {
  const usedItems = new Set<string>();
  const matches: CloseoutMatch[] = [];
  const remaining: CloseoutLine[] = [];

  // Pass 1: canonical within taxonomy_version.
  for (const line of lines) {
    if (!line.prod) {
      remaining.push(line);
      continue;
    }
    const hit = items.find(
      (it) =>
        !usedItems.has(it.id) &&
        it.prod === line.prod &&
        it.taxonomyVer === line.taxonomyVer,
    );
    if (hit) {
      usedItems.add(hit.id);
      matches.push({ itemId: hit.id, actualUnitPrice: line.effPrice });
    } else {
      remaining.push(line);
    }
  }

  // Pass 2: exact normalized name for whatever is left.
  for (const line of remaining) {
    const ln = normalizeForMatch(line.name);
    if (!ln) continue;
    const hit = items.find(
      (it) => !usedItems.has(it.id) && normalizeForMatch(it.nm) === ln,
    );
    if (hit) {
      usedItems.add(hit.id);
      matches.push({ itemId: hit.id, actualUnitPrice: line.effPrice });
    }
  }

  return matches;
}
