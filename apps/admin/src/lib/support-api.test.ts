/**
 * The data layer over a faked `proxyFetch` (slice plan B.1: it needs no live
 * route). What is proved here is what a component depends on and cannot
 * check for itself: the exact path and body each call sends, that a
 * malformed response is a refusal rather than data, that a refusal is worded
 * from its CODE, and that an invalid body never leaves the browser.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORT_STRINGS } from '@/app/(app)/support/strings';

const { proxyFetch, proxyFetchBlob } = vi.hoisted(() => ({
  proxyFetch: vi.fn(),
  proxyFetchBlob: vi.fn(),
}));
vi.mock('@/lib/proxy-client', () => ({ proxyFetch, proxyFetchBlob }));

import {
  createMacro,
  deleteMacro,
  fetchAttachment,
  getTicket,
  listMacros,
  listTickets,
  patchMacro,
  patchTicket,
  postMessage,
} from './support-api';

const TICKET_ID = '11111111-1111-4111-8111-111111111111';
const MESSAGE_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const MACRO_ID = '44444444-4444-4444-8444-444444444444';
const ATTACHMENT_ID = '55555555-5555-4555-8555-555555555555';

const NOW = '2026-09-07T00:00:00.000Z';

/** The fields a queue row and a thread ticket share (`StaffTicketSchema`). */
const ticketFields = {
  id: TICKET_ID,
  category: 'bug' as const,
  status: 'open' as const,
  subject: 'The chart is blank',
  providedName: null,
  source: 'modal' as const,
  createdAt: NOW,
  updatedAt: NOW,
  firstResponseAt: null,
  solvedAt: null,
  closedAt: null,
  userId: USER_ID,
  userEmail: 'owner@example.com',
};

/** A queue row: the ticket without its capsule, plus the two queue-only fields. */
const queueRow = { ...ticketFields, isPremium: true, lastMessageAt: NOW };

/** The whole capsule: strict, so every field has to be present. */
const context = {
  appVersion: '1.9.1188',
  platform: 'ios' as const,
  route: '/receipts',
  userAgent: null,
  locale: 'en-CA',
  timezone: 'America/Halifax',
  isPremium: true,
  tier: null,
  accountAgeDays: 42,
  lastLoginAt: NOW,
  plaidLinked: false,
  lastPlaidSyncAt: null,
  lastPlaidSyncStatus: null,
  budgetCount: 2,
  receiptCount: 7,
  recentErrors: [],
  _degraded: [],
};

/** The ticket as the thread returns it: the capsule, no queue-only fields. */
const ticket = { ...ticketFields, context };

const message = {
  id: MESSAGE_ID,
  ticketId: TICKET_ID,
  authorRole: 'staff' as const,
  body: 'On it.',
  createdAt: NOW,
  visibility: 'public' as const,
  authorUserId: USER_ID,
};

const macro = {
  id: MACRO_ID,
  category: null,
  title: 'Refund steps',
  body: 'Here is how a refund works.',
  createdAt: NOW,
  updatedAt: NOW,
};

/** The proxy answered with this status and body. */
function answers(status: number, json: unknown) {
  proxyFetch.mockResolvedValueOnce({ status, json });
}

/** The path (and init) of the single call made. */
function calledWith(index = 0) {
  return proxyFetch.mock.calls[index];
}

beforeEach(() => {
  proxyFetch.mockReset();
  proxyFetchBlob.mockReset();
});

