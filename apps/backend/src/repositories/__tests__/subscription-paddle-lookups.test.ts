/**
 * What the subscription repository's statements SAY, pinned without a
 * database. Three things live here, all of them silent when they are wrong:
 *
 *  1. the two Paddle-keyed lookups the recovery paths depend on (D-059,
 *     D-068). Neither can key on the Firebase UID the rest of the webhook path
 *     uses: a Paddle adjustment carries no `custom_data`, and the hourly sweep
 *     starts from local rows rather than from a request. Get either wrong and
 *     the chargeback finds no user and logs "not found", while the sweep either
 *     re-reads the same page forever or skips rows.
 *  2. the guarded write (`SubscriptionWriteGuard`), which must reach the
 *     database as a predicate rather than as a pre-flight read.
 *  3. the pending-cancellation flag (D-061), whose whole defect was a value
 *     that the code computed, logged, and then dropped between the caller and
 *     the SQL - so an assertion about the STATEMENT is exactly the missing one.
 *
 * The SQL client is injected through the repository's `transactionClient`
 * seam, so the queries are asserted without a database. What the statements
 * then DO to a real row is proven in the integration suite, because only
 * PostgreSQL can answer that.
 */

import { describe, it, expect } from 'bun:test';

process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';

const {
  createSubscriptionRepository,
  PADDLE_CANCELED_STATUS,
  RECHECKABLE_SUBSCRIPTION_STATUSES,
  SUBSCRIPTION_CURSOR_START,
} = await import('../subscription.repository');

interface CapturedQuery {
  sql: string;
  params: unknown[];
}

function makeRepo(resultQueue: unknown[][]) {
  const captured: CapturedQuery[] = [];
  const mockSql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    captured.push({ sql: strings.join(' $param '), params: values });
    return Promise.resolve(resultQueue.shift() ?? []);
  };
  const repo = createSubscriptionRepository({
    transactionClient: mockSql as never,
    suppressEvents: true,
  });
  return { repo, captured };
}

/**
 * Statement text with runs of whitespace collapsed, so an assertion about what
 * the SQL SAYS cannot break on how the template is indented.
 */
function normalize(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim();
}

/**
 * How many parameters the statement's WHERE clause binds. Counted from the
 * statement itself rather than hard-coded, so adding a predicate cannot leave
 * an assertion quietly inspecting the wrong slice of the parameter list.
 */
function guardBindCount(query: CapturedQuery): number {
  const where = query.sql.split(/\bWHERE\b/).pop() ?? '';
  return where.split('$param').length - 1;
}

const DB_ROW = {
  id: '11111111-1111-1111-1111-111111111111',
  user_id: '22222222-2222-2222-2222-222222222222',
  firebase_uid: 'fb-1',
  email: 'a@example.com',
  subscription_id: 'sub_1',
  status: 'active',
  cancel_at_period_end: false,
};

describe('SubscriptionRepository.findByPaddleIds', () => {
  it('maps the row onto the Paddle recovery shape', async () => {
    const { repo, captured } = makeRepo([[DB_ROW]]);

    const row = await repo.findByPaddleIds({
      subscriptionId: 'sub_1',
      customerId: 'ctm_1',
    });

    expect(row).toEqual({
      rowId: DB_ROW.id,
      pgUserId: DB_ROW.user_id,
      firebaseUid: 'fb-1',
      email: 'a@example.com',
      paddleSubscriptionId: 'sub_1',
      status: 'active',
      cancelAtPeriodEnd: false,
    });
    // Both Paddle ids are bound; the join supplies the identity the caller
    // needs (pgUserId for writes, firebaseUid for SSE only).
    expect(captured[0].params).toContain('sub_1');
    expect(captured[0].params).toContain('ctm_1');
    expect(captured[0].sql).toContain('INNER JOIN users');
  });

  it('carries the stored pending cancellation onto the row (D-061)', async () => {
    // The convergence compares this to Paddle's `scheduled_change`; a lookup
    // that did not select it would leave the flag with no repair path.
    const { repo, captured } = makeRepo([
      [{ ...DB_ROW, cancel_at_period_end: true }],
    ]);

    const row = await repo.findByPaddleIds({ subscriptionId: 'sub_1' });

    expect(row?.cancelAtPeriodEnd).toBe(true);
    expect(captured[0].sql).toContain('s.cancel_at_period_end');
  });

  it('returns null when neither Paddle id is known, without querying', async () => {
    const { repo, captured } = makeRepo([]);

    expect(
      await repo.findByPaddleIds({ subscriptionId: null, customerId: null }),
    ).toBeNull();
    expect(
      await repo.findByPaddleIds({ subscriptionId: '', customerId: undefined }),
    ).toBeNull();
    expect(captured).toHaveLength(0);
  });

  it('still matches on the customer id alone', async () => {
    const { repo, captured } = makeRepo([
      [{ ...DB_ROW, subscription_id: null }],
    ]);

    const row = await repo.findByPaddleIds({ customerId: 'ctm_1' });

    expect(row?.paddleSubscriptionId).toBeNull();
    expect(captured[0].params).toContain('ctm_1');
  });

  it('returns null when the lookup finds nothing', async () => {
    const { repo } = makeRepo([[]]);

    expect(await repo.findByPaddleIds({ subscriptionId: 'sub_x' })).toBeNull();
  });
});

