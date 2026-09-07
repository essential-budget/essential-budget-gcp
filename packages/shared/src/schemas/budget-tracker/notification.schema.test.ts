/**
 * The `support_reply` member of the notification contract (support modal
 * A2, R1, R3). Migration 148 admits the type in `notifications_type_check`;
 * this is the shared enum's half, and the payload the staff router writes.
 */
import { describe, expect, it } from 'vitest';
import {
  NotificationTypeSchema,
  SupportReplyDataSchema,
} from './notification.schema';

const TICKET = '44444444-4444-4444-8444-444444444444';

describe('NotificationTypeSchema (support modal A2)', () => {
  it('admits support_reply, once, and still refuses an unknown type', () => {
    expect(NotificationTypeSchema.safeParse('support_reply').success).toBe(
      true,
    );
    expect(
      NotificationTypeSchema.options.filter((t) => t === 'support_reply'),
    ).toHaveLength(1);
    expect(NotificationTypeSchema.safeParse('support_note').success).toBe(
      false,
    );
  });

  it('keeps app_update as the one client-only member (never persisted)', () => {
    expect(NotificationTypeSchema.options).toContain('app_update');
  });
});

describe('SupportReplyDataSchema (the row the staff reply writes)', () => {
  it('is the ticket id, a uuid', () => {
    expect(SupportReplyDataSchema.parse({ ticketId: TICKET })).toEqual({
      ticketId: TICKET,
    });
    expect(SupportReplyDataSchema.safeParse({ ticketId: 'abc' }).success).toBe(
      false,
    );
    expect(SupportReplyDataSchema.safeParse({}).success).toBe(false);
  });
});
