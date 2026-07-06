import { describe, it, expect } from 'vitest';
import { deepEqual, reconcileById } from './entityReconcile';

interface Row {
  id: string;
  nm: string;
  n?: number;
}

describe('deepEqual', () => {
  it('treats identical primitives as equal', () => {
    expect(deepEqual(1, 1)).toBe(true);
    expect(deepEqual('a', 'a')).toBe(true);
    expect(deepEqual(true, true)).toBe(true);
    expect(deepEqual(null, null)).toBe(true);
    expect(deepEqual(undefined, undefined)).toBe(true);
  });

  it('distinguishes different primitives and null/undefined', () => {
    expect(deepEqual(1, 2)).toBe(false);
    expect(deepEqual('a', 'b')).toBe(false);
    expect(deepEqual(null, undefined)).toBe(false);
    expect(deepEqual(0, null)).toBe(false);
    expect(deepEqual(1, '1')).toBe(false);
  });

  it('compares Dates by time, not reference', () => {
    expect(deepEqual(new Date(1000), new Date(1000))).toBe(true);
    expect(deepEqual(new Date(1000), new Date(2000))).toBe(false);
    // A Date vs a non-Date of the same "value" is not equal
    expect(deepEqual(new Date(1000), 1000)).toBe(false);
    expect(deepEqual(new Date(1000), '1970-01-01')).toBe(false);
  });

  it('compares arrays element-wise', () => {
    expect(deepEqual([1, 2, 3], [1, 2, 3])).toBe(true);
    expect(deepEqual([1, 2], [1, 2, 3])).toBe(false);
    expect(deepEqual([1, 2, 3], [1, 3, 2])).toBe(false); // order matters
    expect(deepEqual([], [])).toBe(true);
  });

  it('does not treat an array as equal to a plain object', () => {
    expect(deepEqual([], {})).toBe(false);
    expect(deepEqual({ 0: 'a', length: 1 }, ['a'])).toBe(false);
  });

  it('compares plain objects by keys and values', () => {
    expect(deepEqual({ a: 1, b: 2 }, { a: 1, b: 2 })).toBe(true);
    expect(deepEqual({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true); // key order irrelevant
    expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(deepEqual({ a: 1, b: 2 }, { a: 1 })).toBe(false);
    expect(deepEqual({ a: 1 }, { a: 2 })).toBe(false);
  });

  it('recurses through nested structures (entity-shaped)', () => {
    const a = {
      id: 'i1',
      nm: 'Rent',
      sch: [{ id: 's1', res: [1, 2], on: new Date(5000) }],
    };
    const b = {
      id: 'i1',
      nm: 'Rent',
      sch: [{ id: 's1', res: [1, 2], on: new Date(5000) }],
    };
    expect(deepEqual(a, b)).toBe(true);

    // a nested date differs
    const c = {
      ...b,
      sch: [{ id: 's1', res: [1, 2], on: new Date(6000) }],
    };
    expect(deepEqual(a, c)).toBe(false);

    // a nested number array differs
    const d = {
      ...b,
      sch: [{ id: 's1', res: [1, 2, 3], on: new Date(5000) }],
    };
    expect(deepEqual(a, d)).toBe(false);
  });

  it('handles null vs array/object', () => {
    expect(deepEqual(null, [])).toBe(false);
    expect(deepEqual([], null)).toBe(false);
    expect(deepEqual(null, { a: 1 })).toBe(false);
  });
});

describe('reconcileById', () => {
  it('returns the SAME prev array reference when fully equal in order', () => {
    const prev: Row[] = [
      { id: 'a', nm: 'A' },
      { id: 'b', nm: 'B' },
    ];
    // next: fresh array + fresh objects, identical content and order.
    const next: Row[] = [
      { id: 'a', nm: 'A' },
      { id: 'b', nm: 'B' },
    ];
    expect(reconcileById(prev, next)).toBe(prev);
  });

  it('reuses unchanged row refs and takes the new ref only for the changed row', () => {
    const a = { id: 'a', nm: 'A' };
    const b = { id: 'b', nm: 'B' };
    const prev: Row[] = [a, b];

    const aFresh = { id: 'a', nm: 'A' }; // deep-equal to a, different ref
    const bChanged = { id: 'b', nm: 'B (renamed)' };
    const result = reconcileById(prev, [aFresh, bChanged]);

    expect(result).not.toBe(prev); // changed -> new array
    expect(result![0]).toBe(a); // unchanged row keeps stored ref
    expect(result![1]).toBe(bChanged); // changed row gets the new ref
  });

  it('treats a reorder as a change but still reuses element refs', () => {
    const a = { id: 'a', nm: 'A' };
    const b = { id: 'b', nm: 'B' };
    const prev: Row[] = [a, b];

    const result = reconcileById(prev, [
      { id: 'b', nm: 'B' },
      { id: 'a', nm: 'A' },
    ]);

    expect(result).not.toBe(prev); // order changed -> new array
    expect(result![0]).toBe(b); // reused, now first
    expect(result![1]).toBe(a);
  });

  it('handles additions (new ref) and removals', () => {
    const a = { id: 'a', nm: 'A' };
    const b = { id: 'b', nm: 'B' };
    const prev: Row[] = [a, b];

    // add c, keep a, drop b
    const c = { id: 'c', nm: 'C' };
    const result = reconcileById(prev, [{ id: 'a', nm: 'A' }, c]);

    expect(result).toHaveLength(2);
    expect(result![0]).toBe(a); // kept ref
    expect(result![1]).toBe(c); // added row is the incoming ref
    expect(result!.some((r) => r.id === 'b')).toBe(false); // removed
  });

  it('passes through null on either side', () => {
    expect(reconcileById(null, null)).toBeNull();
    const next: Row[] = [{ id: 'a', nm: 'A' }];
    expect(reconcileById(null, next)).toBe(next); // no prev refs to reuse
    expect(reconcileById([{ id: 'a', nm: 'A' }], null)).toBeNull();
  });

  it('does not treat same content at a different length as identical', () => {
    const a = { id: 'a', nm: 'A' };
    const prev: Row[] = [a];
    const result = reconcileById(prev, [
      { id: 'a', nm: 'A' },
      { id: 'b', nm: 'B' },
    ]);
    expect(result).not.toBe(prev);
    expect(result![0]).toBe(a);
  });
});
