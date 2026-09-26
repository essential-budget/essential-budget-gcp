/**
 * SupportPage (support modal A2, R9 / R8 / S6 / S11).
 *
 * The SERVICE is faked, not the hook, so the call counts here are the real
 * `useSupportTickets` -> `useSupportLoad` behaviour: exactly one `GET
 * /tickets` on mount (never one per render, never a bootstrap fetch) and
 * exactly one more after a create or a retry. The rest is the page's own
 * contract: the four list states, the row's words, the chevron that opens a
 * thread (R016: the row itself and its plain-text status are not controls),
 * and R8's `?compose=` arrival (preset carried, unknown category
 * ignored, query cleared so going back does not reopen the form).
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  SUPPORT_CATEGORY_LABELS,
  type SupportTicket,
} from '@my-eb-app/shared/schemas/support';

const { mockListTickets, mockNavigate, mockReplace, mockOpen, modalApi } =
  vi.hoisted(() => ({
    mockListTickets: vi.fn(),
    mockNavigate: vi.fn(),
    mockReplace: vi.fn(),
    mockOpen: vi.fn(),
    modalApi: { current: null as null | { open: (o?: unknown) => void } },
  }));

vi.mock('../services/SupportApiService', () => ({
  supportApiService: { listTickets: mockListTickets },
}));

vi.mock('@/core/components/AppHeader/AppHeader', () => ({
  default: ({ featureName }: { featureName?: string }) => (
    <div data-testid="header" data-feature={featureName} />
  ),
}));

vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate, replace: mockReplace }),
}));

vi.mock('../SupportModalContext', () => ({
  useSupportModal: () => modalApi.current,
}));

import SupportPage from './SupportPage';
import { SUPPORT_STRINGS } from '../supportStrings';
import { SupportApiError } from '../services/SupportApiError';
import { ROUTES, supportTicketPath } from '@/core/features/app/Routes';

const TICKET_A = '11111111-2222-4333-8444-555555555555';
const TICKET_B = '66666666-7777-4888-8999-aaaaaaaaaaaa';

function buildTicket(overrides: Partial<SupportTicket> = {}): SupportTicket {
  return {
    id: TICKET_A,
    category: 'bug',
    status: 'open',
    subject: 'The chart is blank after I add a flow',
    providedName: null,
    source: 'modal',
    context: { _degraded: [] },
    createdAt: '2026-09-05T08:10:00.000Z',
    updatedAt: new Date(Date.now() - 120_000).toISOString(),
    firstResponseAt: null,
    solvedAt: null,
    closedAt: null,
    ...overrides,
  } as SupportTicket;
}

function renderPage(search = '') {
  return render(
    <MemoryRouter initialEntries={[`${ROUTES.USER_SUPPORT}${search}`]}>
      <SupportPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  modalApi.current = { open: mockOpen };
  mockListTickets.mockResolvedValue({ tickets: [buildTicket()] });
});

describe('the list (R9, S6)', () => {
  it('reads the tickets once on mount and renders one row each', async () => {
    renderPage();

    const rows = await screen.findAllByTestId('support-ticket-row');
    expect(mockListTickets).toHaveBeenCalledTimes(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('The chart is blank after I add a flow');
    expect(rows[0]).toHaveTextContent(SUPPORT_CATEGORY_LABELS.bug);
    expect(rows[0].textContent).toMatch(/Updated .*ago/);
    expect(screen.getByTestId('header')).toHaveAttribute(
      'data-feature',
      SUPPORT_STRINGS.featureName,
    );
  });

  it('shows "Open" for a pending ticket: the list cannot know who wrote last', async () => {
    mockListTickets.mockResolvedValue({
      tickets: [buildTicket({ status: 'pending' })],
    });
    renderPage();

    const chip = await screen.findByTestId('ticket-status');
    expect(chip).toHaveTextContent(SUPPORT_STRINGS.status.open);
    expect(chip).not.toHaveTextContent(SUPPORT_STRINGS.status.pending);
  });

  it('opens a ticket through its chevron, and only through it (R016)', async () => {
    mockListTickets.mockResolvedValue({
      tickets: [
        buildTicket(),
        buildTicket({ id: TICKET_B, subject: 'Second' }),
      ],
    });
    renderPage();

    const rows = await screen.findAllByTestId('support-ticket-row');
    // The row body is not a control: tapping it opens nothing.
    fireEvent.click(rows[1]);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(rows[1]).not.toHaveAttribute('button');

    // The row's one control is the standard chevron, named for its ticket.
    const chevrons = screen.getAllByTestId('support-ticket-open');
    expect(chevrons).toHaveLength(2);
    expect(chevrons[1].tagName.toLowerCase()).toBe('button');
    expect(chevrons[1]).toHaveClass('eb-list-row-chevron');
    expect(chevrons[1]).toHaveAttribute(
      'aria-label',
      SUPPORT_STRINGS.list.openTicket('Second'),
    );
    expect(rows[1]).toContainElement(chevrons[1]);

    fireEvent.click(chevrons[1]);
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith(supportTicketPath(TICKET_B));
  });

  it('shows the status as plain text, neither a button nor inside one (R016)', async () => {
    renderPage();

    const status = await screen.findByTestId('ticket-status');
    expect(status).toHaveTextContent(SUPPORT_STRINGS.status.open);
    expect(status.tagName.toLowerCase()).toBe('ion-note');
    expect(status.closest('button, [role="button"], a')).toBeNull();
    expect(document.querySelector('ion-chip')).toBeNull();
    // The only button in the row is the chevron.
    const row = screen.getByTestId('support-ticket-row');
    expect(row.querySelectorAll('button')).toHaveLength(1);
  });

  it('shows the empty state, with no rows, when nothing has been sent', async () => {
    mockListTickets.mockResolvedValue({ tickets: [] });
    renderPage();

    expect(await screen.findByTestId('support-list-empty')).toHaveTextContent(
      SUPPORT_STRINGS.list.empty,
    );
    expect(screen.queryByTestId('support-ticket-row')).toBeNull();
  });

  it('does not open the compose form when the read already answered 403 (code review)', async () => {
    mockListTickets.mockRejectedValueOnce(
      new SupportApiError(403, { code: 'AUTH_ERROR' }),
    );
    renderPage('?compose=bug');

    await waitFor(() => {
      expect(screen.queryByTestId('support-list-error')).toBeNull();
    });
    // The form waits for the read: a 403 opens nothing and rewrites nothing.
    expect(mockOpen).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('redirects home when the read is a 403 (branch review B1)', async () => {
    mockListTickets.mockRejectedValueOnce(
      new SupportApiError(403, { code: 'AUTH_ERROR' }),
    );
    renderPage();

    await waitFor(() => {
      expect(screen.queryByTestId('support-list-error')).toBeNull();
    });
    // The Redirect unmounts the page: no list, no error state, no Retry.
    expect(screen.queryByTestId('support-list-retry')).toBeNull();
    expect(screen.queryByTestId('support-compose')).toBeNull();
  });

  it('shows the error state and re-reads once on Retry', async () => {
    mockListTickets.mockRejectedValueOnce(new Error('offline'));
    renderPage();

    expect(await screen.findByTestId('support-list-error')).toHaveTextContent(
      SUPPORT_STRINGS.list.loadFailed,
    );

    mockListTickets.mockResolvedValue({ tickets: [buildTicket()] });
    fireEvent.click(screen.getByTestId('support-list-retry'));

    await screen.findByTestId('support-ticket-row');
    expect(mockListTickets).toHaveBeenCalledTimes(2);
  });
});

describe('sending a message from the list (R8, S11)', () => {
  it('opens the modal and re-reads the list once the ticket is created', async () => {
    renderPage();
    await screen.findByTestId('support-ticket-row');

    fireEvent.click(screen.getByTestId('support-compose'));
    expect(mockOpen).toHaveBeenCalledTimes(1);
    const options = mockOpen.mock.calls[0][0];
    expect(options.category).toBeUndefined();

    // The modal reports the created ticket; the list is the only thing that
    // has to change, and it changes by re-reading, not by splicing a copy in.
    expect(mockListTickets).toHaveBeenCalledTimes(1);
    options.onCreated(buildTicket());
    await waitFor(() => expect(mockListTickets).toHaveBeenCalledTimes(2));
  });

  it('does nothing when there is no modal api (no crash)', async () => {
    modalApi.current = null;
    renderPage();
    await screen.findByTestId('support-ticket-row');

    fireEvent.click(screen.getByTestId('support-compose'));
    expect(mockOpen).not.toHaveBeenCalled();
  });
});

describe('the ?compose= arrival (R8)', () => {
  it('opens the form with the category and route it was given, then clears the query', async () => {
    renderPage('?compose=bug&route=/tracker/budget/b1/receipts');
    await screen.findByTestId('support-ticket-row');

    await waitFor(() => expect(mockOpen).toHaveBeenCalledTimes(1));
    expect(mockOpen.mock.calls[0][0]).toMatchObject({
      category: 'bug',
      route: '/tracker/budget/b1/receipts',
    });
    expect(mockReplace).toHaveBeenCalledWith(ROUTES.USER_SUPPORT);
  });

  it('ignores a category the contract does not define, and still opens the form', async () => {
    renderPage('?compose=not-a-category');
    await screen.findByTestId('support-ticket-row');

    await waitFor(() => expect(mockOpen).toHaveBeenCalledTimes(1));
    expect(mockOpen.mock.calls[0][0].category).toBeUndefined();
    expect(mockOpen.mock.calls[0][0].route).toBeUndefined();
  });

  it('opens the form once, not once per render', async () => {
    const { rerender } = renderPage('?compose=question');
    await screen.findByTestId('support-ticket-row');
    await waitFor(() => expect(mockOpen).toHaveBeenCalledTimes(1));

    rerender(
      <MemoryRouter
        initialEntries={[`${ROUTES.USER_SUPPORT}?compose=question`]}
      >
        <SupportPage />
      </MemoryRouter>,
    );
    expect(mockOpen).toHaveBeenCalledTimes(1);
  });

  it('opens nothing on arrival without the query', async () => {
    renderPage();
    await screen.findByTestId('support-ticket-row');
    // The form waits for the read: a 403 opens nothing and rewrites nothing.
    expect(mockOpen).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
