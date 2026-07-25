import { describe, it, expect } from 'vitest';
import { PRODUCT_TAXONOMY } from './product-taxonomy';
import {
  RECEIPT_DEPARTMENTS,
  departmentOf,
  departmentLabel,
  receiptDepartmentMembership,
} from './product-departments';

describe('product departments', () => {
  it('covers every taxonomy product exactly once', () => {
    const membership = receiptDepartmentMembership();
    const missing = PRODUCT_TAXONOMY.filter((p) => !membership.has(p));
    expect(missing).toEqual([]);
    const extra = [...membership.keys()].filter(
      (p) => !PRODUCT_TAXONOMY.includes(p),
    );
    expect(extra).toEqual([]);
  });

  it('every mapped department exists in the display list', () => {
    const ids = new Set(RECEIPT_DEPARTMENTS.map((d) => d.id));
    for (const dept of receiptDepartmentMembership().values()) {
      expect(ids.has(dept)).toBe(true);
    }
  });

  it('unknown and null products land in other, never dropped', () => {
    expect(departmentOf('milk')).toBe('dairy-eggs');
    expect(departmentOf('not-a-product')).toBe('other');
    expect(departmentOf(null)).toBe('other');
  });

  it('labels resolve with a safe fallback', () => {
    expect(departmentLabel('produce')).toBe('Produce');
    expect(departmentLabel('nope')).toBe('Everything else');
  });
});
