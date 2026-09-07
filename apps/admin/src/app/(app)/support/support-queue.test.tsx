/**
 * The queue over a faked `proxyFetch` (milestone R4, R5). The fake sits at
 * the TRANSPORT, not at `support-api`, so every assertion below runs the
 * real query building, the real schema parse and the real refusal mapper -
 * which is where the mistakes this screen can make actually live.
 *
 * The load-bearing case is the cursor: a filter change must start a NEW
 * page. Carrying the cursor over silently shows the wrong page, and nothing
 * on screen would say so, which is why the refetch assertion reads the URL.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { SUPPORT_CATEGORY_LABELS } from '@my-eb-app/shared/schemas/support';

const { proxyFetch, proxyFetchBlob } = vi.hoisted(() => ({
  proxyFetch: vi.fn(),
  proxyFetchBlob: vi.fn(),
}));
vi.mock('@/lib/proxy-client', () => ({ proxyFetch, proxyFetchBlob }));

import {
  SupportQueue,
  formatMoment,
  isRetryable,
  mergePage,
  queueQuery,
} from './support-queue';
import { SUPPORT_STRINGS, toRefusal } from './strings';

const USER_ID = '33333333-3333-4333-8333-333333333333';
const NOW = '2026-09-07T15:04:00.000Z';

let nextId = 0;

/** A queue row with everything `QueueRowSchema` demands, plus the overrides. */
function row(overrides: Partial<Record<string, unknown>> = {}) {
  nextId += 1;
  return {
    id: `00000000-0000-4000-8000-${String(nextId).padStart(12, '0')}`,
    category: 'bug' as const,
    status: 'open' as const,
    subject: `Ticket ${nextId}`,
    providedName: null,
    source: 'modal' as const,
    createdAt: NOW,
    updatedAt: NOW,
    firstResponseAt: null,
    solvedAt: null,
    closedAt: null,
    userId: USER_ID,
    userEmail: 'owner@example.com',
    isPremium: false,
    lastMessageAt: NOW,
    ...overrides,
  };
}

/** Queue one proxied answer, in the order the queue issues its requests. */
function answer(status: number, json: unknown): void {
  proxyFetch.mockResolvedValueOnce({ status, json });
}

/** The path of the nth request the queue made. */
function requestPath(index: number): string {
  return proxyFetch.mock.calls[index][0] as string;
}

/** Open a filter and choose one of its options, the way a mouse does. */
async function chooseFilter(label: string, option: string): Promise<void> {
  const trigger = screen.getByRole('combobox', { name: label });
  // Base UI opens this control on `mousedown`, not on `click`
  // (`useClick(..., { event: 'mousedown' })` in its `SelectRoot`).
  fireEvent.pointerDown(trigger, { pointerType: 'mouse' });
  fireEvent.mouseDown(trigger);
  const item = await screen.findByRole('option', { name: option });
  // It commits a mouse selection only when the press started on the item, so
  // the pointer-down half of the gesture is part of the test.
  fireEvent.pointerDown(item, { pointerType: 'mouse' });
  fireEvent.click(item);
}

/** The rendered subjects, in order. */
function subjects(): string[] {
  return screen
    .getAllByRole('row')
    .slice(1)
    .map((line) => within(line).getAllByRole('cell')[1].textContent ?? '');
}

describe('queueQuery', () => {
  it('omits an unset filter and sends only the cursor it is given', () => {
    expect(queueQuery('any', 'any')).toEqual({});
    expect(queueQuery('open', 'any')).toEqual({ status: 'open' });
    expect(queueQuery('any', 'payment')).toEqual({ category: 'payment' });
    expect(queueQuery('open', 'payment', 'cur')).toEqual({
      status: 'open',
      category: 'payment',
      cursor: 'cur',
    });
  });
});

describe('mergePage', () => {
  const first = { rows: [row({ subject: 'One' })], nextCursor: 'c2' };
  const second = { rows: [row({ subject: 'Two' })], nextCursor: null };

  it('replaces on a first read and appends on a paged one', () => {
    const start = mergePage(null, 'r', null, first);
    expect(start).toEqual({ reading: 'r', rows: first.rows, nextCursor: 'c2' });

    const paged = mergePage(start, 'r', 'c2', second);
    expect(paged.rows.map((line) => line.subject)).toEqual(['One', 'Two']);
    expect(paged.nextCursor).toBeNull();
  });

  it('never appends onto a reading nobody is looking at any more', () => {
    // The filters moved on between the request and its answer; the rows the
    // operator can see belong to another reading, so they may not be grown.
    const stale = mergePage(null, 'old', null, first);
    const merged = mergePage(stale, 'new', 'c2', second);
    expect(merged).toEqual({
      reading: 'new',
      rows: second.rows,
      nextCursor: null,
    });
  });
});