describe('SubscriptionRepository.listSubscriptionsForRecheck', () => {
  it('pages by primary key over Paddle-backed, still-live subscriptions', async () => {
    const { repo, captured } = makeRepo([[DB_ROW]]);

    const rows = await repo.listSubscriptionsForRecheck({
      afterId: SUBSCRIPTION_CURSOR_START,
      limit: 100,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].rowId).toBe(DB_ROW.id);
    expect(captured[0].params).toEqual([
      [...RECHECKABLE_SUBSCRIPTION_STATUSES],
      SUBSCRIPTION_CURSOR_START,
      100,
    ]);
    // A row with no Paddle subscription id cannot be re-read from Paddle,
    // and ordering by id is what makes the cursor a rotation.
    expect(captured[0].sql).toContain('s.subscription_id IS NOT NULL');
    expect(captured[0].sql).toContain('ORDER BY s.id');
  });

  it('reads the pending-cancellation flag the sweep converges (D-061)', async () => {
    const { repo, captured } = makeRepo([
      [{ ...DB_ROW, cancel_at_period_end: true }],
    ]);

    const rows = await repo.listSubscriptionsForRecheck({
      afterId: SUBSCRIPTION_CURSOR_START,
      limit: 100,
    });

    expect(rows[0].cancelAtPeriodEnd).toBe(true);
    expect(captured[0].sql).toContain('s.cancel_at_period_end');
  });

  it('never re-reads a canceled or free row (nothing left to downgrade)', () => {
    expect([...RECHECKABLE_SUBSCRIPTION_STATUSES]).toEqual([
      'active',
      'trialing',
      'past_due',
      'paused',
    ]);
  });

  it('returns an empty page at the end of the rotation', async () => {
    const { repo } = makeRepo([[]]);

    expect(
      await repo.listSubscriptionsForRecheck({ afterId: 'x', limit: 100 }),
    ).toEqual([]);
  });
});

/**
 * The guarded write (`SubscriptionWriteGuard`).
 *
 * These pin the STATEMENT: that the caller's snapshot reaches the SQL as a
 * predicate rather than as a pre-flight read, and that an omitted status or
 * tier is bound as NULL instead of riding EXCLUDED's insert default. What the
 * statement then DOES to a real row is proven in
 * `integration-tests/paddle-recovery.test.ts`, because only PostgreSQL can
 * answer that.
 */
