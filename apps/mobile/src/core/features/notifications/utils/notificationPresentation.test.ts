/**
 * Unit tests for the digest-specific helpers added when the presentation logic
 * was extracted from NotificationItem, and for the shared "time ago" text the
 * notification rows, the detail pane and the in-app error log all use.
 * Title/description/icon coverage lives in NotificationItem.test.tsx (which
 * imports the same re-exported helpers).
 */

import { describe, it, expect } from 'vitest';
import {
  formatTimeAgo,
  getDigestBills,
  groupBillsByBudget,
  formatCents,
  getNotificationIcon,
  getNotificationTitle,
  getNotificationDescription,
  notificationDeepLink,
  notificationDestination,
} from './notificationPresentation';
import { NotificationTypeSchema } from '@my-eb-app/shared/schemas';
import { ROUTES, supportTicketPath } from '@/core/features/app/Routes';
import type {
  Notification,
  BillDueDigestData,
} from '@my-eb-app/shared/schemas';

const bill = (
  over: Partial<BillDueDigestData['bills'][number]>,
): BillDueDigestData['bills'][number] => ({
  budgetId: 'b1',
  budgetName: 'Budget One',
  itemId: 'i1',
  itemName: 'A bill',
  amount: 100,
  dueDate: '2026-01-01',
  ...over,
});

describe('formatTimeAgo', () => {
  it('renders a relative time with a suffix', () => {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60_000);
    expect(formatTimeAgo(fiveMinutesAgo)).toBe('5 minutes ago');
  });

  it('falls back to "Just now" for an invalid date (an unparseable timestamp)', () => {
    expect(formatTimeAgo(new Date('not-a-date'))).toBe('Just now');
  });
});

describe('getDigestBills', () => {
  it('returns [] for non-digest notifications', () => {
    const n = { type: 'system', data: {} } as unknown as Notification;
    expect(getDigestBills(n)).toEqual([]);
  });

  it('tolerates a digest with no bills field (legacy/blank data)', () => {
    const n = { type: 'bill_due_digest', data: {} } as unknown as Notification;
    expect(getDigestBills(n)).toEqual([]);
  });

  it('returns the typed bills array for a digest', () => {
    const n = {
      type: 'bill_due_digest',
      data: { bills: [bill({}), bill({ itemId: 'i2' })] },
    } as unknown as Notification;
    expect(getDigestBills(n)).toHaveLength(2);
  });
});

describe('groupBillsByBudget', () => {
  it('groups by budget, subtotals per group, and preserves budget order', () => {
    const groups = groupBillsByBudget([
      bill({ budgetId: 'b1', budgetName: 'One', itemId: 'i1', amount: 100 }),
      bill({ budgetId: 'b2', budgetName: 'Two', itemId: 'i2', amount: 200 }),
      bill({ budgetId: 'b1', budgetName: 'One', itemId: 'i3', amount: 300 }),
    ]);

    expect(groups.map((g) => g.budgetId)).toEqual(['b1', 'b2']);
    expect(groups[0].total).toBe(400); // 100 + 300, never mixed with b2
    expect(groups[1].total).toBe(200);
    expect(groups[0].bills).toHaveLength(2);
  });

  it('returns an empty array for no bills', () => {
    expect(groupBillsByBudget([])).toEqual([]);
  });
});

describe('formatCents', () => {
  it('formats integer cents as USD major units', () => {
    expect(formatCents(131500)).toBe('$1,315.00');
    expect(formatCents(2412)).toBe('$24.12');
  });
});

describe('plaid_reauth_required wording', () => {
  const reauth = (reason: string): Notification =>
    ({
      type: 'plaid_reauth_required',
      data: { itemId: 'i1', institutionName: 'Northgate Bank', reason },
    }) as unknown as Notification;

  it('tells a recoverable connection to sign in again', () => {
    expect(getNotificationTitle(reauth('login_required'))).toBe(
      'Bank Reconnection Needed',
    );
    expect(getNotificationDescription(reauth('login_required'))).toBe(
      'Northgate Bank needs to be reconnected to keep your transactions in sync.',
    );
  });

  it('tells a genuinely revoked connection to re-grant at the bank', () => {
    expect(getNotificationTitle(reauth('permission_revoked'))).toBe(
      'Bank Access Revoked',
    );
    expect(getNotificationDescription(reauth('permission_revoked'))).toContain(
      'Re-grant permission there',
    );
  });

  // A locked or unsupported item used to be reported as revoked, which sent
  // the user to their bank looking for a permission they never withdrew.
  it('does not tell an ended connection to re-grant permission', () => {
    expect(getNotificationTitle(reauth('connection_ended'))).toBe(
      'Bank Connection Ended',
    );
    const body = getNotificationDescription(reauth('connection_ended'));
    expect(body).toContain('cannot be restored by signing in again');
    expect(body).not.toContain('Re-grant permission');
    expect(body).not.toContain('revoked');
  });
});

