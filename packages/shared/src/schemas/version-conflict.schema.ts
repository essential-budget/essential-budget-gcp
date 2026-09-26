import { z } from 'zod';

/**
 * Who last changed an entity, as a version-conflict (409) response names them.
 *
 * The server sends this only for accounts today (bug batch R005c); every other
 * entity's 409 omits it and the client shows neutral copy. The visibility rule
 * (locked decision L1 of `docs/plans/2026-09-25-bug-batch-slice-plan.md`):
 *
 * - `self`: the caller made the newer change, in another tab or on another
 *   device. Always identified.
 * - `member`: a current accepted member of the budget made it. `label` is that
 *   member's public username, else their email, which is exactly what the
 *   budget's assignable-member roster already shows the editors and owners who
 *   are the only people able to reach an account conflict.
 * - `unknown`: nobody can be named: a system or bank sync wrote the row, the
 *   person has since left the budget, or the account predates attribution.
 *
 * A user id is never part of this shape. Parsing strips any extra field, so a
 * server that ever sent one would still not hand it to the UI.
 */
export const ConflictModifiedBySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('self') }),
  z.object({ kind: z.literal('member'), label: z.string().min(1) }),
  z.object({ kind: z.literal('unknown') }),
]);

export type ConflictModifiedBy = z.infer<typeof ConflictModifiedBySchema>;

/**
 * Read an untrusted `modifiedBy` value (a 409 body field, or the field an error
 * carries). Anything that is not a valid shape reads as absent, so the caller
 * falls back to the neutral copy rather than failing the conflict itself.
 */
export function parseConflictModifiedBy(
  value: unknown,
): ConflictModifiedBy | undefined {
  const parsed = ConflictModifiedBySchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
