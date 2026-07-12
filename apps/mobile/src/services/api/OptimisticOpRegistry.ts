/**
 * Refetch-reconciliation op registry (shopping-list + recipes plan, D15 /
 * section 11.1).
 *
 * The shopping-list/recipe analog of `EntityStateStore`'s optimistic-position
 * registry + `hydrateServerFlows`. It exists to enforce the D15 guarantee:
 *
 *   A mutation that succeeds over HTTP stays applied even if its SSE
 *   confirmation is slow, missed, or never arrives. It is reverted in exactly
 *   one case - the HTTP request itself fails.
 *
 * The production incident this guards against (2026-06-20: a committed
 * optimistic delete reappeared) was NOT an SSE rollback - it was a stale
 * refetch overwriting committed optimistic state with a pre-commit server
 * snapshot. Collaboration makes those stale refetches MORE frequent here than
 * in the Planner, so every refetch / bootstrap / reconnect / collaborator
 * sink must pass its server snapshot through `reconcile()` instead of raw
 * `setState`.
 *
 * Three op kinds, one per still-in-flight optimistic change, keyed by entity id
 * (a newer op for the same id replaces the older - so a delete after a check
 * supersedes the check). Each self-clears the instant the server reflects it,
 * or after a short TTL (the server is then authoritative), so the guard never
 * pins stale state forever:
 *
 *   - present: an optimistic ADD. Re-add the entity to any snapshot missing it;
 *     clear once the server's snapshot contains the id.
 *   - absent:  an optimistic DELETE. Remove the entity from any snapshot still
 *     carrying it; clear once the server's snapshot drops the id.
 *   - patch:   an optimistic field change (e.g. check-off). Re-apply the field
 *     override; clear once the server snapshot already satisfies it.
 *
 * Pure and storage-agnostic: the store wires it to its BehaviorSubjects; the
 * service registers ops as optimistic mutations apply and clears them on
 * rollback/undo. No SSE, fetch, or React knowledge here.
 */

export type ReconcileOp<T> =
  | { kind: 'present'; entity: T }
  | { kind: 'absent' }
  | { kind: 'patch'; patch: Partial<T>; satisfied: (server: T) => boolean };

interface Entry<T> {
  op: ReconcileOp<T>;
  appliedAt: number;
}

/** Matches `EntityStateStore.OPTIMISTIC_POSITION_TTL_MS`: long enough for a
 * round trip + echo, short enough that the server wins again quickly. */
export const OPTIMISTIC_OP_TTL_MS = 15_000;

export class OptimisticOpRegistry<T extends { id: string }> {
  private ops = new Map<string, Entry<T>>();

  constructor(private readonly ttlMs: number = OPTIMISTIC_OP_TTL_MS) {}

  /** Register (or replace) the pending op for an entity id. */
  register(id: string, op: ReconcileOp<T>, now: number = Date.now()): void {
    this.ops.set(id, { op, appliedAt: now });
  }

  /** Stop protecting an id (optimistic rollback on HTTP failure, or undo). */
  clear(id: string): void {
    this.ops.delete(id);
  }

  clearAll(): void {
    this.ops.clear();
  }

  has(id: string): boolean {
    return this.ops.has(id);
  }

  get size(): number {
    return this.ops.size;
  }

  /**
   * Reconcile a server snapshot against the still-pending optimistic ops.
   * Re-applies ops the snapshot has not caught up to, confirms-and-clears ops
   * the server already reflects, and drops ops past the TTL. Returns the
   * snapshot the UI should render. Never mutates the input array.
   */
  reconcile(server: T[], now: number = Date.now()): T[] {
    if (this.ops.size === 0) return server;

    const serverIds = new Set(server.map((e) => e.id));
    const result: T[] = [];

    // Pass 1: walk the server snapshot, applying absent/patch ops in place.
    for (const entity of server) {
      const entry = this.ops.get(entity.id);
      if (!entry) {
        result.push(entity);
        continue;
      }
      if (this.expired(entry, now)) {
        this.ops.delete(entity.id);
        result.push(entity);
        continue;
      }
      switch (entry.op.kind) {
        case 'absent':
          // Snapshot still carries the deleted entity -> keep it removed.
          break;
        case 'present':
          // Server now has the added entity -> optimistic add confirmed.
          this.ops.delete(entity.id);
          result.push(entity);
          break;
        case 'patch':
          if (entry.op.satisfied(entity)) {
            this.ops.delete(entity.id); // server caught up to the change
            result.push(entity);
          } else {
            result.push({ ...entity, ...entry.op.patch }); // re-apply the change
          }
          break;
      }
    }

    // Pass 2: ops whose id is absent from the snapshot.
    for (const [id, entry] of this.ops) {
      if (serverIds.has(id)) continue; // already handled in pass 1
      if (this.expired(entry, now)) {
        this.ops.delete(id);
        continue;
      }
      switch (entry.op.kind) {
        case 'absent':
          this.ops.delete(id); // server dropped it -> delete confirmed
          break;
        case 'present':
          result.push(entry.op.entity); // server is missing it -> re-add
          break;
        case 'patch':
          this.ops.delete(id); // entity gone server-side -> the patch is moot
          break;
      }
    }

    return result;
  }

  /**
   * Reconcile ONE server entity against its own pending op - the single-entity
   * analog of `reconcile`, for upserting one entity into a cache from a detail
   * fetch or a single-entity SSE summary. It touches ONLY this entity's op, so it
   * can never clear another entity's committed op. (Do NOT use `reconcile([entity])`
   * for this: its pass-2 treats every OTHER id as server-dropped and clears those
   * ops, resurrecting committed deletes / reverting committed patches - the
   * 2026-06-20 stale-clobber class.) Like `reconcile`, it confirms-and-clears the
   * op the server now reflects and drops a past-TTL op. Returns the entity to write
   * to the cache (a pending patch re-applied), or null when an absent op hides it.
   */
  reconcileOne(entity: T, now: number = Date.now()): T | null {
    const entry = this.ops.get(entity.id);
    if (!entry) return entity;
    if (this.expired(entry, now)) {
      this.ops.delete(entity.id); // past the TTL -> hand authority back to the server
      return entity;
    }
    if (entry.op.kind === 'absent') {
      return null; // we deleted it; server still returns it (delete in flight) -> keep hidden, op stays
    }
    if (entry.op.kind === 'present') {
      this.ops.delete(entity.id); // the server now has it -> add confirmed
      return entity;
    }
    // patch
    if (entry.op.satisfied(entity)) {
      this.ops.delete(entity.id); // the server caught up -> confirmed
      return entity;
    }
    return { ...entity, ...entry.op.patch }; // not yet reflected -> re-apply, op stays
  }

  private expired(entry: Entry<T>, now: number): boolean {
    return now - entry.appliedAt > this.ttlMs;
  }
}
