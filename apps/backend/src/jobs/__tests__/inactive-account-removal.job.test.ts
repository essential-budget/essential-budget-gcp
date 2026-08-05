import { describe, expect, it, mock } from 'bun:test';
import {
  runInactiveAccountRemoval,
  buildAccountRemovalNoticeEmail,
  INACTIVITY_MONTHS,
  REMOVAL_NOTICE_DAYS,
  MAX_REMOVALS_PER_RUN,
  type InactiveAccountRow,
  type InactiveAccountRemovalDeps,
  defaultInactiveAccountRemovalDeps,
} from '../inactive-account-removal.job';
import { createFakeSql } from './helpers/fake-sql';

/**
 * Inactive-account removal deletes real accounts unattended, so these tests
 * pin the properties that make that safe:
 *
 *  - notice-first: the notification is created BEFORE the stamp, so the
 *    removal clock never starts for a user who was not notified, and a
 *    failed notice is retried instead of silently counting down;
 *  - rescind-first: stamps the user has signed in after are cleared before
 *    anything else happens;
 *  - the removal batch is capped per run and reports when it was cut short;
 *  - a refusal (Paddle/Plaid unconfirmed) or error on one account is
 *    counted and retried next run, never force-removed and never blocking
 *    the rest;
 *  - the cutoffs handed to the queries reflect the 12-month and 30-day
 *    constants.
 */

const NOW = new Date('2026-07-30T02:00:00Z');

function row(id: string): InactiveAccountRow {
  return {
    id,
    email: `${id}@example.com`,
    firebase_uid: `fb-${id}`,
    last_login: new Date('2025-01-01T00:00:00Z'),
  };
}

function makeDeps(overrides: Partial<InactiveAccountRemovalDeps> = {}) {
  const deps = {
    rescindStaleNotices: mock(async () => 0),
    findAccountsToNotice: mock(async (_inactiveSince: Date) => []),
    sendNotice: mock(async (_row: InactiveAccountRow) => undefined),
    recordNoticeSent: mock(async (_userId: string) => undefined),
    findAccountsToRemove: mock(
      async (_noticedBefore: Date, _inactiveSince: Date, _limit: number) => [],
    ),
    removeAccount: mock(async (_row: InactiveAccountRow) => ({
      ok: true as const,
    })),
    log: mock(() => undefined),
    ...overrides,
  };
  return deps;
}

describe('buildAccountRemovalNoticeEmail', () => {
  it('names the inactivity window, the deadline, and the sign-in way out', () => {
    const email = buildAccountRemovalNoticeEmail(
      REMOVAL_NOTICE_DAYS,
      'https://my.eb.app',
    );

    expect(email.subject).toBe(
      `Your Essential Budget account will be removed in ${REMOVAL_NOTICE_DAYS} days`,
    );
    expect(email.text).toContain(`${INACTIVITY_MONTHS} months`);
    expect(email.text).toContain('https://my.eb.app');
    expect(email.text).toContain('canceled automatically');
    expect(email.html).toContain('<a href="https://my.eb.app">');
    // The appreciative register (owner direction, 2026-08-05) alongside the
    // no-action-needed fact.
    expect(email.text).toContain('Thanks for trying Essential Budget');
    expect(email.html).toContain('no action is needed');
  });

  it('carries the brand header (logo + wordmark) in the HTML body only', () => {
    const email = buildAccountRemovalNoticeEmail(REMOVAL_NOTICE_DAYS);

    expect(email.html).toContain('https://eb.app/images/logo/eb-logo-main.png');
    expect(email.html).toContain('alt="Essential Budget Logo"');
    // The wordmark next to the logo, as in the site's .logo lockup.
    expect(email.html).toContain('>Essential Budget</td>');
    // Plain text stays plain: no image URL in the text part.
    expect(email.text).not.toContain('eb-logo-main.png');
  });
});