describe('SubscriptionRepository.upsert (guarded writes)', () => {
  const EXISTING_ROW = {
    id: '33333333-3333-3333-3333-333333333333',
    user_id: DB_ROW.user_id,
    subscription_id: 'sub_A',
    status: 'active',
    tier: 'premium',
  };

  /** findByUserId, then the upsert, then the SSE firebase_uid lookup. */
  function makeUpsertRepo(upsertResult: unknown[]) {
    return makeRepo([[EXISTING_ROW], upsertResult, [{ firebase_uid: 'fb-1' }]]);
  }

  it('embeds the snapshot in the statement instead of checking first', async () => {
    const { repo, captured } = makeUpsertRepo([
      { ...EXISTING_ROW, status: 'canceled', tier: 'free' },
    ]);

    const written = await repo.upsert(
      { user_id: DB_ROW.user_id, status: 'canceled', tier: 'free' },
      { paddleSubscriptionId: 'sub_A', status: 'active' },
    );

    expect(written).not.toBeNull();
    const upsertSql = captured[1].sql;
    // The guard is a predicate on the UPDATE, so a row that moved in between
    // is excluded by the database rather than by an earlier read.
    expect(upsertSql).toContain('ON CONFLICT (user_id) DO UPDATE SET');
    expect(upsertSql).toContain('subscriptions.subscription_id =');
    expect(upsertSql).toContain('subscriptions.status =');
    expect(captured[1].params).toContain('sub_A');
  });

  it('returns null, and publishes nothing, when the guard matched no row', async () => {
    const { repo, captured } = makeUpsertRepo([]);

    const written = await repo.upsert(
      { user_id: DB_ROW.user_id, status: 'canceled', tier: 'free' },
      { paddleSubscriptionId: 'sub_A', status: 'active' },
    );

    expect(written).toBeNull();
    // findByUserId + the guarded upsert, and no SSE identity lookup after it.
    expect(captured).toHaveLength(2);
  });

  it('does not write at all when the guarded row no longer exists', async () => {
    const { repo, captured } = makeRepo([[]]);

    const written = await repo.upsert(
      { user_id: DB_ROW.user_id, status: 'canceled', tier: 'free' },
      { paddleSubscriptionId: 'sub_A', status: 'active' },
    );

    expect(written).toBeNull();
    expect(captured).toHaveLength(1);
  });

  it('leaves an unguarded write unconstrained', async () => {
    const { repo, captured } = makeUpsertRepo([
      { ...EXISTING_ROW, status: 'canceled', tier: 'free' },
    ]);

    await repo.upsert({
      user_id: DB_ROW.user_id,
      status: 'canceled',
      tier: 'free',
    });

    // Every guard bind is null, so no predicate can exclude anything: a signed
    // webhook has present-tense authority over the row. The guard binds are
    // the tail of the parameter list (everything the WHERE clause binds),
    // counted from the statement itself so adding a predicate cannot make this
    // assertion quietly check the wrong slice.
    const guardParams = captured[1].params.slice(-guardBindCount(captured[1]));
    expect(guardParams.length).toBeGreaterThan(0);
    expect(guardParams.every((p) => p === null)).toBe(true);
  });

  it('refuses money older than the ending of the subscription it names', async () => {
    // The money path's replay guard (D-068). The predicate has to name every
    // escape, or a chargeback the hourly job replays an hour later would
    // silently re-grant premium.
    const { repo, captured } = makeUpsertRepo([EXISTING_ROW]);
    const paidAt = new Date('2026-07-01T00:00:00.000Z');

    await repo.upsert(
      {
        user_id: DB_ROW.user_id,
        subscription_id: 'sub_A',
        status: 'active',
        tier: 'premium',
      },
      { payment: { subscriptionId: 'sub_A', paidAt } },
    );

    const upsertSql = captured[1].sql;
    // A row that is not currently entitled needs money newer than its ending;
    // "currently entitled" is exactly "premium_lapsed_at is not stamped", so
    // this also covers a `past_due` row an old replay would otherwise flip
    // back to premium.
    expect(upsertSql).toContain('subscriptions.premium_lapsed_at IS NULL');
    expect(upsertSql).toContain('GREATEST(subscriptions.canceled_at,');
    expect(captured[1].params).toContain(paidAt);
  });

  it('refuses money that would move the subscription id backward', async () => {
    // The identity guard. `subscriptions.subscription_id` is what the hourly
    // sweep re-reads from Paddle, so letting a replayed payment for a REPLACED
    // subscription overwrite it points the sweep at a dead id - and the
    // sweep's own guard then matches the corrupted row and cancels a paying
    // customer. Moving it takes money newer than the evidence behind the id
    // already stored (migration 130).
    const { repo, captured } = makeUpsertRepo([EXISTING_ROW]);
    const paidAt = new Date('2026-07-01T00:00:00.000Z');

    await repo.upsert(
      {
        user_id: DB_ROW.user_id,
        subscription_id: 'sub_OLD',
        status: 'active',
        tier: 'premium',
      },
      { payment: { subscriptionId: 'sub_OLD', paidAt } },
    );

    const upsertSql = normalize(captured[1].sql);
    // The identity moves only when the money outranks the stored evidence.
    expect(upsertSql).toContain(
      'OR subscriptions.subscription_id = $param ' +
        'OR $param ::timestamptz > subscriptions.subscription_evidence_at',
    );
    // ...and a winning write advances that clock, forward only.
    expect(upsertSql).toContain(
      'subscription_evidence_at = CASE WHEN $param ::text IS NOT NULL ' +
        'THEN GREATEST( $param ::timestamptz, subscriptions.subscription_evidence_at)',
    );
    expect(captured[1].params).toContain('sub_OLD');
  });

  it('stamps the identity clock for a present-tense writer of the id', async () => {
    // A signed webhook that names the subscription is the freshest possible
    // evidence for it, so the clock is NOW() rather than a payment moment. A
    // write that does not name a subscription leaves the clock alone: it did
    // not establish an identity, so it must not vouch for one.
    const { repo, captured } = makeUpsertRepo([EXISTING_ROW]);

    await repo.upsert({
      user_id: DB_ROW.user_id,
      subscription_id: 'sub_B',
      status: 'active',
      tier: 'premium',
    });

    expect(normalize(captured[1].sql)).toContain(
      'WHEN EXCLUDED.subscription_id IS NOT NULL THEN NOW() ' +
        'ELSE subscriptions.subscription_evidence_at',
    );
  });

  it('still INSERTs a first subscription payment, which no row can be stale against', async () => {
    // The snapshot guard refuses to write when the row it decided about is
    // gone. The payment guard makes no such claim: a user paying for the
    // first time has no subscriptions row yet, and a row that does not exist
    // has no revoked entitlement to resurrect.
    const { repo, captured } = makeRepo([
      [],
      [EXISTING_ROW],
      [{ firebase_uid: 'fb-1' }],
    ]);

    const written = await repo.upsert(
      { user_id: DB_ROW.user_id, status: 'active', tier: 'premium' },
      { payment: { subscriptionId: 'sub_A', paidAt: new Date() } },
    );

    expect(written).not.toBeNull();
    expect(captured).toHaveLength(3);
  });

  it('binds an omitted status or tier as NULL rather than the insert default', async () => {
    const { repo, captured } = makeUpsertRepo([EXISTING_ROW]);

    await repo.upsert({ user_id: DB_ROW.user_id, status: 'past_due' });

    // EXCLUDED.tier is the INSERT row's 'free' default and can never be NULL,
    // so COALESCE against it would silently downgrade an existing row. The
    // update clause binds the caller's value instead.
    expect(captured[1].sql).not.toContain('COALESCE(EXCLUDED.tier');
    expect(captured[1].sql).not.toContain('COALESCE(EXCLUDED.status');
    expect(captured[1].sql).toContain('subscriptions.tier)');
  });
});

