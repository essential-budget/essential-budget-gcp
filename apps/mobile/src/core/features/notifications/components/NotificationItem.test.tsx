/**
 * Unit tests for the helper getters in NotificationItem.tsx.
 *
 * Pinning:
 * - Every NotificationType the backend can emit must have a non-empty title and
 *   description; otherwise the bell panel shows a bare `Notification` row that
 *   looks broken to the user. The owner_demoted case in particular is the
 *   user-visible signal that a Premium-end demotion happened, and was missing
 *   for a release before this test was added (see migration 058 / sharing.md
 *   G1 #13 working notes).
 */

import { describe, it, expect } from 'vitest';
import {
  getNotificationIcon,
  getNotificationTitle,
  getNotificationDescription,
} from './NotificationItem';
import type { Notification } from '@my-eb-app/shared/schemas';

function buildNotification(
  overrides: Partial<Notification> & Pick<Notification, 'type' | 'data'>,
): Notification {
  return {
    id: 'test-id',
    userId: 'test-user',
    createdAt: new Date().toISOString(),
    readAt: null,
    actionedAt: null,
    responseAction: null,
    ...overrides,
  } as Notification;
}

describe('NotificationItem helpers', () => {
  describe('owner_demoted', () => {
    const notification = buildNotification({
      type: 'owner_demoted',
      data: {
        budgetId: 'budget-uuid',
        budgetName: 'Family Budget',
        reason: 'premium_expired',
        newPermission: 'edit',
      },
    });

    it('renders a non-default title', () => {
      expect(getNotificationTitle(notification)).toBe('Owner Access Ended');
    });

    it('renders a description that names the budget and the new permission', () => {
      const description = getNotificationDescription(notification);
      expect(description).toContain('Family Budget');
      // Sharing-dialog labels, never the internal permission ids.
      expect(description).toContain('Owner');
      expect(description).toContain('Can Edit');
      expect(description).toContain('Premium');
    });

    it('renders an icon, not the default mail icon', () => {
      const icon = getNotificationIcon('owner_demoted', false);
      // Should map to a recognizable access-changed icon; the default
      // mail/mailOpen icons are reserved for the unknown-type fallback.
      expect(icon.ionIcon).toBeDefined();
      expect(icon.ionIcon).not.toMatch(/mail/i);
    });

    it('falls back gracefully when newPermission is missing', () => {
      const partial = buildNotification({
        type: 'owner_demoted',
        data: {
          budgetId: 'budget-uuid',
          budgetName: 'Family Budget',
          reason: 'premium_expired',
        },
      });
      const description = getNotificationDescription(partial);
      expect(description).toContain('Family Budget');
      expect(description.length).toBeGreaterThan(0);
    });
  });

  describe('plaid_reauth_required (login_required)', () => {
    const notification = buildNotification({
      type: 'plaid_reauth_required',
      data: {
        itemId: 'item-uuid',
        institutionName: 'Chase',
        reason: 'login_required',
      },
    });

    it('renders the routine reconnect title', () => {
      expect(getNotificationTitle(notification)).toBe(
        'Bank Reconnection Needed',
      );
    });

    it('renders a description that names the institution', () => {
      const description = getNotificationDescription(notification);
      expect(description).toContain('Chase');
      expect(description).toContain('reconnected');
      expect(description).not.toContain('revoked');
    });

    it('renders an icon, not the default mail icon', () => {
      const icon = getNotificationIcon('plaid_reauth_required', false);
      expect(icon.ionIcon).toBeDefined();
      expect(icon.ionIcon).not.toMatch(/mail/i);
    });
  });

  describe('plaid_reauth_required (permission_revoked)', () => {
    // Permission revoked at the bank is a different recovery path than the
    // routine login-required prompt: the user must re-grant access at their
    // bank's site before reconnecting will succeed. The title and body are
    // distinct so the user is not given the same generic "reconnect" copy
    // for two materially different situations.
    const notification = buildNotification({
      type: 'plaid_reauth_required',
      data: {
        itemId: 'item-uuid',
        institutionName: 'Chase',
        reason: 'permission_revoked',
      },
    });

    it('uses a distinct title from the routine reconnect case', () => {
      expect(getNotificationTitle(notification)).toBe('Bank Access Revoked');
    });

    it('describes the bank-side re-grant step in the description', () => {
      const description = getNotificationDescription(notification);
      expect(description).toContain('Chase');
      expect(description).toContain('revoked');
      expect(description).toMatch(/re-grant|grant permission/i);
    });
  });

  describe('plaid_consent_expiring', () => {
    const notification = buildNotification({
      type: 'plaid_consent_expiring',
      data: {
        itemId: 'item-uuid',
        institutionName: 'Wells Fargo',
      },
    });

    it('renders a non-default title', () => {
      expect(getNotificationTitle(notification)).toBe(
        'Bank Connection Expiring',
      );
    });

    it('renders a description that names the institution', () => {
      const description = getNotificationDescription(notification);
      expect(description).toContain('Wells Fargo');
      expect(description).toContain('expiring');
    });

    it('renders an icon, not the default mail icon', () => {
      const icon = getNotificationIcon('plaid_consent_expiring', false);
      expect(icon.ionIcon).toBeDefined();
      expect(icon.ionIcon).not.toMatch(/mail/i);
    });
  });

  describe('plaid_connection_restored', () => {
    const notification = buildNotification({
      type: 'plaid_connection_restored',
      data: {
        itemId: 'item-uuid',
        institutionName: 'Bank of America',
      },
    });

    it('renders a non-default title', () => {
      expect(getNotificationTitle(notification)).toBe(
        'Bank Connection Restored',
      );
    });

    it('renders a description naming the institution and reassuring no action is needed', () => {
      const description = getNotificationDescription(notification);
      expect(description).toContain('Bank of America');
      expect(description).toMatch(/no action needed|reconnected/i);
    });

    it('renders an icon, not the default mail icon', () => {
      const icon = getNotificationIcon('plaid_connection_restored', false);
      expect(icon.ionIcon).toBeDefined();
      expect(icon.ionIcon).not.toMatch(/mail/i);
    });
  });

  describe('institution-name fallback', () => {
    it('renders gracefully when institutionName is missing', () => {
      const partial = buildNotification({
        type: 'plaid_reauth_required',
        data: {
          itemId: 'item-uuid',
          reason: 'login_required',
        },
      });
      const description = getNotificationDescription(partial);
      expect(description.length).toBeGreaterThan(0);
      expect(description).toContain('your bank');
    });
  });

  describe('bill_due_digest', () => {
    const digest = buildNotification({
      type: 'bill_due_digest',
      data: {
        digestDate: '2026-06-09',
        leadDays: 3,
        totalAmount: 124_000,
        bills: [
          {
            budgetId: 'b-1',
            budgetName: 'Home',
            itemId: 'i-1',
            itemName: 'Rent',
            amount: 120_000,
            dueDate: '2026-06-10',
          },
          {
            budgetId: 'b-1',
            budgetName: 'Home',
            itemId: 'i-2',
            itemName: 'Internet',
            amount: 4_000,
            dueDate: '2026-06-11',
          },
        ],
      },
    });

    it('uses the digest title', () => {
      expect(getNotificationTitle(digest)).toBe('Bills Due Soon');
    });

    it('summarizes count and window without a mixed cross-budget total', () => {
      expect(getNotificationDescription(digest)).toBe(
        '2 bills due in the next 3 days',
      );
    });

    it('notes budget breadth when bills span multiple budgets', () => {
      const multi = buildNotification({
        type: 'bill_due_digest',
        data: {
          digestDate: '2026-06-09',
          leadDays: 3,
          totalAmount: 124_000,
          bills: [
            {
              budgetId: 'b-1',
              budgetName: 'Home',
              itemId: 'i-1',
              itemName: 'Rent',
              amount: 120_000,
              dueDate: '2026-06-10',
            },
            {
              budgetId: 'b-2',
              budgetName: 'Travel',
              itemId: 'i-3',
              itemName: 'Flights',
              amount: 4_000,
              dueDate: '2026-06-11',
            },
          ],
        },
      });
      expect(getNotificationDescription(multi)).toBe(
        '2 bills due in the next 3 days across 2 budgets',
      );
    });

    it('splits overdue from upcoming bills in the description', () => {
      const mixed = buildNotification({
        type: 'bill_due_digest',
        data: {
          digestDate: '2026-06-09',
          leadDays: 3,
          totalAmount: 124_000,
          bills: [
            {
              budgetId: 'b-1',
              budgetName: 'Home',
              itemId: 'i-1',
              itemName: 'Rent',
              amount: 120_000,
              dueDate: '2026-05-15', // overdue
            },
            {
              budgetId: 'b-1',
              budgetName: 'Home',
              itemId: 'i-2',
              itemName: 'Internet',
              amount: 4_000,
              dueDate: '2026-06-10', // upcoming
            },
          ],
        },
      });
      expect(getNotificationDescription(mixed)).toBe(
        '1 overdue, 1 due in the next 3 days',
      );
    });

    it('describes an all-overdue digest without an upcoming claim', () => {
      const overdue = buildNotification({
        type: 'bill_due_digest',
        data: {
          digestDate: '2026-06-09',
          leadDays: 3,
          totalAmount: 120_000,
          bills: [
            {
              budgetId: 'b-1',
              budgetName: 'Home',
              itemId: 'i-1',
              itemName: 'Rent',
              amount: 120_000,
              dueDate: '2026-05-15',
            },
          ],
        },
      });
      expect(getNotificationDescription(overdue)).toBe('1 bill overdue');
    });

    it('says "today or tomorrow" for a daily (1-day) window and singular bill', () => {
      const single = buildNotification({
        type: 'bill_due_digest',
        data: {
          digestDate: '2026-06-09',
          leadDays: 1,
          totalAmount: 4_000,
          bills: [
            {
              budgetId: 'b-1',
              budgetName: 'Home',
              itemId: 'i-2',
              itemName: 'Internet',
              amount: 4_000,
              dueDate: '2026-06-10',
            },
          ],
        },
      });
      expect(getNotificationDescription(single)).toBe(
        '1 bill due today or tomorrow',
      );
    });

    it('has a calendar icon distinct from the generic mail icon', () => {
      const icon = getNotificationIcon('bill_due_digest', false);
      expect(icon.ionIcon).toBeDefined();
      expect(icon.ionIcon).not.toMatch(/mail/i);
    });
  });

  describe('receipt_price_low', () => {
    const low = buildNotification({
      type: 'receipt_price_low',
      data: {
        budgetId: 'b-1',
        product: 'milk',
        productName: 'Milk',
        priceCents: 299,
        currency: 'USD',
      },
    });

    it('titles and describes a new low with the formatted price', () => {
      expect(getNotificationTitle(low)).toBe('Lowest Price Yet');
      const desc = getNotificationDescription(low);
      expect(desc).toContain('Milk');
      expect(desc).toContain('$2.99');
    });

    it('has a pricetag icon distinct from the generic mail icon', () => {
      const icon = getNotificationIcon('receipt_price_low', false);
      expect(icon.ionIcon).toBeDefined();
      expect(icon.ionIcon).not.toMatch(/mail/i);
    });
  });

  describe('receipt_recap_annual', () => {
    const recap = buildNotification({
      type: 'receipt_recap_annual',
      data: { budgetId: 'b-1', year: '2025' },
    });

    it('titles the recap and names the year', () => {
      expect(getNotificationTitle(recap)).toBe('Your Year in Receipts');
      expect(getNotificationDescription(recap)).toContain('2025');
    });

    it('has a distinct icon', () => {
      const icon = getNotificationIcon('receipt_recap_annual', false);
      expect(icon.ionIcon).toBeDefined();
      expect(icon.ionIcon).not.toMatch(/mail/i);
    });
  });
});
