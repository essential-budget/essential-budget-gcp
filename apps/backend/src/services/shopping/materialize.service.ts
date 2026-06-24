/**
 * Source -> item-set-group mappers for the "materialize onto a list" primitive
 * (shopping-list + recipes plan, section 5; D16). A recipe and a past receipt
 * are both item sets; these pure functions turn each into an `ItemSetGroup` that
 * `materializeIntoList` (item-set.service) then scales + merges by canonical.
 *
 * Pure and DB-free, so they are unit-tested directly: the recipe mapper carries
 * the servings `scale`; the receipt mapper drops discount / non-product lines
 * (tax + tip are receipt-level, never line items) and never scales (receipt
 * quantities are the actual amounts bought, D16).
 */

import type {
  RecipeIngredient,
  ReceiptLineItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { ItemSetGroup } from './item-set.service';

/** A recipe's ingredients as a servings-scaled item-set group. */
export function recipeIngredientsToGroup(
  ingredients: RecipeIngredient[],
  scale: number,
): ItemSetGroup {
  return {
    scale: scale > 0 ? scale : 1,
    entries: ingredients.map((i) => ({
      prod: i.prod,
      nm: i.nm,
      raw: i.raw,
      brand: i.brand,
      qty: i.qty,
      unit: i.unit,
      catHint: i.catHint,
      note: i.note,
    })),
  };
}

/**
 * A past receipt's PRODUCT line items as an unscaled item-set group (D16).
 * Discount lines are excluded (tax/tip are receipt-level totals, not lines), and
 * quantities are used as-is. A line with no normalized name falls back to its
 * raw printed text.
 */
export function receiptLinesToGroup(lines: ReceiptLineItem[]): ItemSetGroup {
  return {
    scale: 1, // receipt quantities are actual; never scaled (D16)
    entries: lines
      .filter((l) => !l.disc)
      .map((l) => ({
        prod: l.prod,
        nm: l.nm ?? l.raw,
        raw: l.raw,
        brand: l.brand,
        qty: l.qty ?? 1,
        unit: l.unit,
        catHint: l.catHint,
      })),
  };
}