/**
 * The pending-cancellation flag (defect D-061).
 *
 * The webhook computed `cancelAtPeriodEnd`, logged it, and handed it to
 * `upsert` - which built its column map without the key, so the value never
 * reached a statement and the "Will cancel on ..." row could not render for
 * anyone. Every assertion below is therefore about the statement itself; the
 * effect on a real row (including the ON CONFLICT rules that clear it) is
 * proven in `integration-tests/subscription-pending-cancellation.test.ts`.
 */
describe('SubscriptionRepository.upsert (pending cancellation, D-061)', () => {
  const EXISTING_ROW = {
    id: '44444444-4444-4444-4444-444444444444',
    user_id: DB_ROW.user_id,
    subscription_id: 'sub_A',
    status: 'active',
    tier: 'premium',
    cancel_at_period_end: false,
  };

  function makeUpsertRepo(upsertResult: unknown[]) {
    return makeRepo([[EXISTING_ROW], upsertResult, [{ firebase_uid: 'fb-1' }]]);
  }

  it('carries a scheduled cancellation into the write and back out', async () => {
    const { repo, captured } = makeUpsertRepo([
      { ...EXISTING_ROW, cancel_at_period_end: true },
    ]);

    const written = await repo.upsert({
      user_id: DB_ROW.user_id,
      status: 'active',
      tier: 'premium',
      cancelAtPeriodEnd: true,
    });

    expect(captured[1].params).toContain(true);
    expect(captured[1].sql).toContain('cancel_at_period_end');
    // The round trip is the point: the API serializes what comes back here.
    expect(written?.cancelAtPeriodEnd).toBe(true);
  });

  it('binds an explicit FALSE instead of losing it as "omitted"', async () => {
    // Paddle sends `subscription.updated` when a scheduled change is REMOVED
    // as well as when it is created, so `false` is a statement, not an
    // absence. A `||` fallback (the shape every other field in the map uses)
    // would collapse it to undefined and strand the banner on `true` forever.
    const { repo, captured } = makeUpsertRepo([EXISTING_ROW]);

    await repo.upsert({
      user_id: DB_ROW.user_id,
      status: 'active',
      cancelAtPeriodEnd: false,
    });

    expect(captured[1].params).toContain(false);
  });

  it('states nothing when the caller says nothing', async () => {
    const { repo, captured } = makeUpsertRepo([EXISTING_ROW]);

    await repo.upsert({ user_id: DB_ROW.user_id, status: 'past_due' });

    // No bind is `false` here: an omitted flag must not read as "no
    // cancellation is scheduled", or the hourly sweep's past_due convergence
    // would quietly cancel the user's pending cancellation.
    expect(captured[1].params).not.toContain(false);
    expect(normalize(captured[1].sql)).toContain(
      'ELSE subscriptions.cancel_at_period_end END',
    );
  });

  it('never COALESCEs against EXCLUDED, whose value is the NOT NULL default', async () => {
    const { repo, captured } = makeUpsertRepo([EXISTING_ROW]);

    await repo.upsert({ user_id: DB_ROW.user_id, status: 'past_due' });

    // The column is NOT NULL DEFAULT FALSE (migration 131), so
    // EXCLUDED.cancel_at_period_end is FALSE - never NULL - on a partial
    // update, exactly the trap status/tier fall into.
    expect(captured[1].sql).not.toContain(
      'COALESCE(EXCLUDED.cancel_at_period_end',
    );
  });

  it('clears the flag when the write moves the row to a different subscription', async () => {
    const { repo, captured } = makeUpsertRepo([EXISTING_ROW]);

    await repo.upsert({
      user_id: DB_ROW.user_id,
      subscriptionId: 'sub_B',
      status: 'active',
      tier: 'premium',
    });

    // A resubscribe mints a new Paddle id and inherits no scheduled change.
    expect(normalize(captured[1].sql)).toContain(
      'WHEN EXCLUDED.subscription_id IS NOT NULL ' +
        'AND EXCLUDED.subscription_id IS DISTINCT FROM subscriptions.subscription_id ' +
        'THEN FALSE',
    );
  });

  it('clears the flag on the terminal canceled status', async () => {
    const { repo, captured } = makeUpsertRepo([
      { ...EXISTING_ROW, status: PADDLE_CANCELED_STATUS },
    ]);

    await repo.upsert({
      user_id: DB_ROW.user_id,
      status: PADDLE_CANCELED_STATUS,
      tier: 'free',
    });

    // Nothing is "scheduled" once it has happened. The status vocabulary is
    // the shared constant, so the statement and the lifecycle policy cannot
    // drift apart.
    expect(normalize(captured[1].sql)).toContain(
      'WHEN COALESCE( $param ::text, subscriptions.status) = $param THEN FALSE',
    );
    expect(captured[1].params).toContain(PADDLE_CANCELED_STATUS);
  });
});

