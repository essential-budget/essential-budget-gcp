import type { Context } from 'hono';
import { z } from 'zod';

/**
 * The two pieces both support routers (`support.routes.ts`, the user side;
 * `admin-support.routes.ts`, the staff side) share and must not each carry
 * a copy of: a route parameter read that answers a miss instead of a cast
 * error, and the attachment stream's response shape (S7: the bytes go
 * through the API with the row's mime; the path never leaves the server).
 */

const UuidParam = z.uuid();

/**
 * A route parameter that can name a row, or null. A value that is not a
 * uuid can match nothing, so the caller answers the same 404 an ownership
 * miss gets (a 400 would tell a prober that the format was what failed).
 */
export function uuidParam(c: Context, name: string): string | null {
  const parsed = UuidParam.safeParse(c.req.param(name));
  return parsed.success ? parsed.data : null;
}

/** Cache headers for an attachment stream: the caller's own object, immutable by id. */
export const ATTACHMENT_CACHE_CONTROL = 'private, max-age=86400, immutable';

/** The stream response: the bytes, the row's mime, the length, private caching. */
export function attachmentResponse(
  c: Context,
  bytes: Buffer,
  mime: string,
): Response {
  return c.body(new Uint8Array(bytes), 200, {
    'Content-Type': mime,
    'Content-Length': String(bytes.length),
    'Cache-Control': ATTACHMENT_CACHE_CONTROL,
  });
}