describe('runInactiveAccountRemoval', () => {
  it('rescinds stale notices before noticing or removing', async () => {
    const order: string[] = [];
    const deps = makeDeps({
      rescindStaleNotices: mock(async () => {
        order.push('rescind');
        return 3;
      }),
      findAccountsToNotice: mock(async () => {
        order.push('notice-query');
        return [];
      }),
      findAccountsToRemove: mock(async () => {
        order.push('remove-query');
        return [];
      }),
    });

    const result = await runInactiveAccountRemoval(deps, NOW);

    expect(order).toEqual(['rescind', 'notice-query', 'remove-query']);
    expect(result.rescinded).toBe(3);
  });

  it('hands the queries the 12-month cutoff, 30-day notice age, and capped limit', async () => {
    const findAccountsToNotice = mock(
      async (_inactiveSince: Date) => [] as InactiveAccountRow[],
    );
    const findAccountsToRemove = mock(
      async (_noticedBefore: Date, _inactiveSince: Date, _limit: number) =>
        [] as InactiveAccountRow[],
    );
    const deps = makeDeps({ findAccountsToNotice, findAccountsToRemove });

    await runInactiveAccountRemoval(deps, NOW);

    const expectedInactiveSince = new Date(NOW);
    expectedInactiveSince.setMonth(
      expectedInactiveSince.getMonth() - INACTIVITY_MONTHS,
    );
    const expectedNoticedBefore = new Date(
      NOW.getTime() - REMOVAL_NOTICE_DAYS * 86_400_000,
    );

    expect(findAccountsToNotice.mock.calls[0][0]).toEqual(
      expectedInactiveSince,
    );
    expect(findAccountsToRemove.mock.calls[0][0]).toEqual(
      expectedNoticedBefore,
    );
    expect(findAccountsToRemove.mock.calls[0][1]).toEqual(
      expectedInactiveSince,
    );
    expect(findAccountsToRemove.mock.calls[0][2]).toBe(
      MAX_REMOVALS_PER_RUN + 1,
    );
  });

  it('creates the notification BEFORE stamping, per user', async () => {
    const order: string[] = [];
    const deps = makeDeps({
      findAccountsToNotice: mock(async () => [row('u1')]),
      sendNotice: mock(async (r: InactiveAccountRow) => {
        order.push(`notify-${r.id}`);
      }),
      recordNoticeSent: mock(async (id: string) => {
        order.push(`stamp-${id}`);
      }),
    });

    const result = await runInactiveAccountRemoval(deps, NOW);

    expect(order).toEqual(['notify-u1', 'stamp-u1']);
    expect(result.noticed).toBe(1);
  });

  it('does not stamp a user whose notification failed, and continues with the rest', async () => {
    const deps = makeDeps({
      findAccountsToNotice: mock(async () => [row('u1'), row('u2')]),
      sendNotice: mock(async (r: InactiveAccountRow) => {
        if (r.id === 'u1') throw new Error('push store down');
      }),
    });

    const result = await runInactiveAccountRemoval(deps, NOW);

    // u1's removal clock must not start: unstamped rows are re-noticed on
    // the next run.
    expect(deps.recordNoticeSent).toHaveBeenCalledTimes(1);
    expect(deps.recordNoticeSent).toHaveBeenCalledWith('u2');
    expect(result.noticed).toBe(1);
    expect(result.noticeFailures).toBe(1);
    expect(result.failures).toEqual(['notice u1: push store down']);
  });

  it('removes each due account through the guarded flow', async () => {
    const deps = makeDeps({
      findAccountsToRemove: mock(async () => [row('u1'), row('u2')]),
    });

    const result = await runInactiveAccountRemoval(deps, NOW);

    expect(deps.removeAccount).toHaveBeenCalledTimes(2);
    expect(result.removed).toBe(2);
    expect(result.hasMore).toBe(false);
  });

  it('caps removals per run and reports the batch was cut short', async () => {
    const due = Array.from({ length: MAX_REMOVALS_PER_RUN + 1 }, (_, i) =>
      row(`u${i}`),
    );
    const deps = makeDeps({
      findAccountsToRemove: mock(async () => due),
    });

    const result = await runInactiveAccountRemoval(deps, NOW);

    expect(deps.removeAccount).toHaveBeenCalledTimes(MAX_REMOVALS_PER_RUN);
    expect(result.removed).toBe(MAX_REMOVALS_PER_RUN);
    expect(result.hasMore).toBe(true);
  });

  it('counts a refusal, keeps going, and never force-removes', async () => {
    const deps = makeDeps({
      findAccountsToRemove: mock(async () => [row('u1'), row('u2')]),
      removeAccount: mock(async (r: InactiveAccountRow) =>
        r.id === 'u1'
          ? ({
              ok: false as const,
              status: 503 as const,
              code: 'PLAID_DISCONNECT_FAILED' as const,
              error: 'Plaid unavailable',
            } as const)
          : ({ ok: true as const } as const),
      ),
    });

    const result = await runInactiveAccountRemoval(deps, NOW);

    // The refused account's rows (and Plaid tokens) survive; the next
    // nightly run finds it again via the same query.
    expect(result.removed).toBe(1);
    expect(result.refused).toBe(1);
    expect(result.failures).toEqual(['remove u1: PLAID_DISCONNECT_FAILED']);
  });

  it('treats a thrown removal error like a refusal and continues', async () => {
    const deps = makeDeps({
      findAccountsToRemove: mock(async () => [row('u1'), row('u2')]),
      removeAccount: mock(async (r: InactiveAccountRow) => {
        if (r.id === 'u1') throw new Error('db down');
        return { ok: true as const };
      }),
    });

    const result = await runInactiveAccountRemoval(deps, NOW);

    expect(result.removed).toBe(1);
    expect(result.refused).toBe(1);
    expect(result.failures).toEqual(['remove u1: db down']);
  });
});