describe('SubscriptionRepository.findOrCreateForUser', () => {
  it('returns the existing row without writing anything', async () => {
    const { repo, captured } = makeRepo([
      [{ id: 'row-1', user_id: DB_ROW.user_id, status: 'active' }],
    ]);

    const subscription = await repo.findOrCreateForUser(DB_ROW.user_id);

    expect(subscription?.status).toBe('active');
    expect(captured).toHaveLength(1);
  });

  it('creates a free row that states nothing beyond free', async () => {
    // Its own lookup, then the upsert's own lookup, then the write, then the
    // SSE identity read.
    const { repo, captured } = makeRepo([
      [],
      [],
      [{ id: 'row-2', user_id: DB_ROW.user_id, status: 'free', tier: 'free' }],
      [{ firebase_uid: 'fb-1' }],
    ]);

    const subscription = await repo.findOrCreateForUser(DB_ROW.user_id);

    expect(subscription?.tier).toBe('free');
    // Every other field is passed as undefined on purpose, so the INSERT
    // defaults own them and the update clause binds NULL: a placeholder row
    // must not assert a period, a cancellation, or a scheduled cancellation
    // that nobody recorded.
    expect(captured[2].params).not.toContain(true);
    expect(captured[2].params).not.toContain(false);
  });
});

describe('SubscriptionRepository.findByUserId (pending cancellation, D-061)', () => {
  it('selects the column and surfaces it on the frontend shape', async () => {
    // `transformToFrontend` read `cancel_at_period_end` for months while the
    // SELECT never asked for it, so every response said `false`. Selecting the
    // column is half the fix and has no other test that would notice.
    const { repo, captured } = makeRepo([
      [
        {
          id: '55555555-5555-5555-5555-555555555555',
          user_id: DB_ROW.user_id,
          status: 'active',
          tier: 'premium',
          cancel_at_period_end: true,
        },
      ],
    ]);

    const subscription = await repo.findByUserId(DB_ROW.user_id);

    expect(captured[0].sql).toContain('s.cancel_at_period_end');
    expect(subscription?.cancelAtPeriodEnd).toBe(true);
  });
});
