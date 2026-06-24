/**
 * Unit tests for the D15 reconciliation primitive (plan section 11.1). Each op
 * kind must: re-apply onto a snapshot that has not caught up, confirm-and-clear
 * once the server reflects it, and stop protecting after the TTL so the server
 * wins in steady state.
 */
import { describe, it, expect } from 'vitest';
import { OptimisticOpRegistry } from './OptimisticOpRegistry';

interface Row {
  id: string;
  chk?: boolean;
  nm?: string;
}

const T0 = 1_000_000;

describe('OptimisticOpRegistry', () => {
  it('present: re-adds a row the snapshot is missing, clears once the server has it', () => {
    const reg = new OptimisticOpRegistry<Row>();
    reg.register('a', { kind: 'present', entity: { id: 'a' } }, T0);

    // Snapshot predates the add -> re-applied.
    expect(reg.reconcile([], T0).map((r) => r.id)).toEqual(['a']);
    expect(reg.size).toBe(1);

    // Server now has it -> confirmed + cleared.
    expect(reg.reconcile([{ id: 'a' }], T0).map((r) => r.id)).toEqual(['a']);
    expect(reg.size).toBe(0);
  });

  it('absent: removes a row the snapshot still carries, clears once the server drops it', () => {
    const reg = new OptimisticOpRegistry<Row>();
    reg.register('a', { kind: 'absent' }, T0);

    // Stale snapshot still has it -> kept removed (the reappear bug).
    expect(
      reg.reconcile([{ id: 'a' }, { id: 'b' }], T0).map((r) => r.id),
    ).toEqual(['b']);
    expect(reg.size).toBe(1);

    // Server caught up (no 'a') -> confirmed + cleared.
    expect(reg.reconcile([{ id: 'b' }], T0).map((r) => r.id)).toEqual(['b']);
    expect(reg.size).toBe(0);
  });

  it('patch: re-applies the field change, clears once the server satisfies it', () => {
    const reg = new OptimisticOpRegistry<Row>();
    reg.register(
      'a',
      { kind: 'patch', patch: { chk: true }, satisfied: (s) => s.chk === true },
      T0,
    );

    // Stale snapshot has chk:false -> re-applied to true.
    const reapplied = reg.reconcile([{ id: 'a', chk: false }], T0);
    expect(reapplied[0].chk).toBe(true);
    expect(reg.size).toBe(1);

    // Server reflects chk:true -> confirmed + cleared.
    const confirmed = reg.reconcile([{ id: 'a', chk: true }], T0);
    expect(confirmed[0].chk).toBe(true);
    expect(reg.size).toBe(0);
  });

  it('patch: drops the op if the entity disappears server-side', () => {
    const reg = new OptimisticOpRegistry<Row>();
    reg.register(
      'a',
      { kind: 'patch', patch: { chk: true }, satisfied: (s) => s.chk === true },
      T0,
    );
    expect(reg.reconcile([{ id: 'b' }], T0).map((r) => r.id)).toEqual(['b']);
    expect(reg.size).toBe(0);
  });

  it('a newer op for the same id replaces the older (delete supersedes check)', () => {
    const reg = new OptimisticOpRegistry<Row>();
    reg.register(
      'a',
      { kind: 'patch', patch: { chk: true }, satisfied: (s) => s.chk === true },
      T0,
    );
    reg.register('a', { kind: 'absent' }, T0);
    expect(reg.reconcile([{ id: 'a', chk: false }], T0)).toEqual([]);
  });

  it('TTL: stops protecting after the window so the server wins', () => {
    const reg = new OptimisticOpRegistry<Row>(15_000);
    reg.register('a', { kind: 'absent' }, T0);

    // Within the window -> still protected.
    expect(reg.reconcile([{ id: 'a' }], T0 + 10_000).map((r) => r.id)).toEqual(
      [],
    );

    reg.register('a', { kind: 'absent' }, T0);
    // Past the window -> op dropped, server snapshot wins.
    expect(reg.reconcile([{ id: 'a' }], T0 + 16_000).map((r) => r.id)).toEqual([
      'a',
    ]);
    expect(reg.size).toBe(0);
  });

  it('clear() stops protecting immediately (rollback / undo)', () => {
    const reg = new OptimisticOpRegistry<Row>();
    reg.register('a', { kind: 'absent' }, T0);
    reg.clear('a');
    expect(reg.reconcile([{ id: 'a' }], T0).map((r) => r.id)).toEqual(['a']);
  });

  it('no ops: returns the snapshot unchanged', () => {
    const reg = new OptimisticOpRegistry<Row>();
    const server = [{ id: 'a' }, { id: 'b' }];
    expect(reg.reconcile(server, T0)).toBe(server);
  });

  it('has() reports whether an id is currently protected', () => {
    const reg = new OptimisticOpRegistry<Row>();
    expect(reg.has('a')).toBe(false);
    reg.register('a', { kind: 'absent' }, T0);
    expect(reg.has('a')).toBe(true);
  });

  it('TTL in pass 2: an expired op whose id is absent from the snapshot is dropped', () => {
    const reg = new OptimisticOpRegistry<Row>(15_000);
    reg.register('a', { kind: 'present', entity: { id: 'a' } }, T0);
    // 'a' is missing from the server snapshot AND past the TTL -> not re-added.
    expect(reg.reconcile([], T0 + 16_000).map((r) => r.id)).toEqual([]);
    expect(reg.size).toBe(0);
  });

  it('reconcileOne reconciles only this entity, never clearing a sibling op', () => {
    const reg = new OptimisticOpRegistry<Row>();
    reg.register('a', { kind: 'absent' }, T0); // committed delete of 'a'
    reg.register(
      'b',
      { kind: 'patch', patch: { chk: true }, satisfied: (s) => s.chk === true },
      T0,
    );

    // A detail fetch for 'b' (server not caught up) re-applies 'b's patch and
    // leaves 'a's delete completely intact - the single-entity path can never
    // clobber a sibling op (the 2026-06-20 stale-clobber class).
    expect(reg.reconcileOne({ id: 'b', chk: false }, T0)).toEqual({
      id: 'b',
      chk: true,
    });
    expect(reg.size).toBe(2); // neither op cleared
    expect(reg.reconcileOne({ id: 'a' }, T0)).toBeNull(); // 'a' still hidden by its absent op
  });

  it('reconcileOne confirms and clears the op once the server reflects it', () => {
    const reg = new OptimisticOpRegistry<Row>(15_000);

    reg.register('p', { kind: 'present', entity: { id: 'p' } }, T0);
    expect(reg.reconcileOne({ id: 'p' }, T0)).toEqual({ id: 'p' }); // server has it
    expect(reg.size).toBe(0); // present op confirmed + cleared

    reg.register(
      'b',
      { kind: 'patch', patch: { chk: true }, satisfied: (s) => s.chk === true },
      T0,
    );
    expect(reg.reconcileOne({ id: 'b', chk: true }, T0)).toEqual({
      id: 'b',
      chk: true,
    });
    expect(reg.size).toBe(0); // satisfied patch confirmed + cleared

    reg.register('x', { kind: 'absent' }, T0);
    expect(reg.reconcileOne({ id: 'x' }, T0 + 16_000)).toEqual({ id: 'x' }); // past TTL
    expect(reg.size).toBe(0); // server wins after the window

    expect(reg.reconcileOne({ id: 'z' }, T0)).toEqual({ id: 'z' }); // no op -> as-is
  });
});
