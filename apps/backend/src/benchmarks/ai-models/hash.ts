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

/**
 * Whether byte-exact rasterization pins (png_sha256) are enforced. The pinned
 * hashes are generated on macOS, and sharp's PNG bytes differ per platform
 * (libvips build, font rasterization), so on any other platform the pixel
 * pin fails for every fixture regardless of what the art contains; in CI
 * that failed the whole benchmark suite and its loader rejections cascaded
 * into later files (D-035 CI addendum). The SVG source hash is still
 * enforced everywhere, and that is the pin that catches an edited fixture;
 * the pixel pin additionally catches the RENDERER drifting and is only
 * meaningful on the platform its hashes were produced on.
 */
export const PIXEL_PINS_ENFORCED = process.platform === 'darwin';
