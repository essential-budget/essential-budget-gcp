/**
 * The thread over a faked TRANSPORT (milestone R6, R7, S6, S8), so every
 * case runs the real path building, the real `StaffThreadSchema` parse and
 * the real refusal mapper.
 *
 * Two assertions are load-bearing:
 *  - an internal note carries its own marker and a public reply does not.
 *    Rendering them alike does not break the screen; it changes what the
 *    next reply says, which is worse and quieter.
 *  - the whole view costs exactly ONE `GET /tickets/:id`. The count is
 *    scoped to the ticket path rather than to total requests, because this
 *    screen's own attachments (and C.3's macro list) are legitimate extra
 *    calls, and a total count would either measure nothing or be deleted by
 *    the next slice, taking S6's only protection with it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { TicketEvent, TicketEventKind } from '@my-eb-app/admin-shared';
import { SUPPORT_CATEGORY_LABELS } from '@my-eb-app/shared/schemas/support';

const { proxyFetch, proxyFetchBlob } = vi.hoisted(() => ({
  proxyFetch: vi.fn(),
  proxyFetchBlob: vi.fn(),
}));
vi.mock('@/lib/proxy-client', () => ({ proxyFetch, proxyFetchBlob }));

import {
  SupportThread,
  applyPatchedTicket,
  applyPostedMessage,
  attachmentsByMessage,
  formatEventChange,
} from './support-thread';
import { formatMoment } from '../format';
import { SUPPORT_STRINGS } from '../strings';

const TICKET = '11111111-1111-4111-8111-111111111111';
/** A second ticket, for the read the operator navigates away from. */
const OTHER_TICKET = '55555555-5555-4555-8555-555555555555';
const USER = '44444444-4444-4444-8444-444444444444';
const OPENED = '2026-09-01T09:00:00.000Z';
const REPLIED = '2026-09-02T10:30:00.000Z';
const TICKET_PATH = `api/admin/support/tickets/${TICKET}`;
const MACROS_PATH = 'api/admin/support/macros';

let nextId = 0;

function id(): string {
  nextId += 1;
  return `00000000-0000-4000-8000-${String(nextId).padStart(12, '0')}`;
}

const EMPTY_CONTEXT = {
  appVersion: '3.4.5',
  platform: 'web' as const,
  route: '/budgets',
  userAgent: null,
  locale: null,
  timezone: null,
  isPremium: null,
  tier: null,
  accountAgeDays: null,
  lastLoginAt: null,
  plaidLinked: null,
  lastPlaidSyncAt: null,
  lastPlaidSyncStatus: null,
  budgetCount: null,
  receiptCount: null,
  recentErrors: null,
  _degraded: [],
};

function ticket(overrides: Record<string, unknown> = {}) {
  return {
    id: TICKET,
    category: 'bug' as const,
    status: 'pending' as const,
    subject: 'The chart is blank',
    providedName: null,
    source: 'modal' as const,
    context: EMPTY_CONTEXT,
    createdAt: OPENED,
    updatedAt: REPLIED,
    firstResponseAt: REPLIED,
    solvedAt: null,
    closedAt: null,
    userId: USER,
    userEmail: 'owner@example.com',
    ...overrides,
  };
}

function message(overrides: Record<string, unknown> = {}) {
  return {
    id: id(),
    ticketId: TICKET,
    authorRole: 'user' as const,
    body: 'A message body',
    createdAt: OPENED,
    visibility: 'public' as const,
    authorUserId: USER,
    ...overrides,
  };
}

function attachment(messageId: string | null) {
  return {
    id: id(),
    ticketId: TICKET,
    messageId,
    mime: 'image/png' as const,
    sizeBytes: 1024,
    createdAt: OPENED,
    userId: USER,
  };
}

function event(
  kind: TicketEventKind,
  data: Record<string, unknown> | null = null,
): TicketEvent {
  return {
    id: id(),
    ticketId: TICKET,
    actorUserId: USER,
    kind,
    data,
    createdAt: OPENED,
  };
}

function thread(overrides: Record<string, unknown> = {}) {
  return {
    ticket: ticket(),
    messages: [],
    attachments: [],
    events: [],
    ...overrides,
  };
}

/** What `POST /tickets/:id/messages` answers: the message and the new status. */
function postedMessage(overrides: Record<string, unknown> = {}) {
  return {
    message: message({
      authorRole: 'staff',
      visibility: 'public',
      body: 'The staff answer',
    }),
    status: 'pending' as const,
    ...overrides,
  };
}

