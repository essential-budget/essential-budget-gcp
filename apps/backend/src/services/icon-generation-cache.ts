import { randomUUID } from 'node:crypto';
import { redisService } from './redis';

/**
 * Server-side cache for freshly-generated icons awaiting a save.
 *
 * The icon generate endpoint produces the SVG (and moderation result) on the
 * server. For the preview flow the client needs the SVG to *display*, but it
 * must never be the source of what gets *persisted* — otherwise any client could
 * save arbitrary SVG/moderation by crafting a request. So we hold the
 * authoritative result here, keyed by an opaque token scoped to the user, and
 * the save endpoints look it up by token instead of trusting a request body.
 *
 * Footprint is tiny and bounded by concurrent in-flight previews (icon
 * generation is slow, credit-gated, and rate-limited), and entries auto-expire.
 */
export interface CachedIconGeneration {
  svg: string;
  textModeratedAt?: string; // ISO timestamp
  moderatedAt?: string; // ISO timestamp
  moderatedAiPrompt?: string;
  /** AI-expanded visual description (AI-only, not user-editable). */
  expandedDescription?: string;
}

const TTL_SECONDS = 60 * 60; // 1 hour — generous for "preview then name & save"

function cacheKey(pgUserId: string, generationId: string): string {
  return `icongen:${pgUserId}:${generationId}`;
}

/**
 * Persist a generated icon and return an opaque single-use token (a UUID, so it
 * satisfies the `generationId` schema). The token is scoped to the user.
 */
export async function storeGeneratedIcon(
  pgUserId: string,
  data: CachedIconGeneration,
): Promise<string> {
  const generationId = randomUUID();
  const redis = redisService.getPublisher();
  await redis.set(
    cacheKey(pgUserId, generationId),
    JSON.stringify(data),
    'EX',
    TTL_SECONDS,
  );
  return generationId;
}

/**
 * Fetch and delete a cached generation (single-use). Returns null if the token
 * is unknown, expired, or belongs to a different user — callers should treat
 * null as "generation expired, please regenerate".
 *
 * get+del (rather than GETDEL) keeps compatibility across Redis versions; the
 * only race is a double-save with the same token, which is harmless because the
 * downstream upsert is idempotent on (icon_set_id, key).
 */
export async function consumeGeneratedIcon(
  pgUserId: string,
  generationId: string,
): Promise<CachedIconGeneration | null> {
  const redis = redisService.getPublisher();
  const key = cacheKey(pgUserId, generationId);
  const raw = await redis.get(key);
  if (raw === null) return null;
  await redis.del(key);
  try {
    return JSON.parse(raw) as CachedIconGeneration;
  } catch {
    return null;
  }
}