describe('listTickets', () => {
  it('asks for the first page with no query string at all', async () => {
    answers(200, { rows: [queueRow], nextCursor: null });
    const result = await listTickets();
    expect(calledWith()[0]).toBe('api/admin/support/tickets');
    expect(result).toEqual({
      ok: true,
      data: { rows: [queueRow], nextCursor: null },
    });
  });

  it('carries the filters and the cursor it is given, and nothing it is not', async () => {
    answers(200, { rows: [], nextCursor: null });
    await listTickets({ status: 'pending', category: 'payment' });
    expect(calledWith()[0]).toBe(
      'api/admin/support/tickets?status=pending&category=payment',
    );
    // A filter change must start a new page: no cursor was set, so none is sent.
    expect(calledWith()[0]).not.toContain('cursor');

    answers(200, { rows: [], nextCursor: null });
    await listTickets({ status: 'open', cursor: 'abc-123_x' });
    expect(calledWith(1)[0]).toBe(
      'api/admin/support/tickets?status=open&cursor=abc-123_x',
    );
  });

  it('refuses a cursor the backend would refuse, without a request', async () => {
    const result = await listTickets({ cursor: 'not base64url!' });
    expect(proxyFetch).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: false,
      refusal: {
        status: 0,
        code: 'INVALID_INPUT',
        message: SUPPORT_STRINGS.refusal.INVALID_INPUT,
      },
    });
  });

  it('turns a body that does not parse into a refusal, never into data', async () => {
    answers(200, { rows: [{ id: TICKET_ID }], nextCursor: null });
    const result = await listTickets();
    expect(result).toEqual({
      ok: false,
      refusal: {
        status: 200,
        code: 'BAD_RESPONSE',
        message: SUPPORT_STRINGS.refusal.BAD_RESPONSE,
      },
    });
  });

  it('words a refusal from its code, so the two 403s do not read alike', async () => {
    answers(403, { error: 'Not allowed', code: 'NOT_ALLOWLISTED' });
    const allowlist = await listTickets();
    answers(403, { error: 'Not staff', code: 'NOT_STAFF' });
    const staff = await listTickets();

    expect(allowlist).toEqual({
      ok: false,
      refusal: {
        status: 403,
        code: 'NOT_ALLOWLISTED',
        message: SUPPORT_STRINGS.refusal.NOT_ALLOWLISTED,
      },
    });
    expect(staff).toEqual({
      ok: false,
      refusal: {
        status: 403,
        code: 'NOT_STAFF',
        message: SUPPORT_STRINGS.refusal.NOT_STAFF,
      },
    });
    expect(allowlist).not.toEqual(staff);
  });

  it('falls back to the status when the refusal carried no code', async () => {
    answers(500, '<html>');
    await expect(listTickets()).resolves.toEqual({
      ok: false,
      refusal: {
        status: 500,
        code: null,
        message: SUPPORT_STRINGS.status.server,
      },
    });
  });

  it('turns a rejected fetch into a refusal instead of throwing at a component', async () => {
    proxyFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(listTickets()).resolves.toEqual({
      ok: false,
      refusal: {
        status: 0,
        code: 'NETWORK_FAILED',
        message: SUPPORT_STRINGS.refusal.NETWORK_FAILED,
      },
    });
  });
});

describe('getTicket', () => {
  it('reads the whole thread in one request and encodes the id', async () => {
    answers(200, {
      ticket,
      messages: [message],
      attachments: [],
      events: [],
    });
    const result = await getTicket(TICKET_ID);
    expect(proxyFetch).toHaveBeenCalledTimes(1);
    expect(calledWith()[0]).toBe(`api/admin/support/tickets/${TICKET_ID}`);
    expect(result.ok && result.data.messages[0].visibility).toBe('public');

    answers(404, { error: 'Ticket not found', code: 'NOT_FOUND' });
    await getTicket('../stats');
    expect(calledWith(1)[0]).toBe('api/admin/support/tickets/..%2Fstats');
  });
});

describe('postMessage', () => {
  it('sends the body the backend validates, as JSON', async () => {
    answers(201, { message, status: 'pending' });
    const result = await postMessage(TICKET_ID, {
      body: 'On it.',
      visibility: 'public',
    });

    const [path, init] = calledWith();
    expect(path).toBe(`api/admin/support/tickets/${TICKET_ID}/messages`);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({
      body: 'On it.',
      visibility: 'public',
    });
    expect(result).toEqual({
      ok: true,
      data: { message, status: 'pending' },
    });
  });

  it('never sends an empty body or an unknown audience', async () => {
    const empty = await postMessage(TICKET_ID, {
      body: '',
      visibility: 'public',
    });
    const wrongAudience = await postMessage(TICKET_ID, {
      body: 'x',
      visibility: 'everyone' as unknown as 'public',
    });
    expect(proxyFetch).not.toHaveBeenCalled();
    expect(empty.ok).toBe(false);
    expect(wrongAudience.ok).toBe(false);
  });
});

describe('patchTicket', () => {
  it('sends only the fields it was given', async () => {
    answers(200, { ticket });
    await patchTicket(TICKET_ID, { status: 'solved' });
    const [path, init] = calledWith();
    expect(path).toBe(`api/admin/support/tickets/${TICKET_ID}`);
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body)).toEqual({ status: 'solved' });
  });

  it('refuses an empty patch before it reaches the network', async () => {
    const result = await patchTicket(TICKET_ID, {});
    expect(proxyFetch).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
  });
});

