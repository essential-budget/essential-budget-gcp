// db/config reads DATABASE_URL at module load. Set a placeholder before any
// import that transitively pulls it in — the value isn't used because mock.module
// replaces the sql export below.
process.env.DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://localhost:5432/test';

import { describe, it, expect, mock } from 'bun:test';

mock.module('../../db/config', () => ({
  sql: () => Promise.resolve([]),
  transaction: () => Promise.resolve(),
}));

const { shouldRecordLogin } = await import('../auth');

describe('shouldRecordLogin', () => {
  it('records login for users with no prior last_login', () => {
    expect(shouldRecordLogin(1_700_000_000, null)).toBe(true);
    expect(shouldRecordLogin(1_700_000_000, undefined)).toBe(true);
  });

  it('records login when auth_time is newer than stored last_login', () => {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const nowSeconds = Math.floor(Date.now() / 1000);

    expect(shouldRecordLogin(nowSeconds, oneHourAgo)).toBe(true);
  });

  it('skips when stored last_login is just after auth_time (same auth session)', () => {
    // last_login was set right after a previous login at the same auth_time.
    // Subsequent API calls within the same auth session carry the same
    // auth_time, so the gate must skip to avoid per-request UPDATEs.
    const authTime = 1_700_000_000;
    const lastLoginAfter = new Date(authTime * 1000 + 50); // 50 ms after auth_time

    expect(shouldRecordLogin(authTime, lastLoginAfter)).toBe(false);
  });

  it('skips when auth_time is older than the stored last_login', () => {
    const lastLogin = new Date('2026-05-08T12:00:00Z');
    const earlierAuthTime = Math.floor(
      new Date('2026-05-08T11:00:00Z').getTime() / 1000,
    );

    expect(shouldRecordLogin(earlierAuthTime, lastLogin)).toBe(false);
  });

  it('records login when auth_time advances past the stored last_login', () => {
    // auth_time is in seconds, last_login at ms precision. A re-auth one
    // second after the last recorded login must update.
    const lastLogin = new Date(1_700_000_000_500); // .500 ms
    const reAuthSeconds = 1_700_000_001; // 500 ms later in seconds → 1_700_000_001_000 ms

    expect(shouldRecordLogin(reAuthSeconds, lastLogin)).toBe(true);
  });

  it('compares at whole-second resolution regardless of stored sub-second drift (LOW 3)', () => {
    // Pre-cleanup: a re-auth at second T+1 with stored last_login at
    // T*1000 + 700ms compared T+1 *1000 = T*1000+1000 > T*1000+700 → true
    // (works), but a same-session repeat at second T with stored
    // last_login at T*1000 + 700ms returned false because T*1000 < T*1000+700.
    // Whether that worked depended on microseconds. After the cleanup,
    // both behave identically because `last_login` is truncated to
    // seconds before comparison.
    const authTime = 1_700_000_000;
    const driftedStored = new Date(authTime * 1000 + 999); // 999ms drift
    expect(shouldRecordLogin(authTime, driftedStored)).toBe(false);

    const reAuth = authTime + 1;
    expect(shouldRecordLogin(reAuth, driftedStored)).toBe(true);
  });
});
