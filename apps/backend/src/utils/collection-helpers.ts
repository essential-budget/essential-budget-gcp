/**
 * Collection helper utilities for common array/map operations.
 * Eliminates duplicate Map-building loops in repositories.
 */

/**
 * Group items by a key extracted from each item.
 * Creates a Map where each key maps to an array of items with that key.
 *
 * @example
 * const items = [{ userId: 'a', name: 'x' }, { userId: 'a', name: 'y' }, { userId: 'b', name: 'z' }];
 * const grouped = groupBy(items, item => item.userId);
 * // Map { 'a' => [{userId:'a',name:'x'}, {userId:'a',name:'y'}], 'b' => [{userId:'b',name:'z'}] }
 */
export function groupBy<T, K extends string | number>(
  items: T[],
  keyFn: (item: T) => K,
): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const item of items) {
    const key = keyFn(item);
    const existing = map.get(key);
    if (existing) {
      existing.push(item);
    } else {
      map.set(key, [item]);
    }
  }
  return map;
}

/**
 * Build a map from items with key and value extraction.
 * Creates a Map where each key maps to an array of extracted values.
 *
 * @example
 * const items = [{ userId: 'a', name: 'x' }, { userId: 'a', name: 'y' }];
 * const names = mapBy(items, item => item.userId, item => item.name);
 * // Map { 'a' => ['x', 'y'] }
 */
export function mapBy<T, K extends string | number, V>(
  items: T[],
  keyFn: (item: T) => K,
  valueFn: (item: T) => V,
): Map<K, V[]> {
  const map = new Map<K, V[]>();
  for (const item of items) {
    const key = keyFn(item);
    const value = valueFn(item);
    const existing = map.get(key);
    if (existing) {
      existing.push(value);
    } else {
      map.set(key, [value]);
    }
  }
  return map;
}

/**
 * Create a simple key-value map from items (single value per key, last wins).
 *
 * @example
 * const items = [{ id: 'a', name: 'x' }, { id: 'b', name: 'y' }];
 * const byId = indexBy(items, item => item.id);
 * // Map { 'a' => {id:'a',name:'x'}, 'b' => {id:'b',name:'y'} }
 */
export function indexBy<T, K extends string | number>(
  items: T[],
  keyFn: (item: T) => K,
): Map<K, T> {
  const map = new Map<K, T>();
  for (const item of items) {
    map.set(keyFn(item), item);
  }
  return map;
}
