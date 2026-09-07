/**
 * The staff-editable ticket fields over a faked TRANSPORT (milestone R10),
 * so every case runs the real `PatchTicketSchema` parse on the way out and
 * the real refusal mapper on the way back.
 *
 * The load-bearing assertion is one per field: the PATCH body carries THAT
 * field and no other. Sending the whole ticket on every edit would overwrite
 * a colleague's change made a second earlier and write three events for one,
 * and nothing on either screen would say so.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PatchTicketSchema, type StaffTicket } from '@my-eb-app/admin-shared';
import { SUPPORT_CATEGORY_LABELS } from '@my-eb-app/shared/schemas/support';

const { proxyFetch, proxyFetchBlob } = vi.hoisted(() => ({
  proxyFetch: vi.fn(),
  proxyFetchBlob: vi.fn(),
}));
vi.mock('@/lib/proxy-client', () => ({ proxyFetch, proxyFetchBlob }));

import { TicketFields, ticketPatch } from './ticket-fields';
import { SUPPORT_STRINGS } from '../strings';
import { chooseOption } from '@/lib/testing/select';

const TICKET = '11111111-1111-4111-8111-111111111111';
const USER = '44444444-4444-4444-8444-444444444444';
const NOW = '2026-09-07T15:04:00.000Z';
const TICKET_PATH = `api/admin/support/tickets/${TICKET}`;

const CONTEXT = {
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

function ticket(overrides: Partial<StaffTicket> = {}): StaffTicket {
  return {
    id: TICKET,
    category: 'bug',
    status: 'open',
    subject: 'The chart is blank',
    providedName: null,
    source: 'modal',
    context: CONTEXT,
    createdAt: NOW,
    updatedAt: NOW,
    firstResponseAt: null,
    solvedAt: null,
    closedAt: null,
    userId: USER,
    userEmail: 'owner@example.com',
    ...overrides,
  };
}

/** A draft the pure helper can read: the ticket's own values, plus changes. */
function draft(base: StaffTicket, changes: Partial<StaffTicket> = {}) {
  const next = { ...base, ...changes };
  return {
    source: base,
    status: next.status,
    category: next.category,
    subject: next.subject,
  };
}

/** Every PATCH made, with the init it was made with. */
function patches(): Array<[string, RequestInit]> {
  return proxyFetch.mock.calls.filter(
    (call) => (call[1] as RequestInit | undefined)?.method === 'PATCH',
  ) as Array<[string, RequestInit]>;
}

/** The body of the nth PATCH, parsed with the schema the backend uses. */
function patchBody(index: number): unknown {
  const parsed = PatchTicketSchema.safeParse(
    JSON.parse(String(patches()[index][1].body)) as unknown,
  );
  expect(parsed.success).toBe(true);
  return parsed.data;
}

function saveButton(): HTMLButtonElement {
  return screen.getByRole('button', {
    name: SUPPORT_STRINGS.fields.save,
  }) as HTMLButtonElement;
}

describe('ticketPatch', () => {
  const base = ticket();

  it('answers null when nothing differs, whitespace included', () => {
    expect(ticketPatch(base, draft(base))).toBeNull();
    expect(
      ticketPatch(base, { ...draft(base), subject: '  The chart is blank ' }),
    ).toBeNull();
  });

  it('carries only the field that changed', () => {
    expect(ticketPatch(base, draft(base, { status: 'solved' }))).toEqual({
      status: 'solved',
    });
    expect(ticketPatch(base, draft(base, { category: 'payment' }))).toEqual({
      category: 'payment',
    });
    expect(ticketPatch(base, draft(base, { subject: ' New ' }))).toEqual({
      subject: 'New',
    });
  });

  it('carries every field when every field changed', () => {
    expect(
      ticketPatch(
        base,
        draft(base, {
          status: 'closed',
          category: 'question',
          subject: 'Renamed',
        }),
      ),
    ).toEqual({ status: 'closed', category: 'question', subject: 'Renamed' });
  });

  it('treats an emptied subject as a change, so the schema can refuse it', () => {
    // Silently doing nothing would leave the operator wondering; the empty
    // string is sent to the data layer, which parses it and refuses.
    expect(ticketPatch(base, draft(base, { subject: '   ' }))).toEqual({
      subject: '',
    });
  });
});

