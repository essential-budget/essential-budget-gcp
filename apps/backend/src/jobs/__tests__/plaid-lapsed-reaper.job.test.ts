import {
  describe,
  it,
  expect,
  mock,
  beforeEach,
  afterEach,
  afterAll,
} from 'bun:test';

/**
 * The reaper exists because Plaid bills a monthly subscription per connected
 * Item whatever state it is in, and only /item/remove ends it. These tests pin
 * the four properties that make it safe to run unattended:
 *
 *  - it never reaps a past_due subscription inside Paddle's 30-day dunning
 *    window, so a customer whose retry succeeds does not lose their bank
 *    connections;
 *  - a CANCELED subscription's leftover rows (kept when Plaid did not confirm
 *    removal at cancellation) are retried immediately, with no grace: dunning
 *    is over, so there is nothing to race (D-013);
 *  - a pre-existing lapse is adopted with a fresh grace period rather than
 *    reaped on the first run;
 *  - an Item Plaid did not confirm as removed keeps its local row, because the
 *    access token is the only way to stop the charge.
 */

const sqlCalls: string[] = [];
let lapsedRows: unknown[] = [];

const sqlMock = mock((strings: TemplateStringsArray, ...values: unknown[]) => {
  const text = strings.join('?');
  sqlCalls.push(text.replace(/\s+/g, ' ').trim());
  void values;
  if (text.includes('FROM users')) return Promise.resolve(lapsedRows);
  return Promise.resolve([]);
});

const createNotification = mock(
  async (
    _pgUserId: string,
    _type: string,
    _data: Record<string, unknown>,
    _firebaseUid?: string,
  ) => ({ id: 'n1' }),
);
const removeConnections = mock(
  async (_pgUserId: string, _options: { keepOnRemoteFailure: boolean }) => ({
    removed: 1,
    retained: 0,
    failures: [] as string[],
  }),
);

// Both overrides are gated on reaperMockActive and delegate to the real
// bindings after this file's afterAll: bun's mock.module live-patches the
// namespace process-wide with no unmock, so an un-gated stub here would BE
// db/config (and the notification repository) for every test file that runs
// after this one (D-034's failure class).
let reaperMockActive = true;
afterAll(() => {
  reaperMockActive = false;
});

const realDb = await import('../../db/config');
const realNotificationRepo = await import(
  '../../repositories/notification.repository'
);

mock.module('../../db/config', () => ({
  ...realDb,
  sql: new Proxy(realDb.sql, {
    apply: (target, thisArg, args) =>
      reaperMockActive
        ? (sqlMock as unknown as (...a: unknown[]) => unknown)(...args)
        : Reflect.apply(target, thisArg, args as never[]),
  }),
  // While active, never called here (the teardown is injected below), but the
  // real teardown module now loads through the job's import chain and its
  // named import of `transaction` must resolve.
  transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
    reaperMockActive ? fn(sqlMock) : realDb.transaction(fn),
}));
mock.module('../../repositories/notification.repository', () => ({
  ...realNotificationRepo,
  createNotificationRepository: (
    ...args: Parameters<
      typeof realNotificationRepo.createNotificationRepository
    >
  ) =>
    reaperMockActive
      ? ({ create: createNotification } as unknown as ReturnType<
          typeof realNotificationRepo.createNotificationRepository
        >)
      : realNotificationRepo.createNotificationRepository(...args),
}));
// The teardown service is injected into runPlaidLapsedReaper below, NOT
// module-mocked: mock.module is process-global, so it would replace the
// module for the teardown's own unit suite later in the run.

const {
  runPlaidLapsedReaper: runReaperReal,
  PLAID_LAPSE_GRACE_DAYS,
  PLAID_REMOVAL_WARNING_DAYS,
} = await import('../plaid-lapsed-reaper.job');

/** Stub sender: tests must never depend on RESEND_API_KEY being present. */
const sendEmail = mock(
  async (_message: {
    to: string;
    subject: string;
    html: string;
    text: string;
    idempotencyKey?: string;
  }) => ({ id: 'email-1' }),
);

const runPlaidLapsedReaper = (now: Date) =>
  runReaperReal(now, removeConnections, sendEmail);