/**
 * The exemptions in the two production sweep queries.
 *
 * Every test above replaces these implementations wholesale, so the predicates
 * that decide WHOSE ACCOUNT GETS DELETED were reached by nothing. The one test
 * that covered the banned-account case was an integration test aimed at
 * `DELETE /cron/inactive-accounts`, a route that no longer exists; it staged
 * its fixture through a column migration 115 dropped, and it early-returned
 * without CRON_AUTH_TOKEN, which is always, locally. It was removed and the
 * guarantee moved here, where it runs on every gate (D-032).
 */
describe('exemptions in the production queries', () => {
  const EXEMPTIONS: Array<[string, string]> = [
    // Removing a banned user's row erases the ban while their Firebase
    // account lives on, so they can sign up again with the same email.
    ['a banned account', 'disabled_at IS NULL'],
    [
      'an account on a manual premium override',
      'manual_premium_override = FALSE',
    ],
    ['an account with a live subscription', "status IN ('active')"],
  ];

  it.each(EXEMPTIONS)('never NOTICES %s', async (_case, clause) => {
    const { sql, calls } = createFakeSql();

    await defaultInactiveAccountRemovalDeps(sql).findAccountsToNotice(
      new Date('2025-07-30T00:00:00Z'),
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].text).toContain(clause);
  });

  // The notice only starts the clock. Every qualifier is re-applied at removal
  // time, so an account that was banned or resubscribed during the 30-day
  // window is dropped rather than removed on a stale decision.
  it.each(EXEMPTIONS)('never REMOVES %s', async (_case, clause) => {
    const { sql, calls } = createFakeSql();

    await defaultInactiveAccountRemovalDeps(sql).findAccountsToRemove(
      new Date('2026-06-30T00:00:00Z'),
      new Date('2025-07-30T00:00:00Z'),
      MAX_REMOVALS_PER_RUN,
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].text).toContain(clause);
  });

  it('removes in notice order and honours the per-run cap', async () => {
    const { sql, calls } = createFakeSql();

    await defaultInactiveAccountRemovalDeps(sql).findAccountsToRemove(
      new Date('2026-06-30T00:00:00Z'),
      new Date('2025-07-30T00:00:00Z'),
      MAX_REMOVALS_PER_RUN,
    );

    // Oldest notice first, so a cut-short batch resumes where it left off
    // rather than starving the same accounts every night.
    expect(calls[0].text).toContain('ORDER BY removal_notice_sent_at');
    expect(calls[0].values).toContain(MAX_REMOVALS_PER_RUN);
  });

  it('stamps the notice against the one account it was given', async () => {
    const { sql, calls } = createFakeSql();

    await defaultInactiveAccountRemovalDeps(sql).recordNoticeSent('user-1');

    // Scoped by id. A stamp that went wider would start the removal clock for
    // accounts that were never noticed, and the notice is what the Privacy
    // Policy promises before anything is deleted.
    expect(calls).toHaveLength(1);
    expect(calls[0].text).toContain('SET removal_notice_sent_at = NOW()');
    expect(calls[0].text).toContain('WHERE id = ?');
    expect(calls[0].values).toEqual(['user-1']);
  });

  it('only rescinds a notice the user actually signed in after', async () => {
    const { sql, calls } = createFakeSql();

    await defaultInactiveAccountRemovalDeps(sql).rescindStaleNotices();

    expect(calls[0].text).toContain('last_login > removal_notice_sent_at');
  });
});
