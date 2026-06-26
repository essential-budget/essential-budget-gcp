/**
 * Tests for the own-action correlation registry (D9 / slice 7b-2).
 *
 * The registry answers "did THIS client mint this correlation id?" so the
 * balance toast fires only for the user's own action. It must outlive the
 * optimistic / confirmation lifecycles (TTL-based, not delete-on-confirm) yet
 * never grow unbounded.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  recordOwnAction,
  isOwnAction,
  _resetOwnActionsForTesting,
} from './ownActionCorrelations';

describe('ownActionCorrelations', () => {
  beforeEach(() => {
    _resetOwnActionsForTesting();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('recognizes a recorded correlation id as own', () => {
    recordOwnAction('cid-1');
    expect(isOwnAction('cid-1')).toBe(true);
  });

  it('returns false for an unknown id or undefined', () => {
    expect(isOwnAction('never-seen')).toBe(false);
    expect(isOwnAction(undefined)).toBe(false);
  });

  it('keeps an id that is still within the TTL window', () => {
    recordOwnAction('cid-fresh');
    vi.advanceTimersByTime(29_000);
    expect(isOwnAction('cid-fresh')).toBe(true);
  });

  it('expires and evicts an id past the TTL window', () => {
    recordOwnAction('cid-ttl');
    vi.advanceTimersByTime(30_001);
    expect(isOwnAction('cid-ttl')).toBe(false);
    // Already evicted by the first expired hit; still false.
    expect(isOwnAction('cid-ttl')).toBe(false);
  });

  it('prunes expired entries when a new one is recorded', () => {
    recordOwnAction('old');
    vi.advanceTimersByTime(30_001);
    recordOwnAction('new'); // prune drops 'old' here
    expect(isOwnAction('new')).toBe(true);
    expect(isOwnAction('old')).toBe(false);
  });

  it('caps retained entries, evicting the oldest first', () => {
    for (let i = 0; i < 205; i++) recordOwnAction(`c${i}`);
    // The 5 oldest fell out under the 200-entry cap.
    expect(isOwnAction('c0')).toBe(false);
    expect(isOwnAction('c4')).toBe(false);
    expect(isOwnAction('c5')).toBe(true);
    expect(isOwnAction('c204')).toBe(true);
  });

  it('clears everything on reset', () => {
    recordOwnAction('cid-reset');
    _resetOwnActionsForTesting();
    expect(isOwnAction('cid-reset')).toBe(false);
  });
});