const NOW = new Date('2026-07-26T02:30:00Z');

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * 86_400_000);
}

function lapsedUser(over: Record<string, unknown> = {}) {
  return {
    user_id: 'user-1',
    firebase_uid: 'fb-1',
    email: 'lapsed@example.com',
    // The representative lapse: Paddle is still dunning, so the grace rules
    // apply. Canceled-status behavior gets its own tests.
    status: 'past_due',
    premium_lapsed_at: daysAgo(1),
    plaid_removal_warned_at: null,
    item_count: 2,
    ...over,
  };
}

beforeEach(() => {
  sqlCalls.length = 0;
  lapsedRows = [];
  createNotification.mockClear();
  sendEmail.mockClear();
  sendEmail.mockImplementation(async (_message) => ({ id: 'email-1' }));
  removeConnections.mockClear();
  removeConnections.mockImplementation(async () => ({
    removed: 1,
    retained: 0,
    failures: [] as string[],
  }));
});

afterEach(() => {
  mock.restore();
});

describe('grace period', () => {
  it('leaves the grace window comfortably past Paddle 30-day dunning', () => {
    // Reaping inside the window would delete connections for customers Paddle
    // is still recovering, and Paddle's own cancel already removes them.
    expect(PLAID_LAPSE_GRACE_DAYS).toBeGreaterThan(30);
    expect(PLAID_REMOVAL_WARNING_DAYS).toBeLessThan(PLAID_LAPSE_GRACE_DAYS);
  });

  it('reaps nothing while Paddle is still retrying the payment', async () => {
    lapsedRows = [
      lapsedUser({ status: 'past_due', premium_lapsed_at: daysAgo(29) }),
    ];

    const result = await runPlaidLapsedReaper(NOW);

    expect(removeConnections).not.toHaveBeenCalled();
    expect(result).toMatchObject({ reaped: 0, adopted: 0 });
  });

  it('reaps nothing in the first days of a lapse', async () => {
    lapsedRows = [lapsedUser({ premium_lapsed_at: daysAgo(2) })];

    const result = await runPlaidLapsedReaper(NOW);

    expect(removeConnections).not.toHaveBeenCalled();
    expect(createNotification).not.toHaveBeenCalled();
    expect(result).toMatchObject({ reaped: 0, warned: 0, adopted: 0 });
  });

  it('does not reap on the day before the grace period expires', async () => {
    lapsedRows = [
      lapsedUser({
        premium_lapsed_at: daysAgo(PLAID_LAPSE_GRACE_DAYS - 1),
        plaid_removal_warned_at: daysAgo(1),
      }),
    ];

    const result = await runPlaidLapsedReaper(NOW);

    expect(removeConnections).not.toHaveBeenCalled();
    expect(result.reaped).toBe(0);
  });

  it('reaps once the grace period has elapsed', async () => {
    lapsedRows = [
      lapsedUser({ premium_lapsed_at: daysAgo(PLAID_LAPSE_GRACE_DAYS + 1) }),
    ];

    const result = await runPlaidLapsedReaper(NOW);

    expect(removeConnections).toHaveBeenCalledTimes(1);
    expect(removeConnections.mock.calls[0][1]).toEqual({
      keepOnRemoteFailure: true,
    });
    expect(result.reaped).toBe(1);
  });
});

