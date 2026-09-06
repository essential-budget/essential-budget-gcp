/**
 * The toast copy per notification type (the words only: whether a toast
 * shows is `resolveChannelPref`'s call). Every case of the switch is pinned
 * so a type can never fall through to the generic line by accident; the
 * `support_reply` line (support modal A2) is inert until the channel matrix
 * carries the type (Amendment A1 #1).
 */
import { describe, it, expect } from 'vitest';
import type { Notification } from '@my-eb-app/shared/schemas';
import { getNotificationToastMessage } from './notification-toast';

function notification(type: string, data: Record<string, unknown> = {}) {
  return { type, data } as unknown as Notification;
}

describe('getNotificationToastMessage', () => {
  it('names the inviter when known, else the generic invitation', () => {
    expect(
      getNotificationToastMessage(
        notification('budget_invite', { inviterName: 'Casey' }),
      ),
    ).toBe('Casey invited you to a budget');
    expect(getNotificationToastMessage(notification('budget_invite'))).toBe(
      'New budget invitation',
    );
  });

  it('tells a revoked or ended bank connection to look in Settings, a routine one to reconnect', () => {
    expect(
      getNotificationToastMessage(
        notification('plaid_reauth_required', {
          institutionName: 'Big Bank',
          reason: 'permission_revoked',
        }),
      ),
    ).toBe('Big Bank needs attention in Settings');
    expect(
      getNotificationToastMessage(
        notification('plaid_reauth_required', { reason: 'connection_ended' }),
      ),
    ).toBe('A bank connection needs attention in Settings');
    expect(
      getNotificationToastMessage(
        notification('plaid_reauth_required', { institutionName: 'Big Bank' }),
      ),
    ).toBe('Big Bank needs to be reconnected');
  });

  it('covers the other bank lines', () => {
    expect(
      getNotificationToastMessage(
        notification('plaid_consent_expiring', { institutionName: 'Big Bank' }),
      ),
    ).toBe('Your connection to Big Bank is expiring soon');
    expect(
      getNotificationToastMessage(notification('plaid_connection_restored')),
    ).toBe('Bank connection restored');
  });

  it('counts the bills in a digest', () => {
    expect(
      getNotificationToastMessage(
        notification('bill_due_digest', { bills: [{}] }),
      ),
    ).toBe('1 bill due soon');
    expect(
      getNotificationToastMessage(
        notification('bill_due_digest', { bills: [{}, {}, {}] }),
      ),
    ).toBe('3 bills due soon');
    expect(getNotificationToastMessage(notification('bill_due_digest'))).toBe(
      'Bills due soon',
    );
  });

  it('covers the receipt lines', () => {
    expect(
      getNotificationToastMessage(
        notification('receipt_price_low', { productName: 'Oat milk' }),
      ),
    ).toBe('Oat milk just hit a new low price');
    expect(
      getNotificationToastMessage(notification('receipt_recap_annual')),
    ).toBe('Your Year in Receipts is ready');
  });

  it('says support replied for a support_reply (A2), and the generic line for a type with no copy', () => {
    expect(
      getNotificationToastMessage(
        notification('support_reply', {
          ticketId: '44444444-4444-4444-8444-444444444444',
        }),
      ),
    ).toBe('Support replied to your message');
    expect(getNotificationToastMessage(notification('system'))).toBe(
      'You have a new notification',
    );
  });
});
