/**
 * The support API client (support modal A2, S13): every 2xx body is parsed
 * with the shared schema, every refusal becomes a `SupportApiError` that
 * still carries `retryAfterSeconds` and `ticketId`, a 409 on a reply is the
 * `closed` result, and any 403 is the gate-off signal.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  CreateTicketSchema,
  type SupportAttachment,
  type SupportContext,
  type SupportMessage,
  type SupportTicket,
} from '@my-eb-app/shared/schemas/support';

const { mockFetchWithAuth } = vi.hoisted(() => ({
  mockFetchWithAuth: vi.fn(),
}));

vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: mockFetchWithAuth,
}));

import {
  SUPPORT_UPLOAD_TIMEOUT_MS,
  SupportApiService,
  supportApiService,
} from './SupportApiService';
import { SupportApiError } from './SupportApiError';
import { SUPPORT_STRINGS } from '../supportStrings';

const TICKET_ID = '11111111-1111-4111-8111-111111111111';
const MESSAGE_ID = '22222222-2222-4222-8222-222222222222';
const ATTACHMENT_ID = '33333333-3333-4333-8333-333333333333';

/** The capsule as the server builds it (every field nullable, strict). */
const context: SupportContext = {
  appVersion: '1.9.1188',
  platform: 'web',
  route: '/budgets',
  userAgent: null,
  locale: 'en-US',
  timezone: 'America/Los_Angeles',
  isPremium: false,
  tier: 'free',
  accountAgeDays: 12,
  lastLoginAt: null,
  plaidLinked: false,
  lastPlaidSyncAt: null,
  lastPlaidSyncStatus: null,
  budgetCount: 1,
  receiptCount: 0,
  recentErrors: [],
  _degraded: [],
};

const ticket: SupportTicket = {
  id: TICKET_ID,
  category: 'bug',
  status: 'open',
  subject: 'The chart is blank',
  providedName: null,
  source: 'modal',
  context,
  createdAt: '2026-09-06T10:00:00.000Z',
  updatedAt: '2026-09-06T10:00:00.000Z',
  firstResponseAt: null,
  solvedAt: null,
  closedAt: null,
};

const message: SupportMessage = {
  id: MESSAGE_ID,
  ticketId: TICKET_ID,
  authorRole: 'user',
  body: 'The chart is blank on the budgets page.',
  createdAt: '2026-09-06T10:00:00.000Z',
};

const attachment: SupportAttachment = {
  id: ATTACHMENT_ID,
  ticketId: TICKET_ID,
  messageId: MESSAGE_ID,
  mime: 'image/png',
  sizeBytes: 1024,
  createdAt: '2026-09-06T10:00:00.000Z',
};

const thread = { ticket, messages: [message], attachments: [attachment] };

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function textResponse(status: number, body: string): Response {
  return new Response(body, { status });
}

/** The (url, options) of the n-th call. */
function call(n = 0): [string, Record<string, unknown>] {
  const [url, options] = mockFetchWithAuth.mock.calls[n];
  return [url as string, (options ?? {}) as Record<string, unknown>];
}

