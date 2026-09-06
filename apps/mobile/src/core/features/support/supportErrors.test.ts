/**
 * R13 (support modal A2): the refusal envelope becomes the user's words,
 * one case per row of the milestone's table, with `retryAfterSeconds` and
 * `ticketId` surviving the read (S13).
 */
import { describe, expect, it } from 'vitest';
import {
  humanizeRetryAfter,
  readSupportEnvelope,
  supportUserMessage,
} from './supportErrors';
import { SUPPORT_STRINGS } from './supportStrings';

describe('readSupportEnvelope', () => {
  it('keeps a server code with its extras: a 429 with retryAfterSeconds', () => {
    expect(
      readSupportEnvelope(429, {
        error: 'Too many',
        code: 'RATE_LIMITED',
        retryAfterSeconds: 90,
      }),
    ).toEqual({ code: 'RATE_LIMITED', retryAfterSeconds: 90 });
  });

  it('keeps a 409 with its ticketId', () => {
    expect(
      readSupportEnvelope(409, {
        error: 'Ticket closed',
        code: 'TICKET_CLOSED',
        ticketId: 't-1',
      }),
    ).toEqual({ code: 'TICKET_CLOSED', ticketId: 't-1' });
  });

  it('reads any 403 as the gate, whatever the body says', () => {
    expect(
      readSupportEnvelope(403, {
        error: 'Feature not available',
        code: 'AUTH_ERROR',
        message: 'Feature not available',
      }),
    ).toEqual({ code: 'AUTH_ERROR' });
    expect(readSupportEnvelope(403, { code: 'NOT_FOUND' })).toEqual({
      code: 'AUTH_ERROR',
    });
    expect(readSupportEnvelope(403, 'Feature not available')).toEqual({
      code: 'AUTH_ERROR',
    });
  });

  it('reads a code-less 400 (a Zod failure) as invalid input', () => {
    expect(
      readSupportEnvelope(400, { error: 'Invalid input', details: [] }),
    ).toEqual({ code: 'INVALID_INPUT' });
  });

  it('keeps a 400 that carries an attachment code', () => {
    expect(
      readSupportEnvelope(400, { error: 'x', code: 'ATTACHMENT_INVALID' }),
    ).toEqual({ code: 'ATTACHMENT_INVALID' });
    expect(
      readSupportEnvelope(400, { error: 'x', code: 'ATTACHMENT_REJECTED' }),
    ).toEqual({ code: 'ATTACHMENT_REJECTED' });
  });

  it('reads a 404 without a body as not found, and anything else as unknown', () => {
    expect(readSupportEnvelope(404, null)).toEqual({ code: 'NOT_FOUND' });
    expect(readSupportEnvelope(500, { error: 'boom' })).toEqual({
      code: 'UNKNOWN',
    });
    expect(readSupportEnvelope(502, { code: 'SOMETHING_NEW' })).toEqual({
      code: 'UNKNOWN',
    });
  });

  it('drops a malformed retryAfterSeconds or ticketId rather than carrying it', () => {
    expect(
      readSupportEnvelope(429, {
        code: 'RATE_LIMITED',
        retryAfterSeconds: 'soon',
        ticketId: 42,
      }),
    ).toEqual({ code: 'RATE_LIMITED' });
  });
});

describe('humanizeRetryAfter', () => {
  it('rounds anything under a minute up to one', () => {
    expect(humanizeRetryAfter(0)).toBe('1 minute');
    expect(humanizeRetryAfter(1)).toBe('1 minute');
    expect(humanizeRetryAfter(60)).toBe('1 minute');
  });

  it('says minutes under an hour, rounded up', () => {
    expect(humanizeRetryAfter(61)).toBe('2 minutes');
    expect(humanizeRetryAfter(45 * 60)).toBe('45 minutes');
    expect(humanizeRetryAfter(59 * 60)).toBe('59 minutes');
  });

  it('rounds the last seconds of an hour up to the hour, not to 60 minutes', () => {
    expect(humanizeRetryAfter(59 * 60 + 30)).toBe('1 hour');
  });

  it('says hours under a day, rounded', () => {
    expect(humanizeRetryAfter(3600)).toBe('1 hour');
    expect(humanizeRetryAfter(3600 * 2 + 600)).toBe('2 hours');
    expect(humanizeRetryAfter(3600 * 23)).toBe('23 hours');
  });

  it('says days from a day on', () => {
    expect(humanizeRetryAfter(86400)).toBe('1 day');
    expect(humanizeRetryAfter(86400 * 2)).toBe('2 days');
  });
});

describe('supportUserMessage (the R13 table)', () => {
  it('429 -> the rate-limit line with the humanized wait', () => {
    expect(
      supportUserMessage({ code: 'RATE_LIMITED', retryAfterSeconds: 7200 }),
    ).toBe("You've sent a lot of messages. Try again in 2 hours.");
  });

  it('429 without a wait falls back to a minute', () => {
    expect(supportUserMessage({ code: 'RATE_LIMITED' })).toBe(
      "You've sent a lot of messages. Try again in 1 minute.",
    );
  });

  it('ATTACHMENT_INVALID and ATTACHMENT_REJECTED -> the thumbnail line', () => {
    expect(supportUserMessage({ code: 'ATTACHMENT_INVALID' })).toBe(
      SUPPORT_STRINGS.errors.attachmentInvalid,
    );
    expect(supportUserMessage({ code: 'ATTACHMENT_REJECTED' })).toBe(
      SUPPORT_STRINGS.errors.attachmentInvalid,
    );
  });

  it('STORAGE_UNAVAILABLE -> upload failed', () => {
    expect(supportUserMessage({ code: 'STORAGE_UNAVAILABLE' })).toBe(
      'Upload failed. Try again.',
    );
  });

  it('TICKET_CLOSED -> the closed notice', () => {
    expect(supportUserMessage({ code: 'TICKET_CLOSED', ticketId: 't' })).toBe(
      'This conversation is closed.',
    );
  });

  it('NOT_FOUND -> the not-found line', () => {
    expect(supportUserMessage({ code: 'NOT_FOUND' })).toBe(
      "We couldn't find that message.",
    );
  });

  it('AUTH_ERROR (the gate) -> the feature-unavailable line', () => {
    expect(supportUserMessage({ code: 'AUTH_ERROR' })).toBe(
      SUPPORT_STRINGS.errors.featureUnavailable,
    );
  });

  it('INVALID_INPUT (a Zod 400) -> check your message', () => {
    expect(supportUserMessage({ code: 'INVALID_INPUT' })).toBe(
      'Please check your message and try again.',
    );
  });

  it('everything else -> the generic line', () => {
    for (const code of ['CURSOR_INVALID', 'NETWORK', 'UNKNOWN'] as const) {
      expect(supportUserMessage({ code })).toBe(SUPPORT_STRINGS.errors.generic);
    }
  });
});
