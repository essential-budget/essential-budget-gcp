/**
 * The annual receipt recap announcement (`receipt-recap-announce`).
 *
 * This job is the one scheduled job that CONTACTS users. Everything else in
 * the schedule moves rows around; this one puts a notification in front of a
 * person and may push it to their phone. That makes the opt-in check the most
 * important line in the file, and it was covered only by an integration suite
 * the core gate skips.
 *
 * The recap computation itself lives in
 * `services/__tests__/receipt-recap.compute.test.ts`. What is pinned here is
 * who gets contacted, about which year, and what happens when one user's
 * announcement fails.
 *
 * Collaborators are injected, never `mock.module` (process-global in Bun).
 */

import { describe, expect, it } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

import type { Sql } from 'postgres';

const { runReceiptRecapAnnounceJob } = await import(
  '../receipt-recap-announce.job'
);

/** 2027, so the recap year under test is 2026. */
const NOW = new Date(Date.UTC(2027, 0, 15, 9, 0, 0));

interface Candidate {
  user_id: string;
  push_enabled?: boolean;
  types?: Record<string, unknown>;
}

interface RecapSql {
  sql: Sql;
  cursors: unknown[];
  /** [pgUserId, yearStart, yearEnd] per best-budget lookup. */
  budgetLookups: Array<[unknown, unknown, unknown]>;
}

/** Types value that opts the user in to the in-app channel. */
const OPTED_IN = { receipt_recap_annual: { inApp: true, push: false } };

function createRecapSql(
  pages: Candidate[][],
  budgets: Record<
    string,
    { budget_id: string; budget_name: string; n: number }
  >,
): RecapSql {
  const cursors: unknown[] = [];
  const budgetLookups: Array<[unknown, unknown, unknown]> = [];
  let page = 0;

  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim();

    if (text.includes('FROM users u')) {
      cursors.push(values[0]);
      const candidates = pages[page] ?? [];
      page += 1;
      return Promise.resolve(
        candidates.map((c) => ({
          user_id: c.user_id,
          push_enabled: c.push_enabled ?? false,
          types: c.types ?? OPTED_IN,
        })),
      );
    }
    if (text.includes('FROM receipts r')) {
      budgetLookups.push([values[0], values[1], values[2]]);
      const best = budgets[values[0] as string];
      return Promise.resolve(best ? [best] : []);
    }
    throw new Error(`unexpected query: ${text}`);
  };

  return { sql: sql as unknown as Sql, cursors, budgetLookups };
}

function recapDeps(
  pages: Candidate[][],
  budgets: Record<
    string,
    { budget_id: string; budget_name: string; n: number }
  > = {},
  overrides: Partial<{ created: boolean; now: () => Date }> = {},
) {
  const recap = createRecapSql(pages, budgets);
  const announced: Array<
    [string, Record<string, unknown>, string | undefined]
  > = [];
  return {
    ...recap,
    announced,
    deps: {
      sql: recap.sql,
      createAnnouncement: async (
        pgUserId: string,
        data: { budgetId: string; year: string } & Record<string, unknown>,
        firebaseUid?: string,
      ) => {
        announced.push([pgUserId, data, firebaseUid]);
        return overrides.created ?? true;
      },
      getFirebaseUid: async (pgUserId: string) => `fb-${pgUserId}`,
      now: overrides.now ?? (() => new Date(NOW)),
    },
  };
}

const BEST = { budget_id: 'b1', budget_name: 'Household', n: 42 };

describe('which year it recaps', () => {
  it('announces the year that just ended, not the one in progress', async () => {
    const { deps, announced } = recapDeps([[{ user_id: 'u1' }], []], {
      u1: BEST,
    });

    const result = await runReceiptRecapAnnounceJob(deps);

    // Running on 15 Jan 2027 recaps 2026. Announcing 2027 two weeks in would
    // be a recap of almost nothing.
    expect(result.year).toBe('2026');
    expect(announced[0][1].year).toBe('2026');
  });

  it('bounds the receipt lookup to that calendar year', async () => {
    const { deps, budgetLookups } = recapDeps([[{ user_id: 'u1' }], []], {
      u1: BEST,
    });

    await runReceiptRecapAnnounceJob(deps);

    expect(budgetLookups[0][1]).toBe('2026-01-01');
    expect(budgetLookups[0][2]).toBe('2027-01-01');
  });

  it('reads the year in UTC, so a late-night run near new year does not slip', async () => {
    // 23:30 on 31 Dec local in a negative-offset zone is already 1 Jan UTC.
    const { deps } = recapDeps(
      [[], []],
      {},
      {
        now: () => new Date(Date.UTC(2027, 0, 1, 3, 30, 0)),
      },
    );

    const result = await runReceiptRecapAnnounceJob(deps);

    expect(result.year).toBe('2026');
  });
});

