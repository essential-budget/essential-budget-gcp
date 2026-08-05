/**
 * Unit Tests: Push Dispatch Service
 *
 * Pins the dispatch pipeline: type eligibility, pref gating, the daily
 * cap, the data-only payload contract, and stale-token pruning. Uses the
 * injectable-deps pattern (no module mocking, no DB, no FCM).
 */

import { describe, it, expect, mock } from 'bun:test';
import {
  buildBillDigestBody,
  dispatchPushForNotification,
  PUSH_ELIGIBLE_TYPES,
  PUSH_DAILY_CAP,
  type PushDispatchDeps,
  type MulticastSendResponse,
} from '../push-dispatch.service';
import { PUSH_CAPABLE_TYPES } from '@my-eb-app/shared';
import type { Notification, NotificationType } from '@my-eb-app/shared/schemas';

function makeNotification(
  type: NotificationType,
  data: Record<string, unknown> = {},
): Notification {
  return {
    id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    type,
    data,
    readAt: null,
    actionedAt: null,
    responseAction: null,
    createdAt: '2026-06-09T12:00:00.000Z',
  };
}

function makeDeps(overrides: Partial<PushDispatchDeps> = {}): {
  deps: PushDispatchDeps;
  sent: Array<{ tokens: string[]; data: Record<string, string> }>;
  deleted: string[][];
  touched: string[][];
} {
  const sent: Array<{ tokens: string[]; data: Record<string, string> }> = [];
  const deleted: string[][] = [];
  const touched: string[][] = [];

  const okResponse = (count: number): MulticastSendResponse => ({
    failureCount: 0,
    responses: Array.from({ length: count }, () => ({ success: true })),
  });

  const deps: PushDispatchDeps = {
    getPrefs: mock(() => Promise.resolve({ pushEnabled: true, types: {} })),
    getTokens: mock(() => Promise.resolve([{ token: 'tok-1' }])),
    deleteTokens: mock((_userId: string, tokens: string[]) => {
      deleted.push(tokens);
      return Promise.resolve(tokens.length);
    }),
    touchTokens: mock((_userId: string, tokens: string[]) => {
      touched.push(tokens);
      return Promise.resolve();
    }),
    checkCap: mock(() =>
      Promise.resolve({ allowed: true, remaining: 2, resetInSeconds: 3600 }),
    ),
    send: mock(
      (message: { tokens: string[]; data: Record<string, string> }) => {
        sent.push(message);
        return Promise.resolve(okResponse(message.tokens.length));
      },
    ),
    ...overrides,
  };

  return { deps, sent, deleted, touched };
}

describe('PUSH_ELIGIBLE_TYPES', () => {
  it('is a subset of the shared channel matrix push-capable types', () => {
    for (const type of Object.keys(PUSH_ELIGIBLE_TYPES)) {
      expect(PUSH_CAPABLE_TYPES).toContain(type as NotificationType);
    }
  });

  it('never includes plaid_connection_restored (good news can wait)', () => {
    expect(PUSH_ELIGIBLE_TYPES).not.toHaveProperty('plaid_connection_restored');
  });
});

describe('receipt push builders (Plan 2 2.0c)', () => {
  it('receipt_price_low: formats the price and deep-links to Price History', () => {
    const builder = PUSH_ELIGIBLE_TYPES.receipt_price_low;
    expect(builder).toBeDefined();
    const content = builder!({
      productName: 'Milk',
      priceCents: 299,
      currency: 'USD',
      budgetId: 'b-1',
    });
    expect(content.title).toBe('Lowest price yet');
    expect(content.body).toContain('Milk');
    expect(content.body).toContain('$2.99');
    expect(content.tag).toBe('receipt-price-low');
    expect(content.url).toBe(
      '/tracker/budget/b-1/reports/charts/receipt-prices',
    );
  });

  it('receipt_price_low: falls back to generic copy without price or budget', () => {
    const content = PUSH_ELIGIBLE_TYPES.receipt_price_low!({
      productName: 'Eggs',
    });
    expect(content.body).toContain('Eggs');
    expect(content.url).toBe('/user/notifications');
  });

  it('receipt_recap_annual: names the year and deep-links', () => {
    const content = PUSH_ELIGIBLE_TYPES.receipt_recap_annual!({
      year: '2025',
      budgetId: 'b-2',
    });
    expect(content.title).toBe('Your Year in Receipts is ready');
    expect(content.body).toContain('2025');
    expect(content.tag).toBe('receipt-recap-annual');
    expect(content.url).toBe(
      '/tracker/budget/b-2/reports/charts/receipt-recap',
    );
  });
});

