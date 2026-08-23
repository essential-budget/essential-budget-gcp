/**
 * The in-app error log store: bounded (R1), user-scoped (R2), and a correct
 * `useSyncExternalStore` external store (stable snapshot between changes, a
 * new reference on every change, one notification per change).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  ERROR_LOG_MAX,
  recordError,
  markErrorReported,
  setErrorLogUser,
  subscribeErrorLog,
  getErrorLogSnapshot,
  _resetErrorLogForTesting,
} from './errorLog.store';

const input = (n: number) => ({
  message: `error ${n}`,
  name: 'Error',
  detail: null,
});

beforeEach(() => {
  _resetErrorLogForTesting();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('recordError', () => {
  it('keeps the newest ERROR_LOG_MAX entries, newest first (R1)', () => {
    for (let i = 1; i <= 30; i += 1) recordError(input(i));

    const snapshot = getErrorLogSnapshot();
    expect(ERROR_LOG_MAX).toBe(25);
    expect(snapshot).toHaveLength(25);
    expect(snapshot[0].message).toBe('error 30');
    expect(snapshot[24].message).toBe('error 6');
    // The oldest five are gone.
    const messages = snapshot.map((e) => e.message);
    for (let i = 1; i <= 5; i += 1) {
      expect(messages).not.toContain(`error ${i}`);
    }
  });

  it('fills in id, timestamp, url and an unreported state', () => {
    const before = Date.now();
    const entry = recordError({
      message: 'Failed to save: boom',
      name: 'TypeError',
      detail: 'TypeError: boom\n    at save',
    });

    expect(entry.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(Date.parse(entry.at)).toBeGreaterThanOrEqual(before);
    expect(entry.url).toBe(window.location.href);
    expect(entry.message).toBe('Failed to save: boom');
    expect(entry.name).toBe('TypeError');
    expect(entry.detail).toBe('TypeError: boom\n    at save');
    expect(entry.reportedAt).toBeNull();
    expect(getErrorLogSnapshot()[0]).toBe(entry);
  });

  it('gives every entry its own id', () => {
    const a = recordError(input(1));
    const b = recordError(input(2));
    expect(a.id).not.toBe(b.id);
  });

  it('still records, with a non-empty unique id, where crypto.randomUUID is unavailable', () => {
    // Insecure contexts and Safari < 15.4 have `crypto` without `randomUUID`;
    // the capture point sits on the toast path and must not throw there.
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues });
    try {
      expect(typeof crypto.randomUUID).toBe('undefined');
      const a = recordError(input(1));
      const b = recordError(input(2));
      expect(a.id.length).toBeGreaterThan(0);
      expect(b.id.length).toBeGreaterThan(0);
      expect(a.id).not.toBe(b.id);
      expect(a.id).not.toMatch(/^[0-9a-f-]{36}$/);
      expect(getErrorLogSnapshot().map((e) => e.id)).toEqual([b.id, a.id]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('writes nothing to storage and makes no request (R2)', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    recordError(input(1));
    markErrorReported(getErrorLogSnapshot()[0].id);

    expect(setItem).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('useSyncExternalStore contract', () => {
  it('notifies a subscriber once per change and stops after unsubscribe', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeErrorLog(listener);

    recordError(input(1));
    expect(listener).toHaveBeenCalledTimes(1);

    const { id } = getErrorLogSnapshot()[0];
    markErrorReported(id);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    recordError(input(2));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('returns the same snapshot reference until something changes, a new one after', () => {
    const empty = getErrorLogSnapshot();
    expect(getErrorLogSnapshot()).toBe(empty);

    recordError(input(1));
    const afterRecord = getErrorLogSnapshot();
    expect(afterRecord).not.toBe(empty);
    expect(getErrorLogSnapshot()).toBe(afterRecord);

    markErrorReported(afterRecord[0].id);
    const afterReport = getErrorLogSnapshot();
    expect(afterReport).not.toBe(afterRecord);
    expect(getErrorLogSnapshot()).toBe(afterReport);
    // Replaced, never mutated: the earlier snapshot still reads as it did.
    expect(afterRecord[0].reportedAt).toBeNull();
    expect(afterReport[0].reportedAt).not.toBeNull();
  });
});

describe('markErrorReported', () => {
  it('sets reportedAt once and is idempotent', () => {
    const listener = vi.fn();
    subscribeErrorLog(listener);
    const { id } = recordError(input(1));

    markErrorReported(id);
    const firstReportedAt = getErrorLogSnapshot()[0].reportedAt;
    expect(firstReportedAt).toEqual(expect.any(String));
    expect(listener).toHaveBeenCalledTimes(2); // record + report

    markErrorReported(id);
    expect(getErrorLogSnapshot()[0].reportedAt).toBe(firstReportedAt);
    expect(listener).toHaveBeenCalledTimes(2); // no change, no notify
  });

  it('is a no-op for an unknown id', () => {
    const listener = vi.fn();
    subscribeErrorLog(listener);
    recordError(input(1));
    const before = getErrorLogSnapshot();

    markErrorReported('not-an-id');

    expect(getErrorLogSnapshot()).toBe(before);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('only touches the addressed entry', () => {
    const a = recordError(input(1));
    const b = recordError(input(2));
    markErrorReported(a.id);
    const snapshot = getErrorLogSnapshot();
    expect(snapshot.find((e) => e.id === a.id)?.reportedAt).not.toBeNull();
    expect(snapshot.find((e) => e.id === b.id)?.reportedAt).toBeNull();
  });
});

describe('setErrorLogUser (R2: the log is scoped to one user)', () => {
  it('clears the log on sign-out', () => {
    setErrorLogUser('a');
    recordError(input(1));
    expect(getErrorLogSnapshot()).toHaveLength(1);

    setErrorLogUser(null);
    expect(getErrorLogSnapshot()).toHaveLength(0);
  });

  it('clears the log on an account switch', () => {
    setErrorLogUser('a');
    recordError(input(1));
    recordError(input(2));

    setErrorLogUser('b');
    expect(getErrorLogSnapshot()).toHaveLength(0);

    // The new user's errors are recorded under the new scope.
    recordError(input(3));
    expect(getErrorLogSnapshot().map((e) => e.message)).toEqual(['error 3']);
  });

  it('does not clear when the same uid is set again', () => {
    setErrorLogUser('a');
    recordError(input(1));
    const before = getErrorLogSnapshot();

    setErrorLogUser('a');

    expect(getErrorLogSnapshot()).toBe(before);
    expect(getErrorLogSnapshot()).toHaveLength(1);
  });

  it('notifies subscribers when it clears, and not when nothing changes', () => {
    const listener = vi.fn();
    subscribeErrorLog(listener);

    setErrorLogUser('a'); // empty -> empty: nothing to notify about
    expect(listener).not.toHaveBeenCalled();

    recordError(input(1));
    expect(listener).toHaveBeenCalledTimes(1);

    setErrorLogUser(null); // clears one entry
    expect(listener).toHaveBeenCalledTimes(2);

    setErrorLogUser(null); // same uid: no-op
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