describe('TicketFields', () => {
  beforeEach(() => {
    proxyFetch.mockReset();
    proxyFetch.mockResolvedValue({
      status: 200,
      json: { ticket: ticket({ status: 'solved' }) },
    });
  });

  it('offers no save until something changes', () => {
    render(<TicketFields ticket={ticket()} onPatched={vi.fn()} />);
    expect(saveButton()).toBeDisabled();
    fireEvent.click(saveButton());
    expect(patches()).toHaveLength(0);
  });

  it('sends only the status, and re-renders from the answer', async () => {
    const onPatched = vi.fn();
    render(<TicketFields ticket={ticket()} onPatched={onPatched} />);

    await chooseOption(
      SUPPORT_STRINGS.fields.status,
      SUPPORT_STRINGS.ticketStatus.solved,
    );
    expect(saveButton()).toBeEnabled();
    fireEvent.click(saveButton());

    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0][0]).toBe(TICKET_PATH);
    expect(patchBody(0)).toEqual({ status: 'solved' });
    await waitFor(() => expect(onPatched).toHaveBeenCalledTimes(1));
    expect(onPatched.mock.calls[0][0]).toMatchObject({ status: 'solved' });
    expect(
      await screen.findByText(SUPPORT_STRINGS.fields.saved),
    ).toBeInTheDocument();
  });

  it('sends only the category', async () => {
    render(<TicketFields ticket={ticket()} onPatched={vi.fn()} />);
    await chooseOption(
      SUPPORT_STRINGS.fields.category,
      SUPPORT_CATEGORY_LABELS.payment,
    );
    fireEvent.click(saveButton());

    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patchBody(0)).toEqual({ category: 'payment' });
  });

  it('sends only the subject, trimmed', async () => {
    render(<TicketFields ticket={ticket()} onPatched={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.fields.subject), {
      target: { value: '  Chart renders empty  ' },
    });
    fireEvent.click(saveButton());

    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patchBody(0)).toEqual({ subject: 'Chart renders empty' });
  });

  it('refuses an emptied subject before it reaches the network', async () => {
    render(<TicketFields ticket={ticket()} onPatched={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.fields.subject), {
      target: { value: '   ' },
    });
    fireEvent.click(saveButton());

    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.INVALID_INPUT),
    ).toBeInTheDocument();
    expect(patches()).toHaveLength(0);
    expect(
      screen.queryByText(SUPPORT_STRINGS.fields.saved),
    ).not.toBeInTheDocument();
  });

  it('words a refused save by its code, and offers no second retry', async () => {
    proxyFetch.mockResolvedValue({
      status: 403,
      json: { error: 'Not staff', code: 'NOT_STAFF' },
    });
    const onPatched = vi.fn();
    render(<TicketFields ticket={ticket()} onPatched={onPatched} />);

    await chooseOption(
      SUPPORT_STRINGS.fields.status,
      SUPPORT_STRINGS.ticketStatus.closed,
    );
    fireEvent.click(saveButton());

    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.NOT_STAFF),
    ).toBeInTheDocument();
    expect(onPatched).not.toHaveBeenCalled();
    // Save is the retry; a Retry button beside it would be two controls
    // doing one thing.
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    ).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });

  it('takes its values from the ticket it is handed, dropping a stale draft', async () => {
    const { rerender } = render(
      <TicketFields ticket={ticket()} onPatched={vi.fn()} />,
    );
    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.fields.subject), {
      target: { value: 'Half-typed' },
    });
    expect(saveButton()).toBeEnabled();

    // A new ticket arrives (a save landed, or the thread was re-read): the
    // draft belongs to the ticket it was taken from and is derived away.
    rerender(
      <TicketFields
        ticket={ticket({ subject: 'Renamed elsewhere', status: 'pending' })}
        onPatched={vi.fn()}
      />,
    );
    expect(
      (
        screen.getByLabelText(
          SUPPORT_STRINGS.fields.subject,
        ) as HTMLInputElement
      ).value,
    ).toBe('Renamed elsewhere');
    expect(
      screen.getByRole('combobox', { name: SUPPORT_STRINGS.fields.status }),
    ).toHaveTextContent(SUPPORT_STRINGS.ticketStatus.pending);
    expect(saveButton()).toBeDisabled();
  });

  it('keeps a pending edit when a DIFFERENT field moves under it (a sent reply)', async () => {
    // The branch review's bug, pinned. `applyPostedMessage` rebuilds the
    // ticket object on every sent reply AND a public reply moves the status
    // to `pending`, so BOTH an identity comparison and a whole-ticket value
    // comparison discarded the half-typed subject here. Only the per-field
    // derive keeps it. Revert the derive either way and this fails.
    const { rerender } = render(
      <TicketFields ticket={ticket()} onPatched={vi.fn()} />,
    );
    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.fields.subject), {
      target: { value: 'Half-typed' },
    });

    // A reply was sent: a NEW object, the status moved, the subject did not.
    rerender(
      <TicketFields
        ticket={ticket({ status: 'pending' })}
        onPatched={vi.fn()}
      />,
    );

    // The operator's subject survives...
    expect(
      (
        screen.getByLabelText(
          SUPPORT_STRINGS.fields.subject,
        ) as HTMLInputElement
      ).value,
    ).toBe('Half-typed');
    // ...and the field the server actually moved takes the server's value.
    expect(
      screen.getByRole('combobox', { name: SUPPORT_STRINGS.fields.status }),
    ).toHaveTextContent(SUPPORT_STRINGS.ticketStatus.pending);
    expect(saveButton()).toBeEnabled();

    fireEvent.click(saveButton());
    await waitFor(() => expect(patches()).toHaveLength(1));
    // Only the subject: the status the operator never touched is not resent.
    expect(patchBody(0)).toEqual({ subject: 'Half-typed' });
  });

  it('locks the fields while a save is in flight', async () => {
    let land: (value: { status: number; json: unknown }) => void = () => {};
    proxyFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          land = resolve;
        }),
    );
    render(<TicketFields ticket={ticket()} onPatched={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.fields.subject), {
      target: { value: 'Being saved' },
    });
    fireEvent.click(saveButton());

    // Text typed during the round trip would be rebased away when the answer
    // lands, so nothing may be typed: the controls are locked, not just the
    // button.
    await waitFor(() =>
      expect(
        screen.getByLabelText(SUPPORT_STRINGS.fields.subject),
      ).toBeDisabled(),
    );
    expect(
      screen.getByRole('combobox', { name: SUPPORT_STRINGS.fields.status }),
    ).toBeDisabled();
    expect(
      screen.getByRole('combobox', { name: SUPPORT_STRINGS.fields.category }),
    ).toBeDisabled();

    land({ status: 200, json: { ticket: ticket({ subject: 'Being saved' }) } });
    await waitFor(() =>
      expect(
        screen.getByLabelText(SUPPORT_STRINGS.fields.subject),
      ).not.toBeDisabled(),
    );
  });

  it('withdraws the saved note as soon as the operator edits again', async () => {
    render(<TicketFields ticket={ticket()} onPatched={vi.fn()} />);
    await chooseOption(
      SUPPORT_STRINGS.fields.status,
      SUPPORT_STRINGS.ticketStatus.solved,
    );
    fireEvent.click(saveButton());
    expect(
      await screen.findByText(SUPPORT_STRINGS.fields.saved),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.fields.subject), {
      target: { value: 'Something else' },
    });
    expect(
      screen.queryByText(SUPPORT_STRINGS.fields.saved),
    ).not.toBeInTheDocument();
  });
});