describe('buildBillDigestBody', () => {
  const bill = (itemName: string, amount: number) => ({ itemName, amount });

  it('lists two names and a "more" count with the window', () => {
    expect(
      buildBillDigestBody({
        leadDays: 3,
        totalAmount: 124_000,
        bills: [
          bill('Rent', 120_000),
          bill('Internet', 2_000),
          bill('Phone', 1_000),
          bill('Gym', 1_000),
        ],
      }),
    ).toBe('Rent, Internet and 2 more due in the next 3 days');
  });

  it('joins exactly two names with "and"', () => {
    expect(
      buildBillDigestBody({
        leadDays: 7,
        totalAmount: 5_000,
        bills: [bill('Rent', 4_000), bill('Gym', 1_000)],
      }),
    ).toBe('Rent and Gym due in the next 7 days');
  });

  it('says "today or tomorrow" for a daily (1-day) window', () => {
    expect(
      buildBillDigestBody({
        leadDays: 1,
        totalAmount: 4_000,
        bills: [bill('Rent', 4_000)],
      }),
    ).toBe('Rent due today or tomorrow');
  });

  it('notes budget breadth when bills span multiple budgets', () => {
    expect(
      buildBillDigestBody({
        leadDays: 3,
        bills: [
          { itemName: 'Rent', amount: 4_000, budgetId: 'b1' },
          { itemName: 'Gym', amount: 1_000, budgetId: 'b2' },
        ],
      }),
    ).toBe('Rent and Gym due in the next 3 days across 2 budgets');
  });

  it('flags overdue bills instead of calling them due soon', () => {
    expect(
      buildBillDigestBody({
        leadDays: 3,
        digestDate: '2026-06-09',
        bills: [
          { itemName: 'Rent', amount: 120_000, dueDate: '2026-05-15' }, // overdue
          { itemName: 'Gym', amount: 1_000, dueDate: '2026-06-10' }, // upcoming
        ],
      }),
    ).toBe('Rent and Gym due or overdue');
  });

  it('says overdue when every bill is past due', () => {
    expect(
      buildBillDigestBody({
        leadDays: 3,
        digestDate: '2026-06-09',
        bills: [{ itemName: 'Rent', amount: 120_000, dueDate: '2026-05-15' }],
      }),
    ).toBe('Rent overdue');
  });

  it('uses the digest tag so consecutive days collapse in the tray', () => {
    const builder = PUSH_ELIGIBLE_TYPES.bill_due_digest;
    expect(builder).toBeDefined();
    const content = builder!({ leadDays: 3, totalAmount: 0, bills: [] });
    expect(content.tag).toBe('bill-due-digest');
    expect(content.title).toBe('Bills due soon');
  });
});

