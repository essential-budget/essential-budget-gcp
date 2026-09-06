/**
 * The context capsule builder (support tickets A1, slice B.2; spec §5,
 * milestone R7, R9, S6, S9).
 *
 * The milestone's must-fails: the builder's output keys equal the schema's
 * keys (a field added on one side and not the other fails here); a throwing
 * subscription lookup yields `isPremium: null`, `tier: null`, `_degraded:
 * ['isPremium', 'tier']` and every other field still filled; the errors read
 * goes through the SECURITY DEFINER function `fn_frontend_errors_for_user`
 * (asserted on the statement the default deps issue) and copies no stack.
 *
 * The collaborators are injected; the default-deps case hands the real
 * repositories a recording `sql` tag as `transactionClient`, so the real
 * statements are asserted without a database and without `mock.module`.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import {
  SUPPORT_CONTEXT_FIELDS,
  SupportContextSchema,
} from '@my-eb-app/shared/schemas/support';
import type { FrontendErrorRecord } from '@my-eb-app/shared/schemas';
import {
  buildSupportContext,
  createSupportContextDeps,
  localeFromAcceptLanguage,
  toRecentErrors,
  type SupportContextDeps,
} from '../support-context.service';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-09-05T12:00:00.000Z');
const CLIENT = {
  appVersion: '1.9.1187',
  platform: 'web' as const,
  route: '/budgets',
  locale: 'fr-CA',
  timezone: 'America/Toronto',
};
const HEADERS = { userAgent: 'Mozilla/5.0', acceptLanguage: 'en-GB,en;q=0.8' };

function record(
  minutesAgo: number,
  overrides: Partial<FrontendErrorRecord> = {},
): FrontendErrorRecord {
  return {
    id: `id-${minutesAgo}`,
    error_name: 'TypeError',
    error_message: `boom ${minutesAgo}`,
    error_stack: 'TypeError: boom\n    at BudgetPage',
    component_stack: 'at BudgetPage',
    url: 'https://app.example.com/budgets',
    user_agent: 'Mozilla/5.0',
    app_version: '1.9.1187',
    user_note: null,
    user_reported: false,
    created_at: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(),
    ...overrides,
  };
}

function happyDeps(
  overrides: Partial<SupportContextDeps> = {},
): SupportContextDeps {
  return {
    subscriptionStatus: async () => ({ isPremium: true, tier: 'premium' }),
    userFacts: async () => ({
      createdAt: new Date('2026-08-24T06:00:00.000Z'),
      lastLogin: new Date('2026-09-05T08:00:00.000Z'),
    }),
    plaidFacts: async () => ({
      linked: true,
      lastSyncAt: new Date('2026-09-05T09:00:00.000Z'),
      lastSyncStatus: 'active',
    }),
    budgetCount: async () => 2,
    receiptCount: async () => 14,
    recentErrors: async () => [record(5), record(30)],
    now: () => NOW,
    ...overrides,
  };
}

describe('buildSupportContext', () => {
  it('produces exactly the schema’s keys, in a shape the strict schema parses', async () => {
    const context = await buildSupportContext(
      PG_USER,
      CLIENT,
      HEADERS,
      happyDeps(),
    );

    expect(Object.keys(context).sort()).toEqual(
      [...SUPPORT_CONTEXT_FIELDS, '_degraded'].sort(),
    );
    const parsed = SupportContextSchema.safeParse(context);
    expect(parsed.success).toBe(true);
    expect(context).toEqual({
      appVersion: '1.9.1187',
      platform: 'web',
      route: '/budgets',
      userAgent: 'Mozilla/5.0',
      locale: 'fr-CA',
      timezone: 'America/Toronto',
      isPremium: true,
      tier: 'premium',
      accountAgeDays: 12,
      lastLoginAt: '2026-09-05T08:00:00.000Z',
      plaidLinked: true,
      lastPlaidSyncAt: '2026-09-05T09:00:00.000Z',
      lastPlaidSyncStatus: 'active',
      budgetCount: 2,
      receiptCount: 14,
      recentErrors: [
        {
          errorName: 'TypeError',
          errorMessage: 'boom 5',
          url: 'https://app.example.com/budgets',
          createdAt: record(5).created_at,
        },
        {
          errorName: 'TypeError',
          errorMessage: 'boom 30',
          url: 'https://app.example.com/budgets',
          createdAt: record(30).created_at,
        },
      ],
      _degraded: [],
    });
  });

  it('degrades the subscription fields alone when that lookup throws (R9)', async () => {
    const context = await buildSupportContext(
      PG_USER,
      CLIENT,
      HEADERS,
      happyDeps({
        subscriptionStatus: async () => {
          throw new Error('paddle down');
        },
      }),
    );

    expect(context.isPremium).toBeNull();
    expect(context.tier).toBeNull();
    expect(context._degraded).toEqual(['isPremium', 'tier']);
    expect(context.accountAgeDays).toBe(12);
    expect(context.budgetCount).toBe(2);
    expect(context.recentErrors).toHaveLength(2);
    expect(SupportContextSchema.safeParse(context).success).toBe(true);
  });

  it('degrades every looked-up field when every lookup throws, and the client half survives', async () => {
    const boom = async () => {
      throw new Error('db down');
    };
    const context = await buildSupportContext(
      PG_USER,
      CLIENT,
      HEADERS,
      happyDeps({
        subscriptionStatus: boom,
        userFacts: boom,
        plaidFacts: boom,
        budgetCount: boom,
        receiptCount: boom,
        recentErrors: boom,
      }),
    );

    expect(context._degraded).toEqual([
      'isPremium',
      'tier',
      'accountAgeDays',
      'lastLoginAt',
      'plaidLinked',
      'lastPlaidSyncAt',
      'lastPlaidSyncStatus',
      'budgetCount',
      'receiptCount',
      'recentErrors',
    ]);
    for (const field of context._degraded) {
      expect(context[field as keyof typeof context]).toBeNull();
    }
    expect(context.appVersion).toBe('1.9.1187');
    expect(context.platform).toBe('web');
    expect(context.locale).toBe('fr-CA');
    expect(SupportContextSchema.safeParse(context).success).toBe(true);
  });

  it('copies no stack: recent errors carry the four allowlisted fields only', async () => {
    const context = await buildSupportContext(
      PG_USER,
      CLIENT,
      HEADERS,
      happyDeps(),
    );

    for (const error of context.recentErrors!) {
      expect(Object.keys(error).sort()).toEqual([
        'createdAt',
        'errorMessage',
        'errorName',
        'url',
      ]);
    }
    expect(JSON.stringify(context)).not.toContain('at BudgetPage');
  });

  it('asks the errors read for at most 10 rows, keeps the last 24 hours, caps at 10', async () => {
    const calls: Array<[string, number]> = [];
    const many = Array.from({ length: 12 }, (_, i) => record(i));
    const context = await buildSupportContext(
      PG_USER,
      CLIENT,
      HEADERS,
      happyDeps({
        recentErrors: async (pgUserId, limit) => {
          calls.push([pgUserId, limit]);
          return [record(25 * 60), ...many];
        },
      }),
    );

    expect(calls).toEqual([[PG_USER, 10]]);
    expect(context.recentErrors).toHaveLength(10);
    expect(context.recentErrors!.map((e) => e.errorMessage)).not.toContain(
      `boom ${25 * 60}`,
    );
  });

  it('a missing user row nulls the account fields without degrading; a future created_at clamps to 0 days; no last login is null', async () => {
    const missing = await buildSupportContext(
      PG_USER,
      CLIENT,
      HEADERS,
      happyDeps({ userFacts: async () => null }),
    );
    expect(missing.accountAgeDays).toBeNull();
    expect(missing.lastLoginAt).toBeNull();
    expect(missing._degraded).toEqual([]);

    const fresh = await buildSupportContext(
      PG_USER,
      CLIENT,
      HEADERS,
      happyDeps({
        userFacts: async () => ({
          createdAt: new Date(NOW.getTime() + 60_000),
          lastLogin: null,
        }),
      }),
    );
    expect(fresh.accountAgeDays).toBe(0);
    expect(fresh.lastLoginAt).toBeNull();
  });

  it('maps an unlinked Plaid state with no sync', async () => {
    const context = await buildSupportContext(
      PG_USER,
      CLIENT,
      HEADERS,
      happyDeps({
        plaidFacts: async () => ({
          linked: false,
          lastSyncAt: null,
          lastSyncStatus: null,
        }),
      }),
    );
    expect(context.plaidLinked).toBe(false);
    expect(context.lastPlaidSyncAt).toBeNull();
    expect(context.lastPlaidSyncStatus).toBeNull();
  });

  it('takes locale from the body first, then Accept-Language, else null; route and timezone default to null', async () => {
    const fromHeader = await buildSupportContext(
      PG_USER,
      { appVersion: '1', platform: 'ios' },
      HEADERS,
      happyDeps(),
    );
    expect(fromHeader.locale).toBe('en-GB');
    expect(fromHeader.route).toBeNull();
    expect(fromHeader.timezone).toBeNull();

    const none = await buildSupportContext(
      PG_USER,
      { appVersion: '1', platform: 'android' },
      {},
      happyDeps(),
    );
    expect(none.locale).toBeNull();
    expect(none.userAgent).toBeNull();
  });
});

describe('empty client facts are unknown (code review F7)', () => {
  it("stores null for '' and falls back to Accept-Language for the locale", async () => {
    const context = await buildSupportContext(
      PG_USER,
      { ...CLIENT, route: '', locale: '', timezone: '' },
      HEADERS,
      happyDeps(),
    );
    expect(context.route).toBeNull();
    expect(context.timezone).toBeNull();
    expect(context.locale).toBe('en-GB');
  });
});

describe('localeFromAcceptLanguage', () => {
  it('takes the first tag without its quality', () => {
    expect(localeFromAcceptLanguage('en-GB,en;q=0.8')).toBe('en-GB');
    expect(localeFromAcceptLanguage('fr;q=0.9')).toBe('fr');
    expect(localeFromAcceptLanguage(' de ')).toBe('de');
    expect(localeFromAcceptLanguage('')).toBeNull();
    expect(localeFromAcceptLanguage(undefined)).toBeNull();
  });
});

describe('toRecentErrors', () => {
  it('drops anything older than 24 hours and everything past the cap', () => {
    const rows = [record(24 * 60 + 1), record(24 * 60 - 1), record(1)];
    expect(toRecentErrors(rows, NOW).map((e) => e.errorMessage)).toEqual([
      `boom ${24 * 60 - 1}`,
      'boom 1',
    ]);
    expect(
      toRecentErrors(
        Array.from({ length: 11 }, (_, i) => record(i)),
        NOW,
      ),
    ).toHaveLength(10);
  });
});

describe('createSupportContextDeps (the real collaborators)', () => {
  interface Captured {
    text: string;
    values: unknown[];
  }

  function recordingDeps(rowsFor: (text: string) => unknown[]) {
    const statements: Captured[] = [];
    const collapse = (q: string) => q.replace(/\s+/g, ' ').trim();
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = collapse(strings.join('$'));
      statements.push({ text, values });
      return Promise.resolve(rowsFor(text));
    };
    const deps = createSupportContextDeps(
      { transactionClient: fn as unknown as postgres.TransactionSql },
      { createdAt: NOW, lastLogin: null },
    );
    return { deps, statements };
  }

  it('reads the errors through fn_frontend_errors_for_user with the caller’s id and the limit', async () => {
    const { deps, statements } = recordingDeps((text) =>
      text.startsWith('SELECT * FROM fn_frontend_errors_for_user')
        ? [
            {
              id: 'x',
              error_name: 'TypeError',
              error_message: 'boom',
              error_stack: 'stack',
              component_stack: null,
              url: 'https://app.example.com/',
              user_agent: null,
              app_version: null,
              user_note: null,
              user_reported: false,
              created_at: NOW,
            },
          ]
        : [],
    );

    const records = await deps.recentErrors(PG_USER, 10);

    expect(statements[0]!.text).toBe(
      'SELECT * FROM fn_frontend_errors_for_user($::uuid, $)',
    );
    expect(statements[0]!.values).toEqual([PG_USER, 10]);
    expect(records[0]!.error_message).toBe('boom');
    // The stripping happens in the builder, not in the read.
    expect(toRecentErrors(records, NOW)[0]).toEqual({
      errorName: 'TypeError',
      errorMessage: 'boom',
      url: 'https://app.example.com/',
      createdAt: NOW.toISOString(),
    });
  });

  it('every fact statement is scoped to the caller’s PostgreSQL id and reads counts and timestamps only', async () => {
    const { deps, statements } = recordingDeps((text) => {
      if (text.startsWith('SELECT (SELECT count(*)::int FROM plaid_items')) {
        return [
          { item_count: 1, last_sync_at: NOW, last_sync_status: 'active' },
        ];
      }
      if (text.includes('FROM budget_access ba')) return [{ count: 3 }];
      if (text.includes('FROM receipts r')) return [{ count: 7 }];
      return [];
    });

    expect(await deps.userFacts(PG_USER)).toEqual({
      createdAt: NOW,
      lastLogin: null,
    });
    expect(await deps.plaidFacts(PG_USER)).toEqual({
      linked: true,
      lastSyncAt: NOW,
      lastSyncStatus: 'active',
    });
    expect(await deps.budgetCount(PG_USER)).toBe(3);
    expect(await deps.receiptCount(PG_USER)).toBe(7);

    // No `users` read: the account facts are the caller's (code review F5).
    expect(statements.some((s) => s.text.includes('FROM users u'))).toBe(false);
    expect(statements[0]!.text).toContain(
      'WHERE i.user_id = $::uuid) AS item_count',
    );
    expect(statements[0]!.text).toContain('max(a.last_fetched_at)');
    expect(statements[0]!.text).toContain(
      'ORDER BY i.updated_at DESC, i.id DESC LIMIT 1) AS last_sync_status',
    );
    expect(statements[1]!.text).toBe(
      "SELECT count(*)::int AS count FROM budget_access ba WHERE ba.shared_with_user_id = $::uuid AND ba.permission = 'owner'",
    );
    expect(statements[2]!.text).toBe(
      'SELECT count(*)::int AS count FROM receipts r WHERE r.created_by_user_id = $::uuid',
    );
    for (const statement of statements) {
      expect(statement.values.every((v) => v === PG_USER)).toBe(true);
    }
  });

  it('a missing user row is null, no items is unlinked, and the subscription lookup delegates to the service', async () => {
    const { deps } = recordingDeps((text) =>
      text.startsWith('SELECT (SELECT count(*)::int FROM plaid_items')
        ? [{ item_count: 0, last_sync_at: null, last_sync_status: null }]
        : [],
    );

    expect(await deps.userFacts(PG_USER)).toEqual({
      createdAt: NOW,
      lastLogin: null,
    });
    expect(
      await createSupportContextDeps(undefined, null).userFacts(PG_USER),
    ).toBeNull();
    expect(await deps.plaidFacts(PG_USER)).toEqual({
      linked: false,
      lastSyncAt: null,
      lastSyncStatus: null,
    });
    // The verdict is the subscription service's own (its suite tests it), and
    // several routes-phase files (`budget-analyze-route.test.ts`,
    // `sse-publish-gaps.test.ts`, ...) `mock.module` that service process-wide
    // with a stub that carries `isPremium` only, so in the full run this dep
    // sees the stub. What holds in both worlds, and is all this test claims,
    // is that the dep delegates and resolves to the service's answer.
    const status = await deps.subscriptionStatus(PG_USER);
    expect(typeof status.isPremium).toBe('boolean');
    expect(deps.now()).toBeInstanceOf(Date);
  });
});
