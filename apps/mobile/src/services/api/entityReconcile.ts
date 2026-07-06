/**
 * Reconciliation helpers for the entity state store.
 *
 * A full budget refetch feeds the store brand-new arrays of brand-new server
 * object identities every time, so even a refetch of unchanged data used to
 * re-emit every slice and force every subscriber (and every D3 chart) to
 * re-render. These helpers let the store emit only when content actually
 * changed.
 *
 * {@link deepEqual} skips the emit entirely when the incoming slice equals the
 * current one. {@link reconcileById} additionally preserves the existing object
 * reference for each unchanged row when the slice DID change, so a partial
 * change re-renders only the changed rows (and React.memo / keyed D3 joins hold
 * for the rest).
 */

/**
 * Structural deep equality tuned for entity data: primitives, `Date`
 * (compared by time), arrays, and plain objects. Short-circuits on the first
 * difference. Not a general-purpose deep-equal (no Map/Set/RegExp/cyclic
 * handling) because entity slices never contain those.
 *
 * Bias: when in doubt it returns false (treat as changed), so the worst case
 * is a redundant emit, never a suppressed real change.
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) {
    return a === b;
  }

  const typeA = typeof a;
  if (typeA !== typeof b) return false;
  // Primitives were already settled by `===` above (NaN counts as changed,
  // which is fine: entity numbers are integer cents, never NaN).
  if (typeA !== 'object') return false;

  const aIsDate = a instanceof Date;
  const bIsDate = b instanceof Date;
  if (aIsDate || bIsDate) {
    return aIsDate && bIsDate && a.getTime() === b.getTime();
  }

  const aIsArr = Array.isArray(a);
  const bIsArr = Array.isArray(b);
  if (aIsArr !== bIsArr) return false;
  if (aIsArr) {
    const arrA = a as unknown[];
    const arrB = b as unknown[];
    if (arrA.length !== arrB.length) return false;
    for (let i = 0; i < arrA.length; i++) {
      if (!deepEqual(arrA[i], arrB[i])) return false;
    }
    return true;
  }

  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, key)) return false;
    if (!deepEqual(objA[key], objB[key])) return false;
  }
  return true;
}

/**
 * Reconcile an incoming entity array against the current one, reusing the
 * existing object reference for every row whose content is unchanged (matched
 * by `id`, compared with {@link deepEqual}). Added/changed rows keep their new
 * (incoming) reference; removed rows drop out; order follows `next`.
 *
 * Returns the SAME array reference as `prev` when the result is element-wise
 * identical to `prev` (same refs, same order), so a caller can `=== prev` to
 * decide whether to emit at all. This subsumes the skip-if-equal check.
 *
 * Referential stability matters most on the refetch path: server data arrives
 * as fresh object identities (ISO strings normalized to new Dates), so without
 * this every row would look changed and remount even when nothing changed.
 */
export function reconcileById<T extends { id: string }>(
  prev: readonly T[] | null,
  next: readonly T[] | null,
): T[] | null {
  if (prev === next) return prev as T[] | null;
  if (prev === null || next === null) return next as T[] | null;

  const prevById = new Map<string, T>();
  for (const row of prev) prevById.set(row.id, row);

  // Optimistic: assume identical until proven otherwise (lengths, refs, order).
  let identicalToPrev = prev.length === next.length;
  const result: T[] = new Array(next.length);

  for (let i = 0; i < next.length; i++) {
    const incoming = next[i];
    const existing = prevById.get(incoming.id);
    if (existing !== undefined && deepEqual(existing, incoming)) {
      result[i] = existing; // reuse the stored reference
      // Still identical only if this row is also in the same position.
      if (identicalToPrev && prev[i] !== existing) identicalToPrev = false;
    } else {
      result[i] = incoming; // added or changed -> new reference
      identicalToPrev = false;
    }
  }

  return identicalToPrev ? (prev as T[]) : result;
}