describe('canceled subscriptions (D-013)', () => {
  it('retries a canceled subscription immediately, without the grace', async () => {
    // The row exists because Plaid did not confirm removal when the
    // cancellation webhook tore down. Dunning is over, so there is no race
    // to avoid and no reason to leave the Item billing for 35 more days.
    lapsedRows = [
      lapsedUser({ status: 'canceled', premium_lapsed_at: daysAgo(1) }),
    ];

    const result = await runPlaidLapsedReaper(NOW);

    expect(removeConnections).toHaveBeenCalledTimes(1);
    expect(removeConnections.mock.calls[0][1]).toEqual({
      keepOnRemoteFailure: true,
    });
    expect(result.reaped).toBe(1);
  });

  it('retries a canceled subscription even without a lapse stamp, skipping adoption and warning', async () => {
    lapsedRows = [lapsedUser({ status: 'canceled', premium_lapsed_at: null })];

    const result = await runPlaidLapsedReaper(NOW);

    expect(removeConnections).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ reaped: 1, adopted: 0, warned: 0 });
    expect(createNotification).not.toHaveBeenCalled();
  });

  it('keeps rows Plaid still does not confirm, for the next nightly retry', async () => {
    lapsedRows = [lapsedUser({ status: 'canceled' })];
    removeConnections.mockImplementation(async () => ({
      removed: 0,
      retained: 2,
      failures: ['item x: Plaid unavailable'],
    }));

    const result = await runPlaidLapsedReaper(NOW);

    expect(result.reaped).toBe(0);
    expect(result.retained).toBe(2);
  });

  it('keeps the grace for past_due: dunning may still recover the customer', async () => {
    lapsedRows = [
      lapsedUser({ status: 'past_due', premium_lapsed_at: daysAgo(2) }),
    ];

    const result = await runPlaidLapsedReaper(NOW);

    expect(removeConnections).not.toHaveBeenCalled();
    expect(result.reaped).toBe(0);
  });
});

describe('adoption of pre-existing lapses', () => {
  it('stamps an unstamped lapse instead of reaping it immediately', async () => {
    lapsedRows = [lapsedUser({ premium_lapsed_at: null })];

    const result = await runPlaidLapsedReaper(NOW);

    expect(result.adopted).toBe(1);
    expect(removeConnections).not.toHaveBeenCalled();
    expect(createNotification).not.toHaveBeenCalled();
    expect(sqlCalls.some((q) => q.includes('SET premium_lapsed_at'))).toBe(
      true,
    );
  });
});