describe('dispatchPushForNotification', () => {
  it('returns ineligible-type without touching prefs or tokens', async () => {
    const { deps } = makeDeps();
    const result = await dispatchPushForNotification(
      'user-1',
      makeNotification('budget_updated'),
      deps,
    );
    expect(result.outcome).toBe('ineligible-type');
    expect(deps.getPrefs).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('returns push-disabled when the master switch is off', async () => {
    const { deps } = makeDeps({
      getPrefs: mock(() => Promise.resolve({ pushEnabled: false, types: {} })),
    });
    const result = await dispatchPushForNotification(
      'user-1',
      makeNotification('budget_invite'),
      deps,
    );
    expect(result.outcome).toBe('push-disabled');
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('returns type-muted when the user disabled push for the type', async () => {
    const { deps } = makeDeps({
      getPrefs: mock(() =>
        Promise.resolve({
          pushEnabled: true,
          types: { budget_invite: { push: false } },
        }),
      ),
    });
    const result = await dispatchPushForNotification(
      'user-1',
      makeNotification('budget_invite'),
      deps,
    );
    expect(result.outcome).toBe('type-muted');
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('does not consume the daily cap when the user has no tokens', async () => {
    const { deps } = makeDeps({
      getTokens: mock(() => Promise.resolve([])),
    });
    const result = await dispatchPushForNotification(
      'user-1',
      makeNotification('budget_invite'),
      deps,
    );
    expect(result.outcome).toBe('no-tokens');
    expect(deps.checkCap).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('skips the send when the daily cap is reached', async () => {
    const { deps } = makeDeps({
      checkCap: mock(() =>
        Promise.resolve({ allowed: false, remaining: 0, resetInSeconds: 60 }),
      ),
    });
    const result = await dispatchPushForNotification(
      'user-1',
      makeNotification('budget_invite'),
      deps,
    );
    expect(result.outcome).toBe('capped');
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('uses a per-user cap key and the 3/day backstop config', async () => {
    const { deps } = makeDeps();
    await dispatchPushForNotification(
      'user-42',
      makeNotification('budget_invite'),
      deps,
    );
    expect(deps.checkCap).toHaveBeenCalledWith(
      'push-daily:user-42',
      PUSH_DAILY_CAP,
    );
    expect(PUSH_DAILY_CAP.maxRequests).toBe(3);
    expect(PUSH_DAILY_CAP.windowSeconds).toBe(86400);
  });

  it('sends a data-only payload (no FCM notification key) to every token', async () => {
    const { deps, sent } = makeDeps({
      getTokens: mock(() =>
        Promise.resolve([{ token: 'tok-1' }, { token: 'tok-2' }]),
      ),
    });
    const notification = makeNotification('plaid_reauth_required', {
      itemId: 'item-1',
      institutionName: 'Test Bank',
      reason: 'login_required',
    });

    const result = await dispatchPushForNotification(
      'user-1',
      notification,
      deps,
    );

    expect(result).toEqual({ outcome: 'sent', sent: 2, pruned: 0 });
    expect(sent).toHaveLength(1);
    const message = sent[0] as Record<string, unknown>;
    expect(message).not.toHaveProperty('notification');
    expect(message.tokens).toEqual(['tok-1', 'tok-2']);
    expect(sent[0].data).toEqual({
      notificationId: notification.id,
      type: 'plaid_reauth_required',
      title: 'Bank connection needs attention',
      body: 'Test Bank needs to be reconnected to keep your transactions in sync.',
      tag: 'plaid-reauth',
      url: '/user/notifications',
    });
    // Every value must be a string (FCM data message contract).
    for (const value of Object.values(sent[0].data)) {
      expect(typeof value).toBe('string');
    }
  });

  // The push body used to ask for a reconnect whatever the reason, including
  // the two cases where reconnecting is exactly what cannot work.
  it.each(['permission_revoked', 'connection_ended'])(
    'does not ask for a reconnect when the reason is %s',
    async (reason) => {
      const { deps, sent } = makeDeps();

      await dispatchPushForNotification(
        'user-1',
        makeNotification('plaid_reauth_required', {
          itemId: 'item-1',
          institutionName: 'Test Bank',
          reason,
        }),
        deps,
      );

      const body = (sent[0].data as Record<string, string>).body;
      expect(body).toBe(
        'Test Bank is no longer connected. Open Settings to sort it out.',
      );
      expect(body).not.toContain('reconnected');
    },
  );

  it('prunes stale tokens and touches successful ones', async () => {
    const { deps, deleted, touched } = makeDeps({
      getTokens: mock(() =>
        Promise.resolve([
          { token: 'tok-live' },
          { token: 'tok-stale' },
          { token: 'tok-flaky' },
        ]),
      ),
      send: mock(() =>
        Promise.resolve({
          failureCount: 2,
          responses: [
            { success: true },
            {
              success: false,
              error: { code: 'messaging/registration-token-not-registered' },
            },
            { success: false, error: { code: 'messaging/internal-error' } },
          ],
        }),
      ),
    });

    const result = await dispatchPushForNotification(
      'user-1',
      makeNotification('budget_invite', {
        inviterName: 'Sam',
        budgetName: 'Home',
      }),
      deps,
    );

    expect(result).toEqual({ outcome: 'sent', sent: 1, pruned: 1 });
    expect(deleted).toEqual([['tok-stale']]);
    expect(touched).toEqual([['tok-live']]);
  });

  it('never throws when a dependency fails (fire-and-forget contract)', async () => {
    const { deps } = makeDeps({
      send: mock(() => Promise.reject(new Error('FCM is down'))),
    });
    const result = await dispatchPushForNotification(
      'user-1',
      makeNotification('budget_invite'),
      deps,
    );
    expect(result.outcome).toBe('error');
  });

  it('falls back to generic copy when payload fields are missing', async () => {
    const { deps, sent } = makeDeps();
    await dispatchPushForNotification(
      'user-1',
      makeNotification('plaid_consent_expiring', { itemId: 'item-1' }),
      deps,
    );
    expect(sent[0].data.body).toBe(
      'Your connection to your bank is expiring. Renew it to keep syncing.',
    );
  });
});
