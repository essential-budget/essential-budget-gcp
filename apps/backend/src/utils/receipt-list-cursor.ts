/**
 * Opaque keyset cursor for the receipts list (GET /budgets/:id/receipts).
 *
 * Encodes the last row of a page as (sort value, created_at, id) so the next
 * page resumes strictly after that row. Unlike OFFSET paging this is O(page)
 * at any depth and stable under concurrent writes: a receipt inserted or
 * deleted between pages cannot shift the boundary, so infinite scroll never
 * duplicates or skips rows.
 *
 * The client treats the token as opaque. Sort + direction are embedded so a
 * token can never be replayed against a different ordering (the route rejects
 * a mismatch), and every field is Zod-validated on decode before it reaches
 * SQL (all values are bound as parameters regardless).
 *
 * `c` is created_at as a microsecond-exact UTC string (to_char ...US format
 * from the row itself, cast back with ::timestamptz). A JS Date would truncate
 * to milliseconds and silently skip rows that tie on the sort key within the
 * lost microseconds.
 */
import { z } from 'zod';

/** to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') */
const isoMicrosUtc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;

const baseCursor = z.object({
  /** created_at of the last row, microsecond-exact UTC. */
  c: z.string().regex(isoMicrosUtc),
  /** id of the last row: the unique tiebreaker. */
  i: z.string().uuid(),
  d: z.enum(['asc', 'desc']),
});

/**
 * Discriminated on sort so `v` (the last row's sort value) is typed per key.
 * The date key is COALESCE(receipt_date, capture date) and thus never null;
 * amount/merchant stay null until the parse completes (NULLS LAST tail).
 */
export const receiptListCursorSchema = z.discriminatedUnion('s', [
  baseCursor.extend({ s: z.literal('date'), v: z.string().regex(dateOnly) }),
  baseCursor.extend({ s: z.literal('amount'), v: z.number().int().nullable() }),
  baseCursor.extend({
    s: z.literal('merchant'),
    v: z.string().max(1000).nullable(),
  }),
]);

export type ReceiptListCursor = z.infer<typeof receiptListCursorSchema>;

export function encodeReceiptListCursor(cursor: ReceiptListCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

/** Returns null on any malformed or foreign token; the route answers 400. */
export function decodeReceiptListCursor(raw: string): ReceiptListCursor | null {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8'),
    );
    const result = receiptListCursorSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