describe('account_removal_notice wording', () => {
  const notice = (data: Record<string, unknown>): Notification =>
    ({ type: 'account_removal_notice', data }) as unknown as Notification;

  it('names the inactivity window, the deadline, and the way out', () => {
    expect(getNotificationTitle(notice({ graceDays: 30 }))).toBe(
      'Account Removal Notice',
    );
    const body = getNotificationDescription(notice({ graceDays: 30 }));
    expect(body).toContain('12 months');
    expect(body).toContain('removed in 30 days');
    expect(body).toContain('Signing in again');
  });

  it('falls back to the 30-day notice period when data is missing', () => {
    expect(getNotificationDescription(notice({}))).toContain(
      'removed in 30 days',
    );
  });
});

describe('permission wording in notification bodies', () => {
  const makeNotification = (type: string, data: Record<string, unknown>) =>
    ({ type, data }) as unknown as Notification;

  it('renders the sharing dialog labels, never internal permission ids', () => {
    expect(
      getNotificationDescription(
        makeNotification('budget_invite', {
          inviterUsername: 'sam-patel',
          budgetName: 'Weekend Projects',
          permission: 'view',
        }),
      ),
    ).toBe('sam-patel invited you to "Weekend Projects" with View Only access');

    expect(
      getNotificationDescription(
        makeNotification('access_changed', {
          budgetName: 'Family Budget',
          oldPermission: 'view',
          newPermission: 'edit',
        }),
      ),
    ).toBe('Your access to "Family Budget" changed: View Only to Can Edit');

    expect(
      getNotificationDescription(
        makeNotification('owner_demoted', {
          budgetName: 'Family Budget',
          newPermission: 'edit',
        }),
      ),
    ).toBe(
      'Your access to "Family Budget" changed from Owner to Can Edit because Premium ended.',
    );
  });
});

describe('support_reply (support modal A2, representation decision 8)', () => {
  const reply = {
    type: 'support_reply',
    data: { ticketId: '44444444-4444-4444-8444-444444444444' },
  } as unknown as Notification;

  it('titles the reply and points at the thread without copying its body', () => {
    expect(getNotificationTitle(reply)).toBe('Support replied');
    expect(getNotificationDescription(reply)).toBe(
      'Open the message to read the reply.',
    );
  });

  it('shows the ellipses bubble unread and the plain bubble read, never the mail fallback', () => {
    const unread = getNotificationIcon('support_reply', false);
    const read = getNotificationIcon('support_reply', true);
    expect(unread.ionIcon).toBeDefined();
    expect(read.ionIcon).toBeDefined();
    expect(unread.ionIcon).not.toBe(read.ionIcon);
    expect(unread.ionIcon).not.toMatch(/mail/i);
    expect(read.ionIcon).not.toMatch(/mail/i);
  });
});

describe('deep links (support modal A2, R11 / S9)', () => {
  const TICKET_ID = '44444444-4444-4444-8444-444444444444';

  const build = (type: string, data: Record<string, unknown> = {}) =>
    ({ type, data }) as unknown as Notification;

  it('points a support reply at its own thread', () => {
    const reply = build('support_reply', { ticketId: TICKET_ID });
    expect(notificationDeepLink(reply)).toBe(supportTicketPath(TICKET_ID));
    expect(notificationDestination(reply)).toBe(supportTicketPath(TICKET_ID));
  });

  it('falls back to the caller own messages when the payload lost its ticket id', () => {
    // A row that points nowhere is worse than one that points at the list.
    for (const data of [{}, { ticketId: '' }, { ticketId: 7 }]) {
      const reply = build('support_reply', data);
      expect(notificationDeepLink(reply)).toBe(ROUTES.USER_SUPPORT);
      expect(notificationDestination(reply)).toBe(ROUTES.USER_SUPPORT);
    }
  });

  it('gives every other type no destination of its own, so View opens the list', () => {
    const others = NotificationTypeSchema.options.filter(
      (type) => type !== 'support_reply',
    );
    expect(others.length).toBeGreaterThan(15);
    for (const type of others) {
      const notification = build(type, { budgetId: 'b1', ticketId: TICKET_ID });
      expect(notificationDeepLink(notification), type).toBeNull();
      expect(notificationDestination(notification), type).toBe(
        ROUTES.USER_NOTIFICATIONS,
      );
    }
  });
});
