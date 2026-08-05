/**
 * Per-device push enablement (defect D-017).
 *
 * The settings toggle is labelled "Enable on this device", but it used to
 * write one account-level flag and dispatch fanned out to every registered
 * token, so turning it off on one phone silently stopped push everywhere. The
 * switch now lives on the token row, which is already the per-device record.
 *
 * These tests drive the repository over a fake tagged-template `sql`, so they
 * assert the QUERIES, which is where the two load-bearing decisions live:
 * dispatch must read enabled tokens only, and a re-registration must never
 * reset the switch. Both are invisible to a test that only checks return
 * values.
 */
import { describe, expect, it } from 'bun:test';
import { PushTokenRepository } from '../push-token.repository';

interface Captured {
  queries: string[];
  values: unknown[][];
}

/**
 * A `sql` stand-in that records every query and replays canned rows. The
 * template strings are joined with a placeholder so parameter positions stay
 * visible in the recorded text.
 */
function fakeSql(rows: unknown[] = [], count = 1) {
  const captured: Captured = { queries: [], values: [] };
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    captured.queries.push(strings.join(' ? '));
    captured.values.push(values);
    const result = Object.assign([...rows], { count });
    return Promise.resolve(result);
  };
  return { sql, captured };
}

function repoWith(rows: unknown[] = [], count = 1) {
  const { sql, captured } = fakeSql(rows, count);
  const repo = new PushTokenRepository();
  // The repository reads its client through `sqlClient`; swap it for the fake.
  Object.defineProperty(repo, 'sqlClient', { value: sql, writable: true });
  return { repo, captured };
}

const USER = 'user-1';
const TOKEN = 'tok-abc';

describe('findByUserId (dispatch fan-out)', () => {
  it('reads only tokens push is ENABLED on', async () => {
    const { repo, captured } = repoWith([]);
    await repo.findByUserId(USER);
    // The filter is the whole fix: a disabled device keeps its row so the
    // app-start re-registration cannot resurrect it, and must never be sent to.
    expect(captured.queries[0]).toContain('push_enabled');
    expect(captured.queries[0]).toContain('FROM fcm_tokens');
  });

  it('still scopes to the user', async () => {
    const { repo, captured } = repoWith([]);
    await repo.findByUserId(USER);
    expect(captured.queries[0]).toContain('user_id');
    expect(captured.values[0]).toContain(USER);
  });

  it('maps rows to token and platform', async () => {
    const { repo } = repoWith([{ token: 'tok-1', platform: 'web' }]);
    expect(await repo.findByUserId(USER)).toEqual([
      { token: 'tok-1', platform: 'web' },
    ]);
  });
});

describe('upsert (app-start re-registration)', () => {
  it('does NOT reset push_enabled on conflict', async () => {
    // This is the subtle half of D-017. The client re-posts its token on every
    // app start while OS permission is granted, so writing push_enabled in the
    // DO UPDATE SET list would switch a disabled device back on by itself.
    const { repo, captured } = repoWith([]);
    await repo.upsert(USER, TOKEN, 'web', 'UA');

    const query = captured.queries[0];
    const onConflict = query.slice(query.indexOf('ON CONFLICT'));
    expect(onConflict).not.toContain('push_enabled');
    // The rest of the refresh still happens.
    expect(onConflict).toContain('last_used_at');
    expect(onConflict).toContain('platform');
  });

  it('leaves the column to its default for a NEW row', async () => {
    // Registering a token IS the act of enabling push on that device, so the
    // insert list stays free of push_enabled and takes the column default.
    const { repo, captured } = repoWith([]);
    await repo.upsert(USER, TOKEN, 'web');
    const insertClause = captured.queries[0].split('ON CONFLICT')[0];
    expect(insertClause).not.toContain('push_enabled');
  });
});

describe('setEnabled', () => {
  it('updates the one token, scoped to the user', async () => {
    const { repo, captured } = repoWith([], 1);
    const ok = await repo.setEnabled(USER, TOKEN, false);

    expect(ok).toBe(true);
    expect(captured.queries[0]).toContain('UPDATE fcm_tokens');
    expect(captured.queries[0]).toContain('push_enabled');
    expect(captured.queries[0]).toContain('user_id');
    expect(captured.values[0]).toContain(USER);
    expect(captured.values[0]).toContain(TOKEN);
    expect(captured.values[0]).toContain(false);
  });

  it('does not delete the row when disabling', async () => {
    // Deleting would let the app-start re-registration bring the device back.
    const { repo, captured } = repoWith([], 1);
    await repo.setEnabled(USER, TOKEN, false);
    expect(captured.queries[0]).not.toContain('DELETE');
  });

  it('reports false when the token is not this user’s', async () => {
    const { repo } = repoWith([], 0);
    expect(await repo.setEnabled(USER, 'someone-elses-token', true)).toBe(
      false,
    );
  });
});

describe('isEnabled', () => {
  it('returns the stored value', async () => {
    const { repo } = repoWith([{ push_enabled: false }]);
    expect(await repo.isEnabled(USER, TOKEN)).toBe(false);
  });

  it('returns null when the token is not registered to this user', async () => {
    // Null is "no state", which the settings toggle must not confuse with off.
    const { repo } = repoWith([]);
    expect(await repo.isEnabled(USER, TOKEN)).toBeNull();
  });

  it('scopes the lookup to the user', async () => {
    const { repo, captured } = repoWith([{ push_enabled: true }]);
    await repo.isEnabled(USER, TOKEN);
    expect(captured.queries[0]).toContain('user_id');
    expect(captured.values[0]).toContain(USER);
  });
});
