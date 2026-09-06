/**
 * The thread page's data hook (support modal A2, R10 / S6): one
 * `GET /tickets/:id` on mount and per id change, `reload`, a 404 and a 403
 * as typed errors, and `applyReply` appending a reply's 201 body in place.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type {
  CreateMessageResponse,
  SupportAttachment,
  SupportMessage,
  TicketWithThread,
} from '@my-eb-app/shared/schemas/support';

const { mockGetTicket } = vi.hoisted(() => ({ mockGetTicket: vi.fn() }));

vi.mock('../services/SupportApiService', () => ({
  supportApiService: { getTicket: mockGetTicket },
}));

import { useSupportTicket } from './useSupportTicket';
import { SupportApiError } from '../services/SupportApiError';

const message = (id: string, authorRole: 'user' | 'staff'): SupportMessage => ({
  id,
  ticketId: 't-1',
  authorRole,
  body: `body ${id}`,
  createdAt: `2026-09-06T10:0${id.length}:00.000Z`,
});

const attachment = (id: string, messageId: string): SupportAttachment => ({
  id,
  ticketId: 't-1',
  messageId,
  mime: 'image/png',
  sizeBytes: 10,
  createdAt: '2026-09-06T10:00:00.000Z',
});

const thread = (id: string, status: 'open' | 'pending' = 'pending') =>
  ({
    ticket: { id, status, updatedAt: '2026-09-06T10:00:00.000Z' },
    messages: [message('m1', 'user'), message('m2', 'staff')],
    attachments: [attachment('a1', 'm1')],
  }) as unknown as TicketWithThread;

describe('useSupportTicket', () => {
  beforeEach(() => {
    mockGetTicket.mockReset();
  });

  it('loads the thread for the id once on mount', async () => {
    mockGetTicket.mockResolvedValue(thread('t-1'));
    const { result, rerender } = renderHook(() => useSupportTicket('t-1'));

    expect(result.current.status).toBe('loading');
    expect(result.current.thread).toBeNull();

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.thread?.ticket.id).toBe('t-1');
    rerender();
    expect(mockGetTicket).toHaveBeenCalledTimes(1);
    expect(mockGetTicket).toHaveBeenCalledWith('t-1');
  });

  it('loads again when the id changes, and reload loads the current id', async () => {
    mockGetTicket.mockImplementation((id: string) =>
      Promise.resolve(thread(id)),
    );
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => useSupportTicket(id),
      { initialProps: { id: 't-1' } },
    );
    await waitFor(() => expect(result.current.thread?.ticket.id).toBe('t-1'));

    rerender({ id: 't-2' });
    await waitFor(() => expect(result.current.thread?.ticket.id).toBe('t-2'));
    expect(mockGetTicket).toHaveBeenLastCalledWith('t-2');

    await act(() => result.current.reload());
    expect(mockGetTicket).toHaveBeenCalledTimes(3);
    expect(mockGetTicket).toHaveBeenLastCalledWith('t-2');
  });

  it('a 404 is the not-found error, a 403 the gate-off error', async () => {
    mockGetTicket.mockRejectedValueOnce(
      new SupportApiError(404, { code: 'NOT_FOUND' }),
    );
    const { result } = renderHook(() => useSupportTicket('missing'));
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error?.isNotFound).toBe(true);
    expect(result.current.thread).toBeNull();

    mockGetTicket.mockRejectedValueOnce(
      new SupportApiError(403, { code: 'AUTH_ERROR' }),
    );
    await act(() => result.current.reload());
    expect(result.current.error?.isGateOff).toBe(true);
  });

  it('applyReply appends the message and its attachments and takes the new status', async () => {
    mockGetTicket.mockResolvedValue(thread('t-1', 'pending'));
    const { result } = renderHook(() => useSupportTicket('t-1'));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    const reply: CreateMessageResponse = {
      message: message('m3', 'user'),
      attachments: [attachment('a2', 'm3')],
      status: 'open',
    };
    act(() => result.current.applyReply(reply));

    const after = result.current.thread!;
    expect(after.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
    expect(after.attachments.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(after.ticket.status).toBe('open');
    expect(after.ticket.updatedAt).toBe(reply.message.createdAt);
    expect(mockGetTicket).toHaveBeenCalledTimes(1);
  });

  it('applyReply before anything loaded is a no-op', async () => {
    mockGetTicket.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useSupportTicket('t-1'));
    act(() =>
      result.current.applyReply({
        message: message('m9', 'user'),
        attachments: [],
        status: 'open',
      }),
    );
    expect(result.current.thread).toBeNull();
    expect(result.current.status).toBe('loading');
  });
});