describe('SupportApiService', () => {
  beforeEach(() => {
    mockFetchWithAuth.mockReset();
  });

  it('is a singleton', () => {
    expect(SupportApiService.getInstance()).toBe(supportApiService);
    expect(SupportApiService.getInstance()).toBe(
      SupportApiService.getInstance(),
    );
  });

  describe('createTicket', () => {
    it('POSTs the CreateTicket body with the correlation id and parses the 201', async () => {
      mockFetchWithAuth.mockResolvedValue(jsonResponse(201, thread));
      const body = {
        category: 'bug' as const,
        message: 'The chart is blank on the budgets page.',
        appVersion: '1.9.1188',
        platform: 'web' as const,
      };

      const result = await supportApiService.createTicket(body, {
        correlationId: 'corr-1',
      });

      const [url, options] = call();
      expect(url).toBe('/api/support/tickets');
      expect(options.method).toBe('POST');
      expect(options.correlationId).toBe('corr-1');
      const sent = JSON.parse(options.body as string);
      expect(sent).toEqual(body);
      expect(CreateTicketSchema.safeParse(sent).success).toBe(true);
      expect(result).toEqual(thread);
    });

    it('works without options (no correlation id)', async () => {
      mockFetchWithAuth.mockResolvedValue(jsonResponse(201, thread));
      await supportApiService.createTicket({
        category: 'question',
        message: 'How do I export?',
        appVersion: '1.9.1188',
        platform: 'ios',
      });
      expect(call()[1].correlationId).toBeUndefined();
    });

    it('turns a 429 into a SupportApiError that keeps retryAfterSeconds and says the R13 line', async () => {
      mockFetchWithAuth.mockResolvedValue(
        jsonResponse(429, {
          error: 'Too many tickets',
          code: 'RATE_LIMITED',
          retryAfterSeconds: 5400,
        }),
      );
      const error = await supportApiService
        .createTicket({
          category: 'bug',
          message: 'x',
          appVersion: '1',
          platform: 'web',
        })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(SupportApiError);
      const supportError = error as SupportApiError;
      expect(supportError.status).toBe(429);
      expect(supportError.code).toBe('RATE_LIMITED');
      expect(supportError.retryAfterSeconds).toBe(5400);
      expect(supportError.isRateLimited).toBe(true);
      expect(supportError.message).toBe(
        "You've sent a lot of messages. Try again in 2 hours.",
      );
      // No `response` property: the shared sanitizer would rewrite the
      // message of anything that carries one.
      expect('response' in supportError).toBe(false);
    });

    it('turns a Zod 400 into the invalid-input line', async () => {
      mockFetchWithAuth.mockResolvedValue(
        jsonResponse(400, { error: 'Invalid input', details: [] }),
      );
      const error = (await supportApiService
        .createTicket({
          category: 'bug',
          message: '',
          appVersion: '1',
          platform: 'web',
        })
        .catch((e: unknown) => e)) as SupportApiError;
      expect(error.code).toBe('INVALID_INPUT');
      expect(error.message).toBe(SUPPORT_STRINGS.errors.invalidInput);
    });
  });

  describe('listTickets / getTicket / getProfile', () => {
    it('GETs the list and parses it', async () => {
      mockFetchWithAuth.mockResolvedValue(
        jsonResponse(200, { tickets: [ticket] }),
      );
      const result = await supportApiService.listTickets();
      expect(call()[0]).toBe('/api/support/tickets');
      expect(call()[1].method).toBe('GET');
      expect(result.tickets).toHaveLength(1);
      expect(result.tickets[0].id).toBe(TICKET_ID);
    });

    it('GETs one thread by an encoded id', async () => {
      mockFetchWithAuth.mockResolvedValue(jsonResponse(200, thread));
      const result = await supportApiService.getTicket('a/b');
      expect(call()[0]).toBe('/api/support/tickets/a%2Fb');
      expect(result).toEqual(thread);
    });

    it('GETs the profile, a null name included', async () => {
      mockFetchWithAuth.mockResolvedValue(
        jsonResponse(200, { providedName: null }),
      );
      expect(await supportApiService.getProfile()).toEqual({
        providedName: null,
      });
      expect(call()[0]).toBe('/api/support/profile');
    });

    it('rejects a 2xx body that does not match the shared schema', async () => {
      mockFetchWithAuth.mockResolvedValue(
        jsonResponse(200, { tickets: [{ id: 'not-a-uuid' }] }),
      );
      const error = (await supportApiService
        .listTickets()
        .catch((e: unknown) => e)) as SupportApiError;
      expect(error).toBeInstanceOf(SupportApiError);
      expect(error.code).toBe('UNKNOWN');
      expect(error.status).toBe(200);
      expect(error.message).toBe(SUPPORT_STRINGS.errors.generic);
    });

    it('rejects a 2xx that is not JSON at all', async () => {
      mockFetchWithAuth.mockResolvedValue(textResponse(200, '<html>'));
      const error = (await supportApiService
        .getProfile()
        .catch((e: unknown) => e)) as SupportApiError;
      expect(error.code).toBe('UNKNOWN');
    });

    it('reads any 403 as the gate being off (S8), the JSON envelope or not', async () => {
      mockFetchWithAuth.mockResolvedValueOnce(
        jsonResponse(403, {
          error: 'Feature not available',
          code: 'AUTH_ERROR',
          message: 'Feature not available',
        }),
      );
      const withEnvelope = (await supportApiService
        .listTickets()
        .catch((e: unknown) => e)) as SupportApiError;
      expect(withEnvelope.isGateOff).toBe(true);
      expect(withEnvelope.code).toBe('AUTH_ERROR');
      expect(withEnvelope.message).toBe(
        SUPPORT_STRINGS.errors.featureUnavailable,
      );

      mockFetchWithAuth.mockResolvedValueOnce(
        textResponse(403, 'Feature not available'),
      );
      const asText = (await supportApiService
        .listTickets()
        .catch((e: unknown) => e)) as SupportApiError;
      expect(asText.isGateOff).toBe(true);
      expect(asText.code).toBe('AUTH_ERROR');
    });

    it('reads a 404 as not found', async () => {
      mockFetchWithAuth.mockResolvedValue(
        jsonResponse(404, { error: 'Ticket not found', code: 'NOT_FOUND' }),
      );
      const error = (await supportApiService
        .getTicket(TICKET_ID)
        .catch((e: unknown) => e)) as SupportApiError;
      expect(error.isNotFound).toBe(true);
      expect(error.isGateOff).toBe(false);
      expect(error.message).toBe(SUPPORT_STRINGS.thread.notFound);
    });

    it('wraps a thrown fetch (network, timeout) as a NETWORK support error', async () => {
      mockFetchWithAuth.mockRejectedValue(new TypeError('Failed to fetch'));
      const error = (await supportApiService
        .listTickets()
        .catch((e: unknown) => e)) as SupportApiError;
      expect(error).toBeInstanceOf(SupportApiError);
      expect(error.code).toBe('NETWORK');
      expect(error.status).toBe(0);
      expect(error.message).toBe(SUPPORT_STRINGS.errors.generic);
    });
  });

  describe('addMessage (the result union)', () => {
    const reply = { message, attachments: [], status: 'open' as const };

    it('POSTs the body with the correlation id and answers ok with the parsed 201', async () => {
      mockFetchWithAuth.mockResolvedValue(jsonResponse(201, reply));
      const result = await supportApiService.addMessage(
        TICKET_ID,
        { body: 'Still blank.', attachmentIds: [ATTACHMENT_ID] },
        { correlationId: 'corr-2' },
      );
      const [url, options] = call();
      expect(url).toBe(`/api/support/tickets/${TICKET_ID}/messages`);
      expect(options.method).toBe('POST');
      expect(options.correlationId).toBe('corr-2');
      expect(JSON.parse(options.body as string)).toEqual({
        body: 'Still blank.',
        attachmentIds: [ATTACHMENT_ID],
      });
      expect(result).toEqual({ ok: true, response: reply });
    });

    it('answers closed on a 409 TICKET_CLOSED, with the ticketId kept', async () => {
      mockFetchWithAuth.mockResolvedValue(
        jsonResponse(409, {
          error: 'Ticket is closed',
          code: 'TICKET_CLOSED',
          ticketId: TICKET_ID,
        }),
      );
      const result = await supportApiService.addMessage(TICKET_ID, {
        body: 'x',
      });
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('unreachable');
      expect(result.reason).toBe('closed');
      expect(result.error.ticketId).toBe(TICKET_ID);
      expect(result.error.isClosed).toBe(true);
      expect(result.error.message).toBe(SUPPORT_STRINGS.thread.closedNotice);
    });

    it('answers rate_limited on a 429 with the wait', async () => {
      mockFetchWithAuth.mockResolvedValue(
        jsonResponse(429, { code: 'RATE_LIMITED', retryAfterSeconds: 120 }),
      );
      const result = await supportApiService.addMessage(TICKET_ID, {
        body: 'x',
      });
      if (result.ok) throw new Error('unreachable');
      expect(result.reason).toBe('rate_limited');
      expect(result.error.retryAfterSeconds).toBe(120);
      expect(result.error.message).toBe(
        "You've sent a lot of messages. Try again in 2 minutes.",
      );
    });

    it('answers error on anything else, a thrown fetch included, never throwing', async () => {
      mockFetchWithAuth.mockResolvedValueOnce(
        jsonResponse(404, { code: 'NOT_FOUND' }),
      );
      const notFound = await supportApiService.addMessage(TICKET_ID, {
        body: 'x',
      });
      if (notFound.ok) throw new Error('unreachable');
      expect(notFound.reason).toBe('error');
      expect(notFound.error.isNotFound).toBe(true);

      mockFetchWithAuth.mockRejectedValueOnce(new Error('timeout'));
      const network = await supportApiService.addMessage(TICKET_ID, {
        body: 'x',
      });
      if (network.ok) throw new Error('unreachable');
      expect(network.reason).toBe('error');
      expect(network.error.code).toBe('NETWORK');
    });
  });

  describe('uploadAttachment', () => {
    const upload = {
      imageBase64: 'A'.repeat(200),
      mimeType: 'image/png' as const,
    };

    it('POSTs the base64 body with the 30 s timeout and parses the id', async () => {
      const response = {
        attachmentId: ATTACHMENT_ID,
        mime: 'image/png',
        sizeBytes: 1024,
      };
      mockFetchWithAuth.mockResolvedValue(jsonResponse(201, response));
      const result = await supportApiService.uploadAttachment(upload);
      const [url, options] = call();
      expect(url).toBe('/api/support/attachments');
      expect(options.method).toBe('POST');
      expect(options.timeoutMs).toBe(SUPPORT_UPLOAD_TIMEOUT_MS);
      expect(SUPPORT_UPLOAD_TIMEOUT_MS).toBe(30_000);
      expect(JSON.parse(options.body as string)).toEqual(upload);
      expect(result).toEqual(response);
    });

    it('maps ATTACHMENT_REJECTED to the thumbnail line and STORAGE_UNAVAILABLE to upload failed', async () => {
      mockFetchWithAuth.mockResolvedValueOnce(
        jsonResponse(400, {
          error: 'Not an image',
          code: 'ATTACHMENT_REJECTED',
        }),
      );
      const rejected = (await supportApiService
        .uploadAttachment(upload)
        .catch((e: unknown) => e)) as SupportApiError;
      expect(rejected.code).toBe('ATTACHMENT_REJECTED');
      expect(rejected.message).toBe(SUPPORT_STRINGS.errors.attachmentInvalid);

      mockFetchWithAuth.mockResolvedValueOnce(
        jsonResponse(502, {
          error: 'Storage unavailable',
          code: 'STORAGE_UNAVAILABLE',
        }),
      );
      const storage = (await supportApiService
        .uploadAttachment(upload)
        .catch((e: unknown) => e)) as SupportApiError;
      expect(storage.code).toBe('STORAGE_UNAVAILABLE');
      expect(storage.status).toBe(502);
      expect(storage.message).toBe(SUPPORT_STRINGS.errors.uploadFailed);
    });
  });

  describe('fetchAttachmentBlob (S7)', () => {
    it('GETs the bytes through fetchWithAuth and answers the blob', async () => {
      const bytes = new Uint8Array([137, 80, 78, 71]);
      mockFetchWithAuth.mockResolvedValue(
        new Response(bytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        }),
      );
      const blob = await supportApiService.fetchAttachmentBlob(
        TICKET_ID,
        ATTACHMENT_ID,
      );
      expect(call()[0]).toBe(
        `/api/support/tickets/${TICKET_ID}/attachments/${ATTACHMENT_ID}`,
      );
      expect(call()[1].method).toBe('GET');
      expect(blob.size).toBe(4);
    });

    it('throws the typed error on a refusal (a 404 attachment)', async () => {
      mockFetchWithAuth.mockResolvedValue(
        jsonResponse(404, { error: 'Attachment not found', code: 'NOT_FOUND' }),
      );
      const error = (await supportApiService
        .fetchAttachmentBlob(TICKET_ID, ATTACHMENT_ID)
        .catch((e: unknown) => e)) as SupportApiError;
      expect(error).toBeInstanceOf(SupportApiError);
      expect(error.isNotFound).toBe(true);
    });
  });
});

describe('SupportApiError', () => {
  it('fromUnknown passes a support error through and wraps anything else', () => {
    const own = new SupportApiError(409, {
      code: 'TICKET_CLOSED',
      ticketId: 't',
    });
    expect(SupportApiError.fromUnknown(own)).toBe(own);
    const wrapped = SupportApiError.fromUnknown('nope');
    expect(wrapped.code).toBe('NETWORK');
    expect(wrapped.name).toBe('SupportApiError');
  });

  it('fromResponse reads a non-JSON body as an empty envelope', async () => {
    const error = await SupportApiError.fromResponse(
      textResponse(500, 'Internal Server Error'),
    );
    expect(error.status).toBe(500);
    expect(error.code).toBe('UNKNOWN');
    expect(error.retryAfterSeconds).toBeUndefined();
    expect(error.ticketId).toBeUndefined();
  });

  it('a custom message wins over the mapped one', () => {
    const error = new SupportApiError(0, { code: 'NETWORK' }, 'custom');
    expect(error.message).toBe('custom');
  });
});