describe('warning', () => {
  it('warns once, naming the connection count and no date', async () => {
    lapsedRows = [
      lapsedUser({
        premium_lapsed_at: daysAgo(
          PLAID_LAPSE_GRACE_DAYS - PLAID_REMOVAL_WARNING_DAYS,
        ),
        item_count: 3,
      }),
    ];

    const result = await runPlaidLapsedReaper(NOW);

    expect(result.warned).toBe(1);
    const [userId, type, data] = createNotification.mock.calls[0];
    expect(userId).toBe('user-1');
    expect(type).toBe('plaid_removal_scheduled');
    expect(data.connectionCount).toBe(3);
    // No removal date: Paddle's auto-cancel removes the connections days
    // before this job's deadline, so a date would be a promise the app
    // cannot keep.
    expect(data).not.toHaveProperty('removalDate');
  });

  it('does not warn a user who has already been warned', async () => {
    lapsedRows = [
      lapsedUser({
        premium_lapsed_at: daysAgo(PLAID_LAPSE_GRACE_DAYS - 2),
        plaid_removal_warned_at: daysAgo(1),
      }),
    ];

    const result = await runPlaidLapsedReaper(NOW);

    expect(createNotification).not.toHaveBeenCalled();
    expect(result.warned).toBe(0);
  });

  it('emails the warning FIRST, then creates the in-app notification', async () => {
    // A lapsed subscriber has most likely stopped opening the app, so email
    // is the channel this notice actually arrives on.
    const order: string[] = [];
    sendEmail.mockImplementation(async (_message) => {
      order.push('email');
      return { id: 'email-1' };
    });
    createNotification.mockImplementation(async () => {
      order.push('notification');
      return { id: 'n-1' };
    });
    lapsedRows = [
      lapsedUser({
        premium_lapsed_at: daysAgo(
          PLAID_LAPSE_GRACE_DAYS - PLAID_REMOVAL_WARNING_DAYS,
        ),
        item_count: 3,
      }),
    ];

    const result = await runPlaidLapsedReaper(NOW);

    expect(order).toEqual(['email', 'notification']);
    expect(result.warned).toBe(1);
    const [message] = sendEmail.mock.calls[0];
    expect(message.to).toBe('lapsed@example.com');
    expect(message.subject).toContain('bank connections');
    expect(message.text).toContain('3 bank connections');
    // Brand logo in the HTML body only; the text part stays plain.
    expect(message.html).toContain(
      'https://eb.app/images/logo/eb-logo-main.png',
    );
    expect(message.text).not.toContain('eb-logo-main.png');
    // Deduped by Resend for 24h so a retry cannot double-send.
    expect(message.idempotencyKey).toBe('plaid-removal-warning-user-1');
  });

  it('names no removal date in the email, as in the other channels', async () => {
    // Paddle's auto-cancel removes the connections days before this job's own
    // deadline, so any date would be a promise the app cannot keep.
    lapsedRows = [
      lapsedUser({
        premium_lapsed_at: daysAgo(
          PLAID_LAPSE_GRACE_DAYS - PLAID_REMOVAL_WARNING_DAYS,
        ),
      }),
    ];

    await runPlaidLapsedReaper(NOW);

    const [message] = sendEmail.mock.calls[0];
    expect(message.text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(message.text).toMatch(/renewing is all it takes/i);
    // The appreciative register (owner direction, 2026-08-05).
    expect(message.text).toContain('Thanks for subscribing');
  });

  it('withholds the stamp when the EMAIL fails, and sends nothing else', async () => {
    lapsedRows = [
      lapsedUser({ premium_lapsed_at: daysAgo(PLAID_LAPSE_GRACE_DAYS - 1) }),
    ];
    sendEmail.mockImplementation(async (_message) => {
      throw new Error('resend down');
    });

    const result = await runPlaidLapsedReaper(NOW);

    // The removal clock must never start on a notice the user did not get.
    expect(
      sqlCalls.some((q) => q.includes('SET plaid_removal_warned_at')),
    ).toBe(false);
    expect(createNotification).not.toHaveBeenCalled();
    expect(result.warned).toBe(0);
    expect(result.warnFailures).toBe(1);
    expect(result.failures[0]).toContain('resend down');
  });

  it('withholds the stamp when the NOTIFICATION fails, and keeps sweeping', async () => {
    // Changed 2026-08-01: this used to reject the whole run. One user's
    // failed notice must not abandon the sweep, because the same pass reaps
    // users already past grace, which is the part that stops Plaid charges.
    // The failure stays visible through warnFailures and failures[], both of
    // which are recorded in job_execution_log.
    lapsedRows = [
      lapsedUser({
        premium_lapsed_at: daysAgo(PLAID_LAPSE_GRACE_DAYS - 1),
      }),
    ];
    createNotification.mockImplementation(async () => {
      throw new Error('notification store down');
    });

    const result = await runPlaidLapsedReaper(NOW);

    // An unwarned row must stay unwarned so the next run retries.
    expect(
      sqlCalls.some((q) => q.includes('SET plaid_removal_warned_at')),
    ).toBe(false);
    expect(result.warned).toBe(0);
    expect(result.warnFailures).toBe(1);
    expect(result.failures[0]).toContain('notification store down');
  });

  it('a failed warning does not stop another user being reaped', async () => {
    lapsedRows = [
      lapsedUser({
        user_id: 'user-warn',
        premium_lapsed_at: daysAgo(PLAID_LAPSE_GRACE_DAYS - 1),
      }),
      lapsedUser({
        user_id: 'user-reap',
        premium_lapsed_at: daysAgo(PLAID_LAPSE_GRACE_DAYS + 5),
      }),
    ];
    sendEmail.mockImplementation(async (_message) => {
      throw new Error('resend down');
    });

    const result = await runPlaidLapsedReaper(NOW);

    expect(result.warnFailures).toBe(1);
    // The money-saving half of the sweep still ran.
    expect(result.reaped).toBe(1);
    expect(removeConnections).toHaveBeenCalledWith('user-reap', {
      keepOnRemoteFailure: true,
    });
  });
});

describe('items Plaid did not confirm', () => {
  it('counts them as retained rather than reaped', async () => {
    lapsedRows = [
      lapsedUser({ premium_lapsed_at: daysAgo(PLAID_LAPSE_GRACE_DAYS + 5) }),
    ];
    removeConnections.mockImplementation(async () => ({
      removed: 0,
      retained: 2,
      failures: ['item x: Plaid unavailable'],
    }));

    const result = await runPlaidLapsedReaper(NOW);

    expect(result.reaped).toBe(0);
    expect(result.retained).toBe(2);
    expect(result.failures).toEqual(['item x: Plaid unavailable']);
  });
});