describe('macros', () => {
  it('lists the whole library in one call', async () => {
    answers(200, { macros: [macro] });
    const result = await listMacros();
    expect(calledWith()[0]).toBe('api/admin/support/macros');
    expect(result).toEqual({ ok: true, data: { macros: [macro] } });
  });

  it('creates one and unwraps the envelope', async () => {
    answers(201, { macro });
    const result = await createMacro({ title: 'Refund steps', body: 'Here.' });
    const [path, init] = calledWith();
    expect(path).toBe('api/admin/support/macros');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      title: 'Refund steps',
      body: 'Here.',
    });
    expect(result).toEqual({ ok: true, data: macro });
  });

  it('refuses a title over the bound without a request', async () => {
    const result = await createMacro({ title: 'x'.repeat(81), body: 'Here.' });
    expect(proxyFetch).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
  });

  it('relays a create refusal with its code', async () => {
    answers(401, { error: 'Admin key required', code: 'ADMIN_KEY_REQUIRED' });
    await expect(
      createMacro({ title: 'Refund steps', body: 'Here.' }),
    ).resolves.toEqual({
      ok: false,
      refusal: {
        status: 401,
        code: 'ADMIN_KEY_REQUIRED',
        message: SUPPORT_STRINGS.refusal.ADMIN_KEY_REQUIRED,
      },
    });
  });

  it('patches one, keeping an explicit null category as a real edit', async () => {
    answers(200, { macro });
    const result = await patchMacro(MACRO_ID, { category: null });
    const [path, init] = calledWith();
    expect(path).toBe(`api/admin/support/macros/${MACRO_ID}`);
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body)).toEqual({ category: null });
    expect(result).toEqual({ ok: true, data: macro });
  });

  it('refuses an empty macro patch, and a patch refusal keeps its code', async () => {
    const empty = await patchMacro(MACRO_ID, {});
    expect(proxyFetch).not.toHaveBeenCalled();
    expect(empty.ok).toBe(false);

    answers(404, { error: 'Macro not found', code: 'NOT_FOUND' });
    await expect(patchMacro(MACRO_ID, { title: 'New' })).resolves.toEqual({
      ok: false,
      refusal: {
        status: 404,
        code: 'NOT_FOUND',
        message: SUPPORT_STRINGS.refusal.NOT_FOUND,
      },
    });
  });

  it('deletes one and accepts the 204 that carries no body', async () => {
    answers(204, null);
    const result = await deleteMacro(MACRO_ID);
    const [path, init] = calledWith();
    expect(path).toBe(`api/admin/support/macros/${MACRO_ID}`);
    expect(init.method).toBe('DELETE');
    expect(result).toEqual({ ok: true, data: null });
  });

  it('relays a delete refusal', async () => {
    answers(404, { error: 'Macro not found', code: 'NOT_FOUND' });
    const result = await deleteMacro(MACRO_ID);
    expect(result).toEqual({
      ok: false,
      refusal: {
        status: 404,
        code: 'NOT_FOUND',
        message: SUPPORT_STRINGS.refusal.NOT_FOUND,
      },
    });
  });
});

describe('fetchAttachment', () => {
  it('reads the bytes through the proxy, never as an <img> source', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    proxyFetchBlob.mockResolvedValueOnce({ status: 200, blob });

    const result = await fetchAttachment(TICKET_ID, ATTACHMENT_ID);

    expect(proxyFetch).not.toHaveBeenCalled();
    expect(proxyFetchBlob).toHaveBeenCalledWith(
      `api/admin/support/tickets/${TICKET_ID}/attachments/${ATTACHMENT_ID}`,
    );
    expect(result).toEqual({ ok: true, data: blob });
  });

  it('words a refusal from its status, because a binary reader has no body', async () => {
    proxyFetchBlob.mockResolvedValueOnce({ status: 404, blob: null });
    await expect(fetchAttachment(TICKET_ID, ATTACHMENT_ID)).resolves.toEqual({
      ok: false,
      refusal: {
        status: 404,
        code: null,
        message: SUPPORT_STRINGS.status.notFound,
      },
    });
  });

  it('treats an unreadable 200 as a bad response', async () => {
    proxyFetchBlob.mockResolvedValueOnce({ status: 200, blob: null });
    await expect(fetchAttachment(TICKET_ID, ATTACHMENT_ID)).resolves.toEqual({
      ok: false,
      refusal: {
        status: 200,
        code: 'BAD_RESPONSE',
        message: SUPPORT_STRINGS.refusal.BAD_RESPONSE,
      },
    });
  });

  it('turns a rejected fetch into a refusal', async () => {
    proxyFetchBlob.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(fetchAttachment(TICKET_ID, ATTACHMENT_ID)).resolves.toEqual({
      ok: false,
      refusal: {
        status: 0,
        code: 'NETWORK_FAILED',
        message: SUPPORT_STRINGS.refusal.NETWORK_FAILED,
      },
    });
  });
});