/** Queue one proxied answer for the ticket read. */
function answer(status: number, json: unknown): void {
  proxyFetch.mockResolvedValueOnce({ status, json });
}

/**
 * How many times the ticket itself was READ (S6's whole assertion). Scoped
 * to calls that carry no method, because C.3's `PATCH /tickets/:id` goes to
 * the same path and is a write, not a second read of the thread.
 */
function ticketReads(): number {
  return proxyFetch.mock.calls.filter(
    (call) =>
      call[0] === TICKET_PATH &&
      (call[1] as RequestInit | undefined)?.method === undefined,
  ).length;
}

describe('formatEventChange', () => {
  it('words a status and a category change, never the wire member', () => {
    const status = formatEventChange(
      event('status_changed', { from: 'open', to: 'pending' }),
    );
    expect(status).toContain(SUPPORT_STRINGS.ticketStatus.open);
    expect(status).toContain(SUPPORT_STRINGS.ticketStatus.pending);
    expect(status).not.toContain('pending');

    const category = formatEventChange(
      event('category_changed', {
        from: 'bug',
        to: 'feature_request',
      }),
    );
    expect(category).toContain(SUPPORT_CATEGORY_LABELS.bug);
    expect(category).toContain(SUPPORT_CATEGORY_LABELS.feature_request);
    expect(category).not.toContain('feature_request');
  });

  it('shows a subject change as written, and says nothing without a change', () => {
    expect(
      formatEventChange(event('subject_changed', { from: 'Old', to: 'New' })),
    ).toBe(`Old ${SUPPORT_STRINGS.thread.changeArrow} New`);
    expect(formatEventChange(event('created'))).toBeNull();
    expect(
      formatEventChange(event('message_added', { messageId: 'm' })),
    ).toBeNull();
    // A payload this app does not recognise is not guessed at.
    expect(
      formatEventChange(event('status_changed', { from: 1, to: 2 })),
    ).toBeNull();
    // An unknown member is shown as it came rather than dropped.
    expect(
      formatEventChange(
        event('status_changed', { from: 'open', to: 'archived' }),
      ),
    ).toContain('archived');
  });
});

describe('attachmentsByMessage', () => {
  it('groups by message and leaves an unbound row out of the conversation', () => {
    const first = attachment('m-1');
    const second = attachment('m-1');
    const other = attachment('m-2');
    const unbound = attachment(null);
    const byMessage = attachmentsByMessage([first, second, other, unbound]);

    expect(byMessage.get('m-1')).toEqual([first, second]);
    expect(byMessage.get('m-2')).toEqual([other]);
    expect(byMessage.size).toBe(2);
  });
});

describe('applyPostedMessage and applyPatchedTicket', () => {
  const reading = `${TICKET}|0`;
  const state = {
    reading,
    thread: { ticket: ticket(), messages: [], attachments: [], events: [] },
  };

  it('appends the message and takes the status the backend reported', () => {
    const response = postedMessage({ status: 'solved' as const });
    const next = applyPostedMessage(state, reading, response);
    expect(next?.thread.messages).toEqual([response.message]);
    expect(next?.thread.ticket.status).toBe('solved');
    // Everything else on the ticket is untouched.
    expect(next?.thread.ticket.subject).toBe(state.thread.ticket.subject);
  });

  it('replaces the ticket a PATCH answered with, and nothing else', () => {
    const patched = ticket({ subject: 'Renamed', status: 'closed' });
    const next = applyPatchedTicket(state, reading, patched);
    expect(next?.thread.ticket).toBe(patched);
    expect(next?.thread.events).toBe(state.thread.events);
  });

  it('writes into no reading but its own', () => {
    // The operator moved to another ticket while the write was in flight.
    // Folding the answer in would splice one ticket's reply into another's.
    const stale = `${TICKET}|1`;
    expect(applyPostedMessage(state, stale, postedMessage())).toBe(state);
    expect(applyPatchedTicket(state, stale, ticket())).toBe(state);
    expect(applyPostedMessage(null, reading, postedMessage())).toBeNull();
    expect(applyPatchedTicket(null, reading, ticket())).toBeNull();
  });
});

