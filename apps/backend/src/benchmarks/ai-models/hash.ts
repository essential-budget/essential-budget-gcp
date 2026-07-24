import { createHash } from 'node:crypto';

export function stableJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(stableJsonStringify).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(
      ([key, child]) => `${JSON.stringify(key)}:${stableJsonStringify(child)}`,
    );
  return `{${entries.join(',')}}`;
}

export function hashBenchmarkContract(value: unknown): string {
  return createHash('sha256').update(stableJsonStringify(value)).digest('hex');
}
