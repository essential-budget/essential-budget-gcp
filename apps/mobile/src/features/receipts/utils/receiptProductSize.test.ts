/**
 * receiptProductSize: how a record's package size reads on screen (C.1, D13/D14).
 *
 * The rule under test is the label rule: a stored unit token is shown by the
 * human label the shared vocabulary gives it (`floz` reads "fl oz"), never by
 * the token, and a size the record does not hold produces no text at all.
 */

import { describe, expect, it } from 'vitest';
import {
  productMeasureLabel,
  productPackLabel,
  productSizeSummary,
} from './receiptProductSize';

describe('productMeasureLabel', () => {
  it('shows the unit by its human label, never by the stored token (D14)', () => {
    expect(productMeasureLabel({ sizeQuantity: 12, sizeUnit: 'floz' })).toBe(
      '12 fl oz',
    );
    expect(productMeasureLabel({ sizeQuantity: 1, sizeUnit: 'l' })).toBe('1 L');
    expect(productMeasureLabel({ sizeQuantity: 8, sizeUnit: 'oz' })).toBe(
      '8 oz',
    );
  });

  it('shows a token the vocabulary does not know as stored, rather than dropping the size', () => {
    expect(productMeasureLabel({ sizeQuantity: 3, sizeUnit: 'bunch' })).toBe(
      '3 bunch',
    );
  });

  it('is null unless BOTH the quantity and the unit are held', () => {
    expect(productMeasureLabel({})).toBeNull();
    expect(productMeasureLabel({ sizeQuantity: 8 })).toBeNull();
    expect(productMeasureLabel({ sizeUnit: 'oz' })).toBeNull();
    expect(
      productMeasureLabel({ sizeQuantity: null, sizeUnit: 'oz' }),
    ).toBeNull();
    expect(productMeasureLabel({ sizeQuantity: 8, sizeUnit: null })).toBeNull();
  });
});

describe('productPackLabel', () => {
  it('reads the pack count as "N pack"', () => {
    expect(productPackLabel({ packCount: 6 })).toBe('6 pack');
  });

  it('is null when the record holds no pack count', () => {
    expect(productPackLabel({})).toBeNull();
    expect(productPackLabel({ packCount: null })).toBeNull();
  });
});

describe('productSizeSummary', () => {
  it('joins the measure and the pack count into one phrase for a row', () => {
    expect(
      productSizeSummary({ sizeQuantity: 12, sizeUnit: 'floz', packCount: 12 }),
    ).toBe('12 fl oz · 12 pack');
  });

  it('shows either half alone', () => {
    expect(productSizeSummary({ sizeQuantity: 8, sizeUnit: 'oz' })).toBe(
      '8 oz',
    );
    expect(productSizeSummary({ packCount: 6 })).toBe('6 pack');
  });

  it('is null when the record holds no size at all, so a row renders no empty text', () => {
    expect(productSizeSummary({})).toBeNull();
    expect(
      productSizeSummary({
        sizeQuantity: null,
        sizeUnit: null,
        packCount: null,
      }),
    ).toBeNull();
  });
});