describe('formatMoment', () => {
  it('names a ticket nobody has written to, and localises the rest', () => {
    expect(formatMoment(null)).toBe(SUPPORT_STRINGS.queue.noMessages);
    expect(formatMoment(NOW)).toBe(
      new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(NOW)),
    );
    // Whatever the runner's locale, the raw wire value never reaches a cell.
    expect(formatMoment(NOW)).not.toContain('T15:04');
  });
});

describe('isRetryable', () => {
  it('offers Retry for everything except the two the operator must fix', () => {
    expect(isRetryable(toRefusal('NO_SESSION', 401))).toBe(false);
    expect(isRetryable(toRefusal('NOT_STAFF', 403))).toBe(false);
    expect(isRetryable(toRefusal('NOT_FOUND', 404))).toBe(true);
    expect(isRetryable(toRefusal(null, 502))).toBe(true);
    expect(isRetryable(toRefusal('NETWORK_FAILED', 0))).toBe(true);
  });
});

describe('SupportQueue', () => {
  beforeEach(() => {
    proxyFetch.mockReset();
    nextId = 0;
  });

  it('reads the first page with no filter and no cursor, and renders every column', async () => {
    answer(200, {
      rows: [
        row({
          subject: 'The chart is blank',
          category: 'bug',
          status: 'pending',
          userEmail: 'paid@example.com',
          isPremium: true,
        }),
        row({
          subject: 'Where is my receipt',
          category: 'question',
          status: 'open',
          userEmail: 'free@example.com',
          isPremium: null,
          lastMessageAt: null,
        }),
      ],
      nextCursor: null,
    });
    render(<SupportQueue />);

    expect(await screen.findByText('The chart is blank')).toBeInTheDocument();
    expect(proxyFetch).toHaveBeenCalledTimes(1);
    expect(requestPath(0)).toBe('api/admin/support/tickets');

    const [, first, second] = screen.getAllByRole('row');
    const paid = within(first);
    expect(paid.getByText(SUPPORT_CATEGORY_LABELS.bug)).toBeInTheDocument();
    expect(
      paid.getByText(SUPPORT_STRINGS.ticketStatus.pending),
    ).toBeInTheDocument();
    expect(paid.getByText('paid@example.com')).toBeInTheDocument();
    expect(paid.getByText(SUPPORT_STRINGS.queue.premium)).toBeInTheDocument();
    expect(paid.getByText(formatMoment(NOW))).toBeInTheDocument();

    const free = within(second);
    expect(
      free.getByText(SUPPORT_CATEGORY_LABELS.question),
    ).toBeInTheDocument();
    // `isPremium: null` is "not known to be premium", so no marker.
    expect(
      free.queryByText(SUPPORT_STRINGS.queue.premium),
    ).not.toBeInTheDocument();
    expect(
      free.getByText(SUPPORT_STRINGS.queue.noMessages),
    ).toBeInTheDocument();

    // The last page: nothing to page to.
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.queue.more }),
    ).not.toBeInTheDocument();
  });

  it('shows the loading state until the first page answers', async () => {
    let deliver: (value: { status: number; json: unknown }) => void = () => {};
    proxyFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deliver = resolve;
        }),
    );
    render(<SupportQueue />);

    expect(
      screen.getByLabelText(SUPPORT_STRINGS.state.loading),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    deliver({ status: 200, json: { rows: [row()], nextCursor: null } });
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(
      screen.queryByLabelText(SUPPORT_STRINGS.state.loading),
    ).not.toBeInTheDocument();
  });

  it('says so when the queue is empty', async () => {
    answer(200, { rows: [], nextCursor: null });
    render(<SupportQueue />);

    expect(
      await screen.findByText(SUPPORT_STRINGS.state.empty),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('appends the next page and drops the button on the last one', async () => {
    answer(200, {
      rows: [row({ subject: 'First' })],
      nextCursor: 'cursor-two',
    });
    render(<SupportQueue />);
    expect(await screen.findByText('First')).toBeInTheDocument();

    answer(200, { rows: [row({ subject: 'Second' })], nextCursor: null });
    fireEvent.click(
      screen.getByRole('button', { name: SUPPORT_STRINGS.queue.more }),
    );

    await waitFor(() => expect(subjects()).toEqual(['First', 'Second']));
    expect(requestPath(1)).toBe('api/admin/support/tickets?cursor=cursor-two');
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.queue.more }),
    ).not.toBeInTheDocument();
  });

  it('starts a new page on a filter change, carrying no cursor over', async () => {
    answer(200, {
      rows: [row({ subject: 'First' })],
      nextCursor: 'cursor-two',
    });
    render(<SupportQueue />);
    expect(await screen.findByText('First')).toBeInTheDocument();

    // Page twice, so a cursor is definitely in hand when the filter changes.
    answer(200, { rows: [row({ subject: 'Second' })], nextCursor: 'cursor-3' });
    fireEvent.click(
      screen.getByRole('button', { name: SUPPORT_STRINGS.queue.more }),
    );
    await waitFor(() => expect(subjects()).toEqual(['First', 'Second']));

    answer(200, {
      rows: [row({ subject: 'Filtered', status: 'solved' })],
      nextCursor: null,
    });
    await chooseFilter(
      SUPPORT_STRINGS.queue.status,
      SUPPORT_STRINGS.ticketStatus.solved,
    );

    await waitFor(() => expect(subjects()).toEqual(['Filtered']));
    expect(requestPath(2)).toBe('api/admin/support/tickets?status=solved');
    expect(requestPath(2)).not.toContain('cursor');
  });

  it('filters by category the same way', async () => {
    answer(200, { rows: [row({ subject: 'First' })], nextCursor: null });
    render(<SupportQueue />);
    expect(await screen.findByText('First')).toBeInTheDocument();

    answer(200, {
      rows: [row({ subject: 'Billing', category: 'payment' })],
      nextCursor: null,
    });
    await chooseFilter(
      SUPPORT_STRINGS.queue.category,
      SUPPORT_CATEGORY_LABELS.payment,
    );

    await waitFor(() => expect(subjects()).toEqual(['Billing']));
    expect(requestPath(1)).toBe('api/admin/support/tickets?category=payment');
  });

  it('ignores an answer to a request a filter change superseded', async () => {
    let deliverFirst: (value: {
      status: number;
      json: unknown;
    }) => void = () => {};
    proxyFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deliverFirst = resolve;
        }),
    );
    render(<SupportQueue />);

    answer(200, {
      rows: [row({ subject: 'Filtered' })],
      nextCursor: null,
    });
    await chooseFilter(
      SUPPORT_STRINGS.queue.status,
      SUPPORT_STRINGS.ticketStatus.closed,
    );
    expect(await screen.findByText('Filtered')).toBeInTheDocument();

    // The first request finally answers, under a filter nobody is reading.
    deliverFirst({
      status: 200,
      json: { rows: [row({ subject: 'Stale' })], nextCursor: 'stale-cursor' },
    });
    await waitFor(() => expect(subjects()).toEqual(['Filtered']));
    expect(screen.queryByText('Stale')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.queue.more }),
    ).not.toBeInTheDocument();
  });

  it('keeps the rows when the next page is refused, and Retry starts over', async () => {
    answer(200, {
      rows: [row({ subject: 'First' })],
      nextCursor: 'cursor-two',
    });
    render(<SupportQueue />);
    expect(await screen.findByText('First')).toBeInTheDocument();

    answer(502, { error: 'upstream', code: 'UPSTREAM_UNREACHABLE' });
    fireEvent.click(
      screen.getByRole('button', { name: SUPPORT_STRINGS.queue.more }),
    );
    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.UPSTREAM_UNREACHABLE),
    ).toBeInTheDocument();
    // The page already read stays on screen, and the offer that failed is
    // withdrawn: clicking it again would set the cursor it already holds.
    expect(subjects()).toEqual(['First']);
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.queue.more }),
    ).not.toBeInTheDocument();

    answer(200, { rows: [row({ subject: 'Fresh' })], nextCursor: null });
    fireEvent.click(
      screen.getByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    );
    // Retry starts over from the first page rather than resuming a cursor
    // into a list it can no longer trust.
    await waitFor(() => expect(subjects()).toEqual(['Fresh']));
    expect(requestPath(2)).toBe('api/admin/support/tickets');
  });

  it('does not resurrect a refusal when a filter returns to a value it already had', async () => {
    // The stamp on a refusal used to be the filters plus a RETRY counter, so
    // it repeated the moment an operator came back to a filter combination
    // they had already visited: the refusal from that earlier visit matched
    // again and reappeared over rows just fetched, the desk asserted the
    // backend was unreachable while displaying its answer, and the Show more
    // gate (which hides the button while a refusal is up) withdrew page two.
    answer(200, {
      rows: [row({ subject: 'First' })],
      nextCursor: 'cursor-two',
    });
    render(<SupportQueue />);
    expect(await screen.findByText('First')).toBeInTheDocument();

    // Refuse the next page under the unfiltered reading.
    answer(502, { error: 'upstream', code: 'UPSTREAM_UNREACHABLE' });
    fireEvent.click(
      screen.getByRole('button', { name: SUPPORT_STRINGS.queue.more }),
    );
    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.UPSTREAM_UNREACHABLE),
    ).toBeInTheDocument();

    // Away to another status, which answers fine.
    answer(200, {
      rows: [row({ subject: 'Filtered', status: 'solved' })],
      nextCursor: null,
    });
    await chooseFilter(
      SUPPORT_STRINGS.queue.status,
      SUPPORT_STRINGS.ticketStatus.solved,
    );
    await waitFor(() => expect(subjects()).toEqual(['Filtered']));

    // And back to the combination the refusal was recorded under, held in
    // flight so the screen can be read while the new page is on its way.
    let deliverBack: (value: {
      status: number;
      json: unknown;
    }) => void = () => {};
    proxyFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deliverBack = resolve;
        }),
    );
    await chooseFilter(
      SUPPORT_STRINGS.queue.status,
      SUPPORT_STRINGS.queue.anyStatus,
    );

    // In flight: the skeleton, not the old refusal.
    await waitFor(() =>
      expect(
        screen.getByLabelText(SUPPORT_STRINGS.state.loading),
      ).toBeInTheDocument(),
    );
    expect(
      screen.queryByText(SUPPORT_STRINGS.refusal.UPSTREAM_UNREACHABLE),
    ).not.toBeInTheDocument();

    deliverBack({
      status: 200,
      json: { rows: [row({ subject: 'Back again' })], nextCursor: 'cursor-9' },
    });

    await waitFor(() => expect(subjects()).toEqual(['Back again']));
    expect(requestPath(3)).toBe('api/admin/support/tickets');
    // The answer is on screen, so nothing may claim the backend is
    // unreachable, and the page it says continues it must still be offered.
    expect(
      screen.queryByText(SUPPORT_STRINGS.refusal.UPSTREAM_UNREACHABLE),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: SUPPORT_STRINGS.queue.more }),
    ).toBeInTheDocument();
  });

  it('names the session as the problem on a 401, with no Retry', async () => {
    answer(401, { error: 'no session', code: 'NO_SESSION' });
    render(<SupportQueue />);

    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.NO_SESSION),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    ).not.toBeInTheDocument();
  });

  it('tells the two 403s apart, which is the whole point of the code-first mapper', async () => {
    answer(403, { error: 'not staff', code: 'NOT_STAFF' });
    const view = render(<SupportQueue />);
    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.NOT_STAFF),
    ).toBeInTheDocument();
    view.unmount();

    answer(403, { error: 'not allowlisted', code: 'NOT_ALLOWLISTED' });
    render(<SupportQueue />);
    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.NOT_ALLOWLISTED),
    ).toBeInTheDocument();
  });

  it('offers Retry on anything else, and the retry re-reads the first page', async () => {
    answer(502, { error: 'upstream', code: 'UPSTREAM_UNREACHABLE' });
    render(<SupportQueue />);

    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.UPSTREAM_UNREACHABLE),
    ).toBeInTheDocument();

    answer(200, { rows: [row({ subject: 'Back' })], nextCursor: null });
    fireEvent.click(
      screen.getByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    );

    expect(await screen.findByText('Back')).toBeInTheDocument();
    expect(requestPath(1)).toBe('api/admin/support/tickets');
    expect(
      screen.queryByText(SUPPORT_STRINGS.refusal.UPSTREAM_UNREACHABLE),
    ).not.toBeInTheDocument();
  });

  it('refuses a page whose body does not match the contract', async () => {
    answer(200, { rows: [{ id: 'not-a-uuid' }], nextCursor: null });
    render(<SupportQueue />);

    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.BAD_RESPONSE),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