describe('who gets contacted', () => {
  // The single most important line in the job. A user who turned this
  // notification off must not be messaged, and the failure is invisible to us
  // and very visible to them.
  it('never announces to a user with every channel off', async () => {
    const { deps, announced } = recapDeps(
      [
        [
          {
            user_id: 'u1',
            push_enabled: false,
            types: { receipt_recap_annual: { inApp: false, push: false } },
          },
        ],
        [],
      ],
      { u1: BEST },
    );

    const result = await runReceiptRecapAnnounceJob(deps);

    expect(announced).toEqual([]);
    expect(result.announced).toBe(0);
    expect(result.skipped).toBe(1);
  });

  it('announces to a user who kept the in-app channel', async () => {
    const { deps, announced } = recapDeps([[{ user_id: 'u1' }], []], {
      u1: BEST,
    });

    const result = await runReceiptRecapAnnounceJob(deps);

    expect(announced).toHaveLength(1);
    expect(result.announced).toBe(1);
  });

  it('announces when only push is on and the device allows it', async () => {
    const { deps, announced } = recapDeps(
      [
        [
          {
            user_id: 'u1',
            push_enabled: true,
            types: { receipt_recap_annual: { inApp: false, push: true } },
          },
        ],
        [],
      ],
      { u1: BEST },
    );

    await runReceiptRecapAnnounceJob(deps);

    expect(announced).toHaveLength(1);
  });

  it('does not treat a push preference as consent when no device is enabled', async () => {
    const { deps, announced } = recapDeps(
      [
        [
          {
            user_id: 'u1',
            push_enabled: false,
            types: { receipt_recap_annual: { inApp: false, push: true } },
          },
        ],
        [],
      ],
      { u1: BEST },
    );

    await runReceiptRecapAnnounceJob(deps);

    expect(announced).toEqual([]);
  });

  it('skips a user with no eligible receipts that year', async () => {
    const { deps, announced } = recapDeps([[{ user_id: 'u1' }], []], {});

    const result = await runReceiptRecapAnnounceJob(deps);

    // A recap of nothing is worse than no recap.
    expect(announced).toEqual([]);
    expect(result.skipped).toBe(1);
    expect(result.processed).toBe(1);
  });

  it('counts a declined announcement as skipped, not announced', async () => {
    const { deps } = recapDeps(
      [[{ user_id: 'u1' }], []],
      { u1: BEST },
      {
        created: false,
      },
    );

    const result = await runReceiptRecapAnnounceJob(deps);

    // The repository returns false when the user already has this year's
    // announcement, which is what makes a re-run safe.
    expect(result.announced).toBe(0);
    expect(result.skipped).toBe(1);
  });
});

describe('what it announces', () => {
  it('names the budget with the most receipts and how many', async () => {
    const { deps, announced } = recapDeps([[{ user_id: 'u1' }], []], {
      u1: BEST,
    });

    await runReceiptRecapAnnounceJob(deps);

    expect(announced[0][1]).toEqual({
      budgetId: 'b1',
      budgetName: 'Household',
      year: '2026',
      receiptsScanned: 42,
    });
  });

  it('routes the push to the user own device', async () => {
    const { deps, announced } = recapDeps([[{ user_id: 'u1' }], []], {
      u1: BEST,
    });

    await runReceiptRecapAnnounceJob(deps);

    // The Firebase uid is the SSE/push routing key. The wrong one here sends
    // one user's recap to another user's phone.
    expect(announced[0][0]).toBe('u1');
    expect(announced[0][2]).toBe('fb-u1');
  });
});

describe('sweeping every user', () => {
  it('pages with a cursor that advances past the last user it read', async () => {
    const { deps, cursors } = recapDeps(
      [[{ user_id: 'u1' }, { user_id: 'u2' }], [{ user_id: 'u3' }], []],
      { u1: BEST, u2: BEST, u3: BEST },
    );

    const result = await runReceiptRecapAnnounceJob(deps);

    expect(cursors).toEqual([
      '00000000-0000-0000-0000-000000000000',
      'u2',
      'u3',
    ]);
    expect(result.processed).toBe(3);
  });

  // One user's failure must not end the sweep. Aborting would silently deny
  // every user after them in id order their recap, year after year.
  it('records a failure and carries on to the next user', async () => {
    const recap = createRecapSql([[{ user_id: 'u1' }, { user_id: 'u2' }], []], {
      u1: BEST,
      u2: BEST,
    });
    const announced: string[] = [];

    const result = await runReceiptRecapAnnounceJob({
      sql: recap.sql,
      createAnnouncement: async (pgUserId: string) => {
        if (pgUserId === 'u1') throw new Error('notification store down');
        announced.push(pgUserId);
        return true;
      },
      getFirebaseUid: async () => null,
      now: () => new Date(NOW),
    });

    expect(result.failed).toBe(1);
    expect(result.announced).toBe(1);
    expect(announced).toEqual(['u2']);
  });

  it('announces without a firebase uid when the user has no device', async () => {
    const recap = createRecapSql([[{ user_id: 'u1' }], []], { u1: BEST });
    const uids: Array<string | undefined> = [];

    await runReceiptRecapAnnounceJob({
      sql: recap.sql,
      createAnnouncement: async (_id, _data, firebaseUid) => {
        uids.push(firebaseUid);
        return true;
      },
      getFirebaseUid: async () => null,
      now: () => new Date(NOW),
    });

    // In-app still works with no push route, so a missing uid must not stop
    // the announcement.
    expect(uids).toEqual([undefined]);
  });

  it('stops and reports hasMore when the time budget is spent', async () => {
    let call = 0;
    const start = NOW.getTime();
    const { deps } = recapDeps(
      [[{ user_id: 'u1' }], [{ user_id: 'u2' }], []],
      { u1: BEST, u2: BEST },
      {
        now: () => {
          const offset = call < 3 ? 0 : 70_000;
          call += 1;
          return new Date(start + offset);
        },
      },
    );

    const result = await runReceiptRecapAnnounceJob(deps);

    expect(result.hasMore).toBe(true);
  });
});
