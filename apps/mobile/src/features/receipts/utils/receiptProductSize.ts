/**
 * How a product record's package size reads on screen (photo-first capture
 * C.1, D13/D14).
 *
 * The record stores the size as a triple - a measure (`sizeQuantity` with a
 * canonical `sizeUnit` token) and a `packCount` - and two surfaces show it: the
 * read-mode row's second line, as one compact phrase, and the item details
 * dialog, as a Size row and a Pack row of their own. Both read the triple
 * through here so the two never spell it differently.
 *
 * THE UNIT IS SHOWN BY ITS HUMAN LABEL, never by its stored token: the token
 * for fluid ounces is `floz`, and a person reads "fl oz" (D14; the app's
 * no-cryptic-abbreviations rule). The label comes from the shared unit
 * vocabulary (`normalizeReceiptUnit`), the same source the confirm step's unit
 * picker reads, so a unit added there is labelled here without a second edit.
 * A token the vocabulary does not know is shown as stored rather than dropped:
 * a size a person can read oddly beats a size that vanished.
 */

import { normalizeReceiptUnit } from '@my-eb-app/shared';

/** The size fields a product record carries; every one may be unknown. */
export interface ProductSizeFacts {
  sizeQuantity?: number | null;
  sizeUnit?: string | null;
  packCount?: number | null;
}

/** The measure as one phrase ("8 fl oz"), null when the record holds none. */
export function productMeasureLabel(size: ProductSizeFacts): string | null {
  const { sizeQuantity, sizeUnit } = size;
  if (typeof sizeQuantity !== 'number' || !sizeUnit) return null;
  const unit = normalizeReceiptUnit(sizeUnit)?.label ?? sizeUnit;
  return `${sizeQuantity} ${unit}`;
}

/** The pack count as one phrase ("6 pack"), null when the record holds none. */
export function productPackLabel(size: ProductSizeFacts): string | null {
  const { packCount } = size;
  return typeof packCount === 'number' ? `${packCount} pack` : null;
}

/**
 * The whole size as one compact phrase for a row's second line
 * ("8 fl oz · 6 pack", or either half alone), null when the record holds no
 * size at all so a row with nothing to say renders no empty text node.
 */
export function productSizeSummary(size: ProductSizeFacts): string | null {
  const parts = [productMeasureLabel(size), productPackLabel(size)].filter(
    (part): part is string => part !== null,
  );
  return parts.length > 0 ? parts.join(' · ') : null;
}