describe('SupportThread', () => {
  beforeEach(() => {
    proxyFetch.mockReset();
    proxyFetchBlob.mockReset();
    nextId = 0;
    // The composer C.3 mounts reads the macro library once the thread lands.
    // Queued `answer()` values are consumed first, so every case below still
    // reads exactly as it did; this is only what the macro path falls back
    // to, and it keeps the two writes' paths answerable by default.
    proxyFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === MACROS_PATH) return { status: 200, json: { macros: [] } };
      if (init?.method === 'POST') {
        return { status: 201, json: postedMessage() };
      }
      if (init?.method === 'PATCH') {
        return { status: 200, json: { ticket: ticket({ status: 'solved' }) } };
      }
      return { status: 404, json: { error: 'not found', code: 'NOT_FOUND' } };
    });
  });

  it('builds the whole view from one request, capsule included', async () => {
    answer(200, {
      ...thread({
        messages: [message({ body: 'It is blank' })],
        events: [event('created')],
      }),
    });
    render(<SupportThread ticketId={TICKET} />);

    expect(await screen.findByText('It is blank')).toBeInTheDocument();

    // The header, from the same response.
    expect(
      screen.getByRole('heading', { level: 1, name: 'The chart is blank' }),
    ).toBeInTheDocument();
    const header = screen.getByTestId('ticket-header');
    expect(
      within(header).getByText(SUPPORT_STRINGS.ticketStatus.pending),
    ).toBeInTheDocument();
    expect(
      within(header).getByText(SUPPORT_CATEGORY_LABELS.bug),
    ).toBeInTheDocument();
    expect(screen.getByText('owner@example.com')).toBeInTheDocument();
    // The ticket, the message and the event all carry the same instant, and
    // every one of them is localised rather than shown as the wire value.
    expect(screen.getAllByText(formatMoment(OPENED)).length).toBeGreaterThan(0);
    expect(screen.queryByText(OPENED)).not.toBeInTheDocument();

    // The capsule, from the ticket's own `context`: no second request.
    expect(
      screen.getByText(SUPPORT_STRINGS.capsule.fields.appVersion),
    ).toBeInTheDocument();
    expect(screen.getByText('3.4.5')).toBeInTheDocument();

    // The history.
    expect(
      screen.getByText(SUPPORT_STRINGS.eventKind.created),
    ).toBeInTheDocument();

    expect(ticketReads()).toBe(1);
    expect(proxyFetch).toHaveBeenCalledWith(TICKET_PATH, undefined);
  });

  it('marks an internal note and leaves a public reply unmarked', async () => {
    answer(200, {
      ...thread({
        messages: [
          message({ body: 'Customer question' }),
          message({
            body: 'Public answer',
            authorRole: 'staff',
            visibility: 'public',
          }),
          message({
            body: 'Staff aside',
            authorRole: 'staff',
            visibility: 'internal',
          }),
        ],
      }),
    });
    render(<SupportThread ticketId={TICKET} />);
    await screen.findByText('Staff aside');

    const [fromCustomer, publicReply, note] =
      screen.getAllByTestId('thread-message');

    expect(
      within(note).getByText(SUPPORT_STRINGS.thread.internal),
    ).toBeInTheDocument();
    expect(note).toHaveAttribute('data-visibility', 'internal');

    // The reply the customer can read carries no marker, and neither does
    // the customer's own message.
    expect(
      within(publicReply).queryByText(SUPPORT_STRINGS.thread.internal),
    ).not.toBeInTheDocument();
    expect(publicReply).toHaveAttribute('data-visibility', 'public');
    expect(
      within(fromCustomer).queryByText(SUPPORT_STRINGS.thread.internal),
    ).not.toBeInTheDocument();

    // Author by role, never by a staff member's identity.
    expect(
      within(fromCustomer).getByText(SUPPORT_STRINGS.thread.fromCustomer),
    ).toBeInTheDocument();
    expect(
      within(publicReply).getByText(SUPPORT_STRINGS.thread.fromStaff),
    ).toBeInTheDocument();
  });

  it('renders each message its own attachments, and never re-reads the ticket', async () => {
    const first = message({ body: 'With a screenshot' });
    const second = message({ body: 'Without one' });
    answer(200, {
      ...thread({
        messages: [first, second],
        attachments: [attachment(first.id), attachment(null)],
      }),
    });
    proxyFetchBlob.mockResolvedValue({ status: 404, blob: null });
    render(<SupportThread ticketId={TICKET} />);
    await screen.findByText('With a screenshot');

    const [withImage, withoutImage] = screen.getAllByTestId('thread-message');
    await waitFor(() =>
      expect(
        within(withImage).getByText(
          SUPPORT_STRINGS.thread.attachmentUnavailable,
        ),
      ).toBeInTheDocument(),
    );
    expect(
      within(withoutImage).queryByText(
        SUPPORT_STRINGS.thread.attachmentUnavailable,
      ),
    ).not.toBeInTheDocument();

    // The unbound row belongs to no bubble, so exactly one image was read...
    expect(proxyFetchBlob).toHaveBeenCalledTimes(1);
    // ...and reading an attachment is not a second read of the ticket.
    expect(ticketReads()).toBe(1);
  });

  it('names every event kind it can be handed, with what changed', async () => {
    answer(200, {
      ...thread({
        events: [
          event('created'),
          event('status_changed', { from: 'open', to: 'pending' }),
          event('viewed_by_staff'),
        ],
      }),
    });
    render(<SupportThread ticketId={TICKET} />);
    await screen.findByText(SUPPORT_STRINGS.eventKind.created);

    const entries = screen.getAllByTestId('thread-event');
    expect(entries).toHaveLength(3);
    expect(entries[1]).toHaveTextContent(
      SUPPORT_STRINGS.eventKind.status_changed,
    );
    expect(entries[1]).toHaveTextContent(SUPPORT_STRINGS.ticketStatus.pending);
    expect(entries[2]).toHaveTextContent(
      SUPPORT_STRINGS.eventKind.viewed_by_staff,
    );
  });

  it('says so when a ticket has no messages and no history yet', async () => {
    answer(200, { ...thread() });
    render(<SupportThread ticketId={TICKET} />);

    await waitFor(() =>
      expect(screen.getAllByText(SUPPORT_STRINGS.state.empty)).toHaveLength(2),
    );
    expect(screen.queryByTestId('thread-message')).not.toBeInTheDocument();
  });

  it('holds the page shape while the ticket is in flight', async () => {
    let deliver: (value: { status: number; json: unknown }) => void = () => {};
    proxyFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deliver = resolve;
        }),
    );
    render(<SupportThread ticketId={TICKET} />);

    expect(
      screen.getByLabelText(SUPPORT_STRINGS.state.loading),
    ).toBeInTheDocument();
    // The heading falls back to the module's word until the subject lands.
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: SUPPORT_STRINGS.module.threadTitle,
      }),
    ).toBeInTheDocument();

    deliver({ status: 200, json: thread() });
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'The chart is blank',
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText(SUPPORT_STRINGS.state.loading),
    ).not.toBeInTheDocument();
  });

  it('words a refusal by its code, and Retry reads the ticket again', async () => {
    answer(502, { error: 'upstream', code: 'UPSTREAM_UNREACHABLE' });
    render(<SupportThread ticketId={TICKET} />);

    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.UPSTREAM_UNREACHABLE),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('thread-message')).not.toBeInTheDocument();

    answer(200, { ...thread({ messages: [message({ body: 'Back again' })] }) });
    fireEvent.click(
      screen.getByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    );

    expect(await screen.findByText('Back again')).toBeInTheDocument();
    // The refusal is derived away by the new reading, not left underneath.
    expect(
      screen.queryByText(SUPPORT_STRINGS.refusal.UPSTREAM_UNREACHABLE),
    ).not.toBeInTheDocument();
    expect(ticketReads()).toBe(2);
  });

  it('offers no retry for the two refusals the operator must fix', async () => {
    answer(403, { error: 'not staff', code: 'NOT_STAFF' });
    const { unmount } = render(<SupportThread ticketId={TICKET} />);
    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.NOT_STAFF),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    ).not.toBeInTheDocument();
    unmount();

    answer(401, { error: 'no session', code: 'NO_SESSION' });
    render(<SupportThread ticketId={TICKET} />);
    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.NO_SESSION),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    ).not.toBeInTheDocument();
  });

  it('refuses a body that does not match the contract rather than rendering it', async () => {
    // A backend one deploy ahead: `messages` is missing entirely.
    answer(200, { ticket: ticket(), attachments: [], events: [] });
    render(<SupportThread ticketId={TICKET} />);

    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.BAD_RESPONSE),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('thread-message')).not.toBeInTheDocument();
  });

  it('renders the ticket when a timestamp is not an instant at all', async () => {
    // Every timestamp on this screen is a bare `z.string()` on the wire, so
    // this body PARSES: it is contract-legal, not a `BAD_RESPONSE`. There is
    // no error boundary on the admin routes, so a formatter that threw on it
    // would take the whole thread down - the header, the conversation, the
    // history and the refusal path with it - over one unreadable field.
    answer(200, {
      ...thread({
        ticket: ticket({
          createdAt: 'not-a-date',
          context: { ...EMPTY_CONTEXT, lastLoginAt: 'also-not-a-date' },
        }),
        messages: [message({ body: 'It is blank', createdAt: 'nope' })],
        events: [event('created')],
      }),
    });
    render(<SupportThread ticketId={TICKET} />);

    // The screen is whole: subject, conversation, capsule and history.
    expect(await screen.findByText('It is blank')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'The chart is blank' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(SUPPORT_STRINGS.eventKind.created),
    ).toBeInTheDocument();
    expect(screen.getByText('3.4.5')).toBeInTheDocument();
    // The unreadable fields are shown as they came, so the operator can see
    // what the backend actually sent rather than a screen that never loaded.
    expect(screen.getAllByText('not-a-date').length).toBeGreaterThan(0);
    expect(screen.getByText('also-not-a-date')).toBeInTheDocument();
    // A parseable instant on the same body is still localised.
    expect(screen.getAllByText(formatMoment(REPLIED)).length).toBeGreaterThan(
      0,
    );
    // A body this app can read is not a refusal.
    expect(
      screen.queryByText(SUPPORT_STRINGS.refusal.BAD_RESPONSE),
    ).not.toBeInTheDocument();
  });

  it('drops a late answer to a superseded read instead of replacing the ticket on screen', async () => {
    // The route reuses this component across tickets, so a click from one
    // ticket to the next changes `ticketId` with the first read still in
    // flight. The stamp hides the stale answer; letting it WRITE would
    // still blank the ticket the operator is now reading, because the
    // stamped state no longer matches the current reading.
    let deliver: (value: { status: number; json: unknown }) => void = () => {};
    proxyFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deliver = resolve;
        }),
    );
    const { rerender } = render(<SupportThread ticketId={TICKET} />);
    expect(
      screen.getByLabelText(SUPPORT_STRINGS.state.loading),
    ).toBeInTheDocument();

    answer(200, {
      ...thread({
        ticket: ticket({ id: OTHER_TICKET, subject: 'The second ticket' }),
        messages: [message({ ticketId: OTHER_TICKET, body: 'Second body' })],
      }),
    });
    rerender(<SupportThread ticketId={OTHER_TICKET} />);
    expect(await screen.findByText('Second body')).toBeInTheDocument();

    // The abandoned read answers now, for a reading nobody is on.
    deliver({
      status: 200,
      json: thread({
        ticket: ticket({ subject: 'The first ticket' }),
        messages: [message({ body: 'Stale body' })],
      }),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.queryByText('Stale body')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { level: 1, name: 'The first ticket' }),
    ).not.toBeInTheDocument();
    // ...and the ticket in front of the operator is untouched: still there,
    // and not thrown back to the loading skeleton.
    expect(screen.getByText('Second body')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'The second ticket' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText(SUPPORT_STRINGS.state.loading),
    ).not.toBeInTheDocument();
  });

  it('folds a sent reply into the conversation without re-reading the ticket', async () => {
    answer(200, {
      ...thread({ messages: [message({ body: 'It is blank' })] }),
    });
    render(<SupportThread ticketId={TICKET} />);
    await screen.findByText('It is blank');

    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.composer.body), {
      target: { value: 'The staff answer' },
    });
    fireEvent.click(
      screen.getByRole('radio', { name: SUPPORT_STRINGS.composer.public }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: SUPPORT_STRINGS.composer.send }),
    );

    // The reply joins the thread from the POST's own answer...
    expect(await screen.findByText('The staff answer')).toBeInTheDocument();
    expect(screen.getAllByTestId('thread-message')).toHaveLength(2);
    // ...the header takes the status the backend reported with it...
    expect(
      within(screen.getByTestId('ticket-header')).getByText(
        SUPPORT_STRINGS.ticketStatus.pending,
      ),
    ).toBeInTheDocument();
    // ...and the ticket was never read a second time (S6).
    expect(ticketReads()).toBe(1);
  });

  it('folds a field edit in from the PATCH answer, without re-reading', async () => {
    answer(200, { ...thread() });
    render(<SupportThread ticketId={TICKET} />);
    await screen.findByText(SUPPORT_STRINGS.fields.title);

    const header = screen.getByTestId('ticket-header');
    expect(
      within(header).getByText(SUPPORT_STRINGS.ticketStatus.pending),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.fields.subject), {
      target: { value: 'Chart renders empty' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: SUPPORT_STRINGS.fields.save }),
    );

    // The default PATCH answer moves the ticket to `solved`.
    expect(
      await within(screen.getByTestId('ticket-header')).findByText(
        SUPPORT_STRINGS.ticketStatus.solved,
      ),
    ).toBeInTheDocument();
    expect(ticketReads()).toBe(1);
  });
});
