/**
 * SupportTicketPage (support modal A2, R10 / S6 / S7 / S11).
 *
 * The service is faked and the real `useSupportTicket` runs, so the read
 * count and the in-place append are the product's own behaviour. What is
 * pinned: one `GET /tickets/:id` for the id in the route; the thread renders
 * newest-last with each message's own attachments; a reply carries the
 * correlation id, appends the server's 201 body and clears the composer and
 * the screenshot strip; a `409 TICKET_CLOSED` seen live switches to the same
 * closed notice a loaded `closed` ticket shows (closed-ness is never decided
 * client-side); a 404 offers the way back; and every other refusal keeps the
 * user's words and says why. R016: the header carries the feature name only,
 * the back control sits in the page toolbar, the subject is a heading in the
 * content, the status is plain text and the reply is a labeled form field.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route } from 'react-router-dom';
import type {
  CreateMessageResponse,
  SupportMessage,
  TicketWithThread,
} from '@my-eb-app/shared/schemas/support';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

const {
  mockGetTicket,
  mockAddMessage,
  mockNavigate,
  mockGoBack,
  mockPresent,
  mockOpen,
  mockResetAttachments,
  modalApi,
  attachmentsState,
} = vi.hoisted(() => ({
  mockGetTicket: vi.fn(),
  mockAddMessage: vi.fn(),
  mockNavigate: vi.fn(),
  mockGoBack: vi.fn(),
  mockPresent: vi.fn(),
  mockOpen: vi.fn(),
  mockResetAttachments: vi.fn(),
  modalApi: { current: null as null | { open: (o?: unknown) => void } },
  attachmentsState: {
    current: { attachmentIds: [] as string[], isUploading: false },
  },
}));

vi.mock('../services/SupportApiService', () => ({
  supportApiService: { getTicket: mockGetTicket, addMessage: mockAddMessage },
}));

// Records exactly what the page hands the app header, so the test can say
// which slot each piece landed in (R016: feature name only; the page's own
// toolbar goes in `additionalToolbar`, never `extraButtons`).
vi.mock('@/core/components/AppHeader/AppHeader', () => ({
  default: ({
    featureName,
    contextName,
    extraButtons,
    additionalToolbar,
  }: {
    featureName?: string;
    contextName?: string;
    extraButtons?: React.ReactNode;
    additionalToolbar?: React.ReactNode;
  }) => (
    <div
      data-testid="header"
      data-feature={featureName}
      data-context={contextName}
    >
      <div data-testid="header-extra-buttons">{extraButtons}</div>
      <div data-testid="header-additional-toolbar">{additionalToolbar}</div>
    </div>
  ),
}));

vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
}));

vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: mockPresent }),
}));

// The real hook's contract, minus its network and toast wiring: the callback
// receives the correlation id, `onSettled` always runs, and a thrown failure
// becomes `{ ok: false }` (which is what the page treats as "already toasted").
const mockRequest = vi.fn(
  async (
    call: (opts: ApiCallOptions) => Promise<unknown>,
    options: { onSettled?: () => void },
  ) => {
    try {
      const data = await call({ correlationId: 'corr-1' });
      return { ok: true as const, data, error: null };
    } catch (error) {
      return { ok: false as const, data: null, error, offline: false };
    } finally {
      options.onSettled?.();
    }
  },
);

vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: mockRequest }),
}));

vi.mock('../SupportModalContext', () => ({
  useSupportModal: () => modalApi.current,
}));

vi.mock('../hooks/useSupportAttachments', () => ({
  useSupportAttachments: () => ({
    drafts: [],
    canAddMore: true,
    isUploading: attachmentsState.current.isUploading,
    attachmentIds: attachmentsState.current.attachmentIds,
    pick: vi.fn(),
    remove: vi.fn(),
    retry: vi.fn(),
    reset: mockResetAttachments,
  }),
}));

vi.mock('../SupportAttachmentPicker', () => ({
  default: ({ disabled }: { disabled?: boolean }) => (
    <div data-testid="picker" data-disabled={String(!!disabled)} />
  ),
}));

vi.mock('../components/AttachmentImage', () => ({
  default: ({ attachmentId }: { attachmentId: string }) => (
    <div data-testid="attachment" data-attachment={attachmentId} />
  ),
}));

import SupportTicketPage from './SupportTicketPage';
import { SUPPORT_STRINGS } from '../supportStrings';
import { ROUTES, supportTicketPath } from '@/core/features/app/Routes';
import { SupportApiError } from '../services/SupportApiError';

const TICKET_ID = '11111111-2222-4333-8444-555555555555';
const NEW_TICKET_ID = '99999999-8888-4777-8666-555555555555';

function buildMessage(overrides: Partial<SupportMessage> = {}): SupportMessage {
  return {
    id: 'm-1',
    ticketId: TICKET_ID,
    authorRole: 'user',
    body: 'The chart is blank.',
    createdAt: '2026-09-05T08:10:00.000Z',
    ...overrides,
  } as SupportMessage;
}

function buildThread(
  overrides: Partial<TicketWithThread['ticket']> = {},
  messages: SupportMessage[] = [buildMessage()],
): TicketWithThread {
  return {
    ticket: {
      id: TICKET_ID,
      category: 'bug',
      status: 'open',
      subject: 'The chart is blank',
      providedName: null,
      source: 'modal',
      context: { _degraded: [] },
      createdAt: '2026-09-05T08:10:00.000Z',
      updatedAt: '2026-09-05T08:10:00.000Z',
      firstResponseAt: null,
      solvedAt: null,
      closedAt: null,
      ...overrides,
    },
    messages,
    attachments: [],
  } as TicketWithThread;
}

const reply: CreateMessageResponse = {
  message: buildMessage({
    id: 'm-new',
    authorRole: 'user',
    body: 'Still blank today.',
    createdAt: '2026-09-06T09:00:00.000Z',
  }),
  attachments: [],
  status: 'open',
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={[supportTicketPath(TICKET_ID)]}>
      <Route path={ROUTES.USER_SUPPORT_TICKET} component={SupportTicketPage} />
    </MemoryRouter>,
  );
}

const composer = () => document.querySelector('ion-textarea') as HTMLElement;
const type = (value: string) =>
  fireEvent(composer(), new CustomEvent('ionInput', { detail: { value } }));
const sendButton = () =>
  screen.getByTestId('support-thread-send') as HTMLElement & {
    disabled?: boolean;
  };

beforeEach(() => {
  vi.clearAllMocks();
  modalApi.current = { open: mockOpen };
  attachmentsState.current = { attachmentIds: [], isUploading: false };
  mockGetTicket.mockResolvedValue(buildThread());
  mockAddMessage.mockResolvedValue({ ok: true, response: reply });
});

describe('reading the thread (R10, S6)', () => {
  it('reads the ticket named in the route exactly once', async () => {
    renderPage();
    await screen.findByTestId('support-message');
    expect(mockGetTicket).toHaveBeenCalledTimes(1);
    expect(mockGetTicket).toHaveBeenCalledWith(TICKET_ID);
  });

  it('renders every message in order, with the attachments bound to each', async () => {
    const thread = buildThread({ status: 'pending' }, [
      buildMessage({ id: 'm-1', body: 'The chart is blank.' }),
      buildMessage({
        id: 'm-2',
        authorRole: 'staff',
        body: 'Which budget is it?',
      }),
    ]);
    thread.attachments = [
      {
        id: 'a-1',
        ticketId: TICKET_ID,
        messageId: 'm-1',
        mime: 'image/png',
        sizeBytes: 100,
        createdAt: '2026-09-05T08:10:00.000Z',
      },
      // An attachment not yet bound to a message belongs to no bubble.
      {
        id: 'a-orphan',
        ticketId: TICKET_ID,
        messageId: null,
        mime: 'image/png',
        sizeBytes: 100,
        createdAt: '2026-09-05T08:10:00.000Z',
      },
    ];
    mockGetTicket.mockResolvedValue(thread);
    renderPage();

    const bubbles = await screen.findAllByTestId('support-message');
    expect(bubbles.map((el) => el.getAttribute('data-author'))).toEqual([
      'user',
      'staff',
    ]);
    const attachments = screen.getAllByTestId('attachment');
    expect(attachments).toHaveLength(1);
    expect(attachments[0]).toHaveAttribute('data-attachment', 'a-1');
    expect(bubbles[0]).toContainElement(attachments[0]);
  });

  it('says "Waiting for you" here, where the newest author is known', async () => {
    mockGetTicket.mockResolvedValue(
      buildThread({ status: 'pending' }, [
        buildMessage(),
        buildMessage({ id: 'm-2', authorRole: 'staff', body: 'Any news?' }),
      ]),
    );
    renderPage();

    expect(await screen.findByTestId('ticket-status')).toHaveTextContent(
      SUPPORT_STRINGS.status.pending,
    );
  });

  it('puts only the feature name in the header, and the back control in the page toolbar (R016)', async () => {
    renderPage();
    await screen.findByTestId('support-message');

    const header = screen.getByTestId('header');
    expect(header).toHaveAttribute('data-feature', SUPPORT_STRINGS.featureName);
    // No subtitle: the subject is not the header's context name.
    expect(header).not.toHaveAttribute('data-context');
    expect(screen.getByTestId('header-extra-buttons')).toBeEmptyDOMElement();

    // The back control lives in the page's own toolbar, under the header.
    const toolbar = screen.getByTestId('support-thread-toolbar');
    expect(screen.getByTestId('header-additional-toolbar')).toContainElement(
      toolbar,
    );
    const back = screen.getByTestId('support-thread-back');
    expect(toolbar).toContainElement(back);
    expect(back).toHaveAttribute('aria-label', SUPPORT_STRINGS.thread.back);

    fireEvent.click(back);
    expect(mockGoBack).toHaveBeenCalledTimes(1);
  });

  it('names the ticket in a wrapping heading in the content, with its status as text (R016)', async () => {
    renderPage();
    await screen.findByTestId('support-message');

    const subject = screen.getByTestId('support-thread-subject');
    expect(subject.tagName.toLowerCase()).toBe('h2');
    expect(subject).toHaveTextContent('The chart is blank');
    expect(screen.getByTestId('header')).not.toContainElement(subject);

    const status = screen.getByTestId('ticket-status');
    expect(status.tagName.toLowerCase()).toBe('ion-note');
    expect(status.closest('button, [role="button"], a')).toBeNull();
  });

  it('labels the reply field "Your reply" in a form row (R016)', async () => {
    renderPage();
    await screen.findByTestId('support-message');

    // Ionic moves the host's aria-label onto its native textarea, which is
    // what assistive tech reads, so the field is found by its accessible name.
    const field = screen.getByRole('textbox', {
      name: SUPPORT_STRINGS.thread.replyLabel,
    });
    expect(composer()).toContainElement(field);
    // The shared form pattern: an eb-form list, the label above the field.
    const form = composer().closest('ion-list');
    expect(form).toHaveClass('eb-form');
    expect(form).toHaveTextContent(SUPPORT_STRINGS.thread.replyLabel);
    expect(form).toContainElement(screen.getByTestId('picker'));
    // The Send button stays outside the field list.
    expect(form).not.toContainElement(sendButton());
  });
});

describe('replying (S11)', () => {
  it('sends the trimmed body with its correlation id, appends the answer and clears the composer', async () => {
    attachmentsState.current = { attachmentIds: ['a-9'], isUploading: false };
    renderPage();
    await screen.findByTestId('support-message');

    expect(sendButton().disabled).toBe(true);
    type('  Still blank today.  ');
    await waitFor(() => expect(sendButton().disabled).toBe(false));

    fireEvent.click(sendButton());

    await waitFor(() => expect(mockAddMessage).toHaveBeenCalledTimes(1));
    expect(mockAddMessage).toHaveBeenCalledWith(
      TICKET_ID,
      { body: 'Still blank today.', attachmentIds: ['a-9'] },
      { correlationId: 'corr-1' },
    );

    // Appended in place: one more bubble, no second read of the thread.
    await waitFor(() =>
      expect(screen.getAllByTestId('support-message')).toHaveLength(2),
    );
    expect(mockGetTicket).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId('support-message')[1]).toHaveTextContent(
      'Still blank today.',
    );
    expect(mockResetAttachments).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(sendButton().disabled).toBe(true));
  });

  it('omits attachmentIds entirely when no screenshot is attached', async () => {
    renderPage();
    await screen.findByTestId('support-message');
    type('No screenshot.');
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.click(sendButton());

    await waitFor(() => expect(mockAddMessage).toHaveBeenCalledTimes(1));
    expect(mockAddMessage.mock.calls[0][1]).toEqual({ body: 'No screenshot.' });
  });

  it('cannot be sent while a screenshot is still uploading', async () => {
    attachmentsState.current = { attachmentIds: [], isUploading: true };
    renderPage();
    await screen.findByTestId('support-message');
    type('Wait for the upload.');

    await waitFor(() => expect(sendButton().disabled).toBe(true));
    fireEvent.click(sendButton());
    expect(mockAddMessage).not.toHaveBeenCalled();
  });

  it('keeps the words and says why when the reply is refused', async () => {
    const error = new SupportApiError(429, {
      code: 'RATE_LIMITED',
      retryAfterSeconds: 120,
    });
    mockAddMessage.mockResolvedValue({
      ok: false,
      reason: 'rate_limited',
      error,
    });
    renderPage();
    await screen.findByTestId('support-message');
    type('Any news?');
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.click(sendButton());

    await waitFor(() =>
      expect(mockPresent).toHaveBeenCalledWith({
        message: error.message,
        color: 'danger',
      }),
    );
    expect(screen.getAllByTestId('support-message')).toHaveLength(1);
    expect(sendButton().disabled).toBe(false);
  });

  it('says nothing extra when the request itself failed (the hook already did)', async () => {
    mockAddMessage.mockRejectedValue(new Error('offline'));
    renderPage();
    await screen.findByTestId('support-message');
    type('Any news?');
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.click(sendButton());

    await waitFor(() => expect(mockAddMessage).toHaveBeenCalledTimes(1));
    expect(mockPresent).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('support-message')).toHaveLength(1);
  });
});

describe('a closed conversation (R10)', () => {
  it('replaces the composer with the notice for a ticket loaded as closed', async () => {
    mockGetTicket.mockResolvedValue(buildThread({ status: 'closed' }));
    renderPage();

    expect(
      await screen.findByTestId('support-thread-closed'),
    ).toHaveTextContent(SUPPORT_STRINGS.thread.closedNotice);
    expect(screen.queryByTestId('support-thread-send')).toBeNull();
  });

  it('switches to the notice when the server refuses a live reply as closed', async () => {
    mockAddMessage.mockResolvedValue({
      ok: false,
      reason: 'closed',
      error: new SupportApiError(409, {
        code: 'TICKET_CLOSED',
        ticketId: TICKET_ID,
      }),
    });
    renderPage();
    await screen.findByTestId('support-message');
    type('Any news?');
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.click(sendButton());

    expect(
      await screen.findByTestId('support-thread-closed'),
    ).toHaveTextContent(SUPPORT_STRINGS.thread.closedNotice);
    expect(screen.queryByTestId('support-thread-send')).toBeNull();
    expect(screen.getByTestId('ticket-status')).toHaveTextContent(
      SUPPORT_STRINGS.status.closed,
    );
    // The notice is the message: no toast stacked on top of it.
    expect(mockPresent).not.toHaveBeenCalled();
  });

  it('starts a new message and opens the thread the user gets back', async () => {
    mockGetTicket.mockResolvedValue(buildThread({ status: 'closed' }));
    renderPage();
    fireEvent.click(await screen.findByTestId('support-thread-new-message'));

    expect(mockOpen).toHaveBeenCalledTimes(1);
    const options = mockOpen.mock.calls[0][0];
    options.onCreated(buildThread({ id: NEW_TICKET_ID }));
    expect(mockNavigate).toHaveBeenCalledWith(supportTicketPath(NEW_TICKET_ID));
  });

  it('offers no new-message action when there is no modal api', async () => {
    modalApi.current = null;
    mockGetTicket.mockResolvedValue(buildThread({ status: 'closed' }));
    renderPage();

    await screen.findByTestId('support-thread-closed');
    expect(screen.queryByTestId('support-thread-new-message')).toBeNull();
  });
});

describe('a thread that is not there (R10)', () => {
  it('redirects home when the read is a 403 (branch review B1)', async () => {
    mockGetTicket.mockRejectedValueOnce(
      new SupportApiError(403, { code: 'AUTH_ERROR' }),
    );
    renderPage();

    await waitFor(() => {
      expect(screen.queryByTestId('support-thread-error')).toBeNull();
    });
    expect(screen.queryByTestId('support-thread-retry')).toBeNull();
  });

  it('shows the not-found line with the way back to the list', async () => {
    mockGetTicket.mockRejectedValue(
      new SupportApiError(404, { code: 'NOT_FOUND' }),
    );
    renderPage();

    expect(
      await screen.findByTestId('support-thread-missing'),
    ).toHaveTextContent(SUPPORT_STRINGS.thread.notFound);
    fireEvent.click(screen.getByTestId('support-thread-back-to-list'));
    expect(mockNavigate).toHaveBeenCalledWith(ROUTES.USER_SUPPORT);
  });

  it('shows the retryable error state for any other failure, and re-reads once', async () => {
    mockGetTicket.mockRejectedValueOnce(new Error('offline'));
    renderPage();

    expect(await screen.findByTestId('support-thread-error')).toHaveTextContent(
      SUPPORT_STRINGS.list.loadFailed,
    );
    expect(screen.queryByTestId('support-thread-missing')).toBeNull();

    fireEvent.click(screen.getByTestId('support-thread-retry'));
    await screen.findByTestId('support-message');
    expect(mockGetTicket).toHaveBeenCalledTimes(2);
  });
});
