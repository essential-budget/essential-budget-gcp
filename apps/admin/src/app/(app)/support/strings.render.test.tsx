/**
 * R11's second proof (slice D.1): the sentinel render.
 *
 * `strings.test.ts` SCANS the module's sources for a stray literal. A scan
 * is the weaker half of the pair, because a regex reads text it can see: a
 * word built in a helper (`formatEventChange`), spliced into a template or
 * joined out of a list (`degradedLabels`) never appears as a JSX literal and
 * survives it. This file renders the three screens with EVERY leaf of
 * `SUPPORT_STRINGS` replaced by a sentinel and asserts that nothing else
 * reaches the screen, exactly as
 * `apps/mobile/src/core/features/support/SupportTicketModal.strings.test.tsx`
 * does for the A2 modal (its Amendment A1 #7).
 *
 * WHAT A SCREEN IS ALLOWED TO SHOW, besides the (sentinelised) table:
 *  - `SUPPORT_CATEGORY_LABELS` from `@my-eb-app/shared`, the one other word
 *    source the module has, so the desk and the modal name a category alike;
 *  - the values it was HANDED - a subject, an email, a message body, a macro
 *    title, a capsule fact - and those values formatted by `format.ts`,
 *    which is ICU, not wording (the moment formatter and the day counter).
 *
 * A TEXT NODE MAY MIX THE TWO, so this does not simply compare each node to
 * a set: the history line reads `<kind> <old> → <new>` and the capsule's
 * degraded line reads `<sentence> <label>, <unrecognised field>`. Each node
 * is therefore REDUCED - sentinels and allowed values blanked out - and what
 * is left may carry no letters. A literal that leaked survives that
 * reduction, which the self-check case below proves on a template-built
 * string the source scanner cannot see.
 *
 * EVERY STATE A SCREEN HAS, not only the loaded one. A word only proves it
 * came from the table if it was RENDERED, so a branch no case reaches is
 * covered by the scan alone - and the scan is the half a helper or a
 * template walks past. The cases below therefore render each screen
 * loaded, REFUSED, EMPTY and still LOADING, and the library's row in its
 * edit, refused-save and confirm-delete modes. The refusal words are the
 * reason the table exists at all (`NOT_ALLOWLISTED` and `NOT_STAFF` are
 * both `403` and send an operator to different people), so `refusalMessage`
 * and `toRefusal` are sentinelised too - by the answer the REAL mapper
 * gives, so decision 9's routing is untouched here and stays
 * `strings.test.ts`'s to prove.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { SUPPORT_CATEGORY_LABELS } from '@my-eb-app/shared/schemas/support';

const { sentinelise, sentinels, sentinelFor } = vi.hoisted(() => {
  const sentinels: string[] = [];
  /** The sentinel that replaced a given text, for the refusal mapper below. */
  const sentinelFor = new Map<string, string>();
  /** Every leaf of the table becomes `S<n>`; the shape is preserved. */
  const sentinelise = (source: unknown): unknown => {
    if (typeof source === 'string') {
      const sentinel = `S${sentinels.length}`;
      sentinels.push(sentinel);
      sentinelFor.set(source, sentinel);
      return sentinel;
    }
    return Object.fromEntries(
      Object.entries(source as Record<string, unknown>).map(([key, value]) => [
        key,
        sentinelise(value),
      ]),
    );
  };
  return { sentinelise, sentinels, sentinelFor };
});

// The table, and the two functions that turn a refusal into one of its
// entries. The mapper's ROUTING is the real one - the sentinel is looked up
// from the text it chose - so this file cannot silently disagree with
// `strings.test.ts` about which entry a code reaches; what it replaces is
// only the wording, so a refusal a screen worded ITSELF stands out.
vi.mock('./strings', async () => {
  const actual = await vi.importActual<typeof import('./strings')>('./strings');
  const table = sentinelise(
    actual.SUPPORT_STRINGS,
  ) as typeof actual.SUPPORT_STRINGS;
  const message = (code: string | null, status: number): string => {
    const real = actual.refusalMessage(code, status);
    const sentinel = sentinelFor.get(real);
    // Unreachable while the mapper answers out of the table; if it ever
    // stops doing so, this file says so rather than quietly allowing a word.
    if (sentinel === undefined) {
      throw new Error(`refusal text is not in the table: ${real}`);
    }
    return sentinel;
  };
  return {
    ...actual,
    SUPPORT_STRINGS: table,
    refusalMessage: message,
    toRefusal: (code: string | null, status: number) => ({
      status,
      code,
      message: message(code, status),
    }),
  };
});

const { cookies, redirect } = vi.hoisted(() => ({
  cookies: vi.fn(),
  redirect: vi.fn((href: string) => {
    throw new Error(`NEXT_REDIRECT:${href}`);
  }),
}));
vi.mock('next/headers', () => ({ cookies }));
vi.mock('next/navigation', () => ({ redirect }));

const { proxyFetch, proxyFetchBlob } = vi.hoisted(() => ({
  proxyFetch: vi.fn(),
  proxyFetchBlob: vi.fn(),
}));
vi.mock('@/lib/proxy-client', () => ({ proxyFetch, proxyFetchBlob }));

import { _resetForTesting } from '@/lib/session-store';
import { signedIn } from '@/lib/test-support/guarded-render';
import SupportPage from './page';
import SupportTicketPage from './[ticketId]/page';
import SupportMacrosPage from './macros/page';
import { formatDays, formatMoment } from './format';
// The SENTINELISED table (this file mocks the module above): the cases below
// address a control by the sentinel it now renders, rather than by a word.
import { SUPPORT_STRINGS } from './strings';

// ---------------------------------------------------------------------------
// The fixtures. Every value here is one the backend hands the screen, so each
// is named in ALLOWED below; nothing else may appear.
// ---------------------------------------------------------------------------

const TICKET = '11111111-1111-4111-8111-111111111111';
const SECOND_TICKET = '33333333-3333-4333-8333-333333333333';
const USER = '44444444-4444-4444-8444-444444444444';
const OPENED = '2026-09-01T09:00:00.000Z';
const REPLIED = '2026-09-02T10:30:00.000Z';
const SIGNED_IN = '2026-08-30T21:15:00.000Z';
const SYNCED = '2026-08-31T06:00:00.000Z';
const ERRORED = '2026-09-01T08:59:00.000Z';

const TICKETS_PATH = 'api/admin/support/tickets';
const TICKET_PATH = `${TICKETS_PATH}/${TICKET}`;
const MACROS_PATH = 'api/admin/support/macros';

const SUBJECT = 'The chart is blank';
const SECOND_SUBJECT = 'The bank sync stalled';
const OWNER_EMAIL = 'owner@example.com';
const SECOND_EMAIL = 'second@example.com';
const CUSTOMER_BODY = 'It has been blank since yesterday.';
const STAFF_BODY = 'Thanks for writing. Looking into it now.';
const NOTE_BODY = 'Reproduced on the staging build.';
const MACRO_TITLE = 'Blank chart, first reply';
const MACRO_BODY = 'Please try reloading and tell us what you see.';
const GLOBAL_MACRO_TITLE = 'Thanks for the report';
const GLOBAL_MACRO_BODY = 'Thanks for writing in, we are on it.';
const OLD_SUBJECT = 'Chart broken';
const AGENT = 'TestAgent/1.0';
const ROUTE = '/budgets';
const APP_VERSION = '3.4.5';
const PLATFORM = 'web';
const LOCALE = 'en-GB';
const TIMEZONE = 'Europe/London';
const SYNC_STATUS = 'succeeded';
const ERROR_NAME = 'TypeError';
const ERROR_MESSAGE = 'chart is not a function';
const ERROR_URL = '/budgets/monthly';
/** A `_degraded` entry that is not a capsule field: shown as it came. */
const UNRECOGNISED_FIELD = 'somethingElse';
const ACCOUNT_AGE_DAYS = 30;

const CONTEXT = {
  appVersion: APP_VERSION,
  platform: PLATFORM,
  route: ROUTE,
  userAgent: AGENT,
  locale: LOCALE,
  timezone: TIMEZONE,
  isPremium: true,
  // Null on purpose: it is one of the two `_degraded` entries below, so the
  // capsule shows its "not recorded" word and names it in the degraded line.
  tier: null,
  accountAgeDays: ACCOUNT_AGE_DAYS,
  lastLoginAt: SIGNED_IN,
  plaidLinked: false,
  lastPlaidSyncAt: SYNCED,
  lastPlaidSyncStatus: SYNC_STATUS,
  budgetCount: 4,
  receiptCount: 12,
  recentErrors: [
    {
      errorName: ERROR_NAME,
      errorMessage: ERROR_MESSAGE,
      url: ERROR_URL,
      createdAt: ERRORED,
    },
  ],
  _degraded: ['tier', UNRECOGNISED_FIELD],
};

const TICKET_ROW = {
  id: TICKET,
  category: 'bug' as const,
  status: 'pending' as const,
  subject: SUBJECT,
  providedName: null,
  source: 'modal' as const,
  createdAt: OPENED,
  updatedAt: REPLIED,
  firstResponseAt: REPLIED,
  solvedAt: null,
  closedAt: null,
  userId: USER,
  userEmail: OWNER_EMAIL,
  isPremium: true,
  lastMessageAt: REPLIED,
};

const QUEUE_PAGE = {
  rows: [
    TICKET_ROW,
    {
      ...TICKET_ROW,
      id: SECOND_TICKET,
      category: 'feature_request' as const,
      status: 'open' as const,
      subject: SECOND_SUBJECT,
      userEmail: SECOND_EMAIL,
      isPremium: false,
      // No message since it was opened: the queue words that itself.
      lastMessageAt: null,
    },
  ],
  // A next page exists, so the queue's own "show more" control renders.
  nextCursor: 'cursor-2',
};

function message(n: number, overrides: Record<string, unknown>) {
  return {
    id: `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`,
    ticketId: TICKET,
    authorRole: 'user' as const,
    visibility: 'public' as const,
    authorUserId: USER,
    createdAt: OPENED,
    ...overrides,
  };
}

const THREAD = {
  ticket: { ...TICKET_ROW, context: CONTEXT },
  // A customer message, a public staff reply and an internal note: the third
  // carries the marker the other two must not, and all three carry a body.
  messages: [
    message(1, { body: CUSTOMER_BODY }),
    message(2, {
      body: STAFF_BODY,
      authorRole: 'staff' as const,
      createdAt: REPLIED,
    }),
    message(3, {
      body: NOTE_BODY,
      authorRole: 'staff' as const,
      visibility: 'internal' as const,
      createdAt: REPLIED,
    }),
  ],
  // One attachment, so the attachment component's own strings are rendered
  // by the sentinel pass rather than resting on the source scan alone. The
  // branch review flagged the empty list as the one remaining place a string
  // built in a helper could pass BOTH R11 proofs, which is exactly the class
  // that slipped through once already.
  attachments: [
    {
      id: '77777777-7777-4777-8777-000000000001',
      userId: USER,
      ticketId: TICKET,
      // Bound to the customer's message: `attachmentsByMessage` skips an
      // unbound row, so a null here would render nothing and make this
      // fixture inert.
      messageId: '55555555-5555-4555-8555-000000000001',
      mime: 'image/png' as const,
      sizeBytes: 1024,
      createdAt: OPENED,
    },
  ],
  events: [
    {
      id: '66666666-6666-4666-8666-000000000001',
      ticketId: TICKET,
      actorUserId: USER,
      kind: 'created' as const,
      data: null,
      createdAt: OPENED,
    },
    // The three changes whose words are BUILT by a helper rather than
    // written in the JSX: a status, a category and a subject.
    {
      id: '66666666-6666-4666-8666-000000000002',
      ticketId: TICKET,
      actorUserId: USER,
      kind: 'status_changed' as const,
      data: { from: 'open', to: 'pending' },
      createdAt: REPLIED,
    },
    {
      id: '66666666-6666-4666-8666-000000000003',
      ticketId: TICKET,
      actorUserId: USER,
      kind: 'category_changed' as const,
      data: { from: 'question', to: 'bug' },
      createdAt: REPLIED,
    },
    {
      id: '66666666-6666-4666-8666-000000000004',
      ticketId: TICKET,
      actorUserId: USER,
      kind: 'subject_changed' as const,
      data: { from: OLD_SUBJECT, to: SUBJECT },
      createdAt: REPLIED,
    },
  ],
};

const MACROS = {
  macros: [
    {
      id: '77777777-7777-4777-8777-000000000001',
      category: 'bug' as const,
      title: MACRO_TITLE,
      body: MACRO_BODY,
      createdAt: OPENED,
      updatedAt: OPENED,
    },
    {
      id: '77777777-7777-4777-8777-000000000002',
      category: null,
      title: GLOBAL_MACRO_TITLE,
      body: GLOBAL_MACRO_BODY,
      createdAt: OPENED,
      updatedAt: OPENED,
    },
  ],
};

/**
 * Answers the three reads the module issues; nothing here writes. An
 * override replaces one body, which is how the empty cases below are told
 * apart from the loaded ones.
 */
function serveReads(
  overrides: { queue?: unknown; thread?: unknown; macros?: unknown } = {},
): void {
  const queue = overrides.queue ?? QUEUE_PAGE;
  const thread = overrides.thread ?? THREAD;
  const macros = overrides.macros ?? MACROS;
  // The attachment's bytes are refused, which is the branch that renders
  // WORDS ("this attachment could not be loaded"). Left unstubbed, the
  // component sits in its pending state, whose only string is an aria-label
  // - so the fixture's attachment would contribute no text and this pass
  // would not actually cover the attachment component at all.
  proxyFetchBlob.mockResolvedValue({ status: 404, blob: null });
  proxyFetch.mockImplementation(async (path: string) => {
    if (path === TICKET_PATH) return { status: 200, json: thread };
    if (path.startsWith(TICKETS_PATH)) return { status: 200, json: queue };
    if (path.startsWith(MACROS_PATH)) return { status: 200, json: macros };
    throw new Error(`unexpected path: ${path}`);
  });
}

/** Every read refused, with the code the body carried (or none at all). */
function serveRefusal(status: number, code: string | null): void {
  proxyFetch.mockImplementation(async () => ({
    status,
    json: code === null ? {} : { code },
  }));
}

/** Reads as they were; every WRITE refused, for the inline refusals. */
function refuseWrites(status: number, code: string): void {
  const reads = proxyFetch.getMockImplementation()!;
  proxyFetch.mockImplementation(async (path: string, init?: RequestInit) =>
    init?.method === undefined ? reads(path, init) : { status, json: { code } },
  );
}

/** The refusal on screen, which is the one thing these cases must not miss. */
function alertText(): string {
  return screen.getByRole('alert').textContent ?? '';
}

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

/**
 * Everything a screen may show that is not the table: the shared category
 * labels, the fixture values above, and those values as `format.ts` renders
 * them. Sorted longest first so blanking one never leaves a fragment of
 * another behind.
 */
const ALLOWED: string[] = [
  ...Object.values(SUPPORT_CATEGORY_LABELS),
  SUBJECT,
  SECOND_SUBJECT,
  OLD_SUBJECT,
  OWNER_EMAIL,
  SECOND_EMAIL,
  CUSTOMER_BODY,
  STAFF_BODY,
  NOTE_BODY,
  MACRO_TITLE,
  MACRO_BODY,
  GLOBAL_MACRO_TITLE,
  GLOBAL_MACRO_BODY,
  AGENT,
  ROUTE,
  APP_VERSION,
  PLATFORM,
  LOCALE,
  TIMEZONE,
  SYNC_STATUS,
  ERROR_NAME,
  ERROR_MESSAGE,
  ERROR_URL,
  UNRECOGNISED_FIELD,
  formatDays(ACCOUNT_AGE_DAYS),
  ...[OPENED, REPLIED, SIGNED_IN, SYNCED, ERRORED].map(formatMoment),
].sort((left, right) => right.length - left.length);

/**
 * `text` with every sentinel and every allowed value blanked out. What is
 * left is what nothing accounts for; a letter in it is a word the screen
 * produced on its own. Digits are not letters on purpose: a count (four
 * budgets, twelve receipts) is a value, not wording.
 */
function unaccountedFor(text: string): string {
  let rest = text.replace(/S\d+/g, ' ');
  for (const allowed of ALLOWED) rest = rest.split(allowed).join(' ');
  return rest;
}

function strayWords(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('*'))
    .flatMap((element) =>
      Array.from(element.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => (node.textContent ?? '').trim()),
    )
    .filter((text) => text.length > 0)
    .filter((text) => /[A-Za-z]/.test(unaccountedFor(text)));
}

describe('the support module renders only from the string table (R11)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetForTesting();
    signedIn(cookies);
    serveReads();
  });

  it('replaces every leaf of the table, so the renders below are not vacuous', () => {
    expect(sentinels.length).toBeGreaterThan(80);
  });

  it('the queue shows no word the table did not give it', async () => {
    const { container } = render(await SupportPage());

    await screen.findByText(SUBJECT);
    expect(await screen.findByText(SECOND_SUBJECT)).toBeInTheDocument();
    expect(strayWords(container)).toEqual([]);
  });

  it('the thread, its capsule, composer and history show no word the table did not give it', async () => {
    const { container } = render(
      await SupportTicketPage({
        params: Promise.resolve({ ticketId: TICKET }),
      }),
    );

    await screen.findByTestId('ticket-header');
    // The macro list the composer offers arrives on its own request, and the
    // history's built change lines are the point of this case.
    await waitFor(() =>
      expect(screen.getAllByTestId('thread-event')).toHaveLength(4),
    );
    await waitFor(() =>
      expect(
        proxyFetch.mock.calls.some((call) => call[0] === MACROS_PATH),
      ).toBe(true),
    );
    expect(screen.getByTestId('degraded')).toBeInTheDocument();
    expect(strayWords(container)).toEqual([]);
  });

  it('the canned-reply library shows no word the table did not give it', async () => {
    const { container } = render(await SupportMacrosPage());

    expect(await screen.findByText(MACRO_TITLE)).toBeInTheDocument();
    expect(screen.getByText(GLOBAL_MACRO_TITLE)).toBeInTheDocument();
    expect(strayWords(container)).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // Refused. These are the words decision 9 exists for, and until a case
  // renders one they rest on the source scan alone - the half a helper or a
  // template walks past.
  // -------------------------------------------------------------------------

  it('the queue names the refusal that stopped it, and nothing else', async () => {
    serveRefusal(403, 'NOT_STAFF');
    const { container } = render(await SupportPage());

    await screen.findByRole('alert');
    // The code's own entry, not the `403` fallback: the two are different
    // people to go to, which is the reason the mapper keys on the code.
    expect(alertText()).toBe(SUPPORT_STRINGS.refusal.NOT_STAFF);
    // A `403` changes nothing by being retried, so the panel offers no Retry.
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    ).toBeNull();
    expect(strayWords(container)).toEqual([]);
  });

  it('the thread names a refusal the table has no code for, Retry included', async () => {
    // No code at all: the status fallback, and a `500` is worth retrying.
    serveRefusal(500, null);
    const { container } = render(
      await SupportTicketPage({
        params: Promise.resolve({ ticketId: TICKET }),
      }),
    );

    await screen.findByRole('alert');
    expect(alertText()).toBe(SUPPORT_STRINGS.status.server);
    expect(
      screen.getByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    ).toBeInTheDocument();
    expect(strayWords(container)).toEqual([]);
  });

  it('the canned-reply library names its refusal', async () => {
    serveRefusal(403, 'NOT_ALLOWLISTED');
    const { container } = render(await SupportMacrosPage());

    await screen.findByRole('alert');
    expect(alertText()).toBe(SUPPORT_STRINGS.refusal.NOT_ALLOWLISTED);
    expect(strayWords(container)).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // Empty, and still reading.
  // -------------------------------------------------------------------------

  it('a queue with no ticket in it words the emptiness from the table', async () => {
    serveReads({ queue: { rows: [], nextCursor: null } });
    const { container } = render(await SupportPage());

    expect(
      await screen.findByText(SUPPORT_STRINGS.state.empty),
    ).toBeInTheDocument();
    expect(strayWords(container)).toEqual([]);
  });

  it('a ticket with no message, no history and no canned reply to offer', async () => {
    serveReads({
      thread: { ...THREAD, messages: [], events: [] },
      macros: { macros: [] },
    });
    const { container } = render(
      await SupportTicketPage({
        params: Promise.resolve({ ticketId: TICKET }),
      }),
    );

    await screen.findByTestId('ticket-header');
    // The conversation and the history, each empty in its own panel.
    expect(screen.getAllByText(SUPPORT_STRINGS.state.empty)).toHaveLength(2);
    // The composer with nothing to insert says so instead of offering a
    // picker, which is a third branch no other case here renders.
    expect(
      await screen.findByText(SUPPORT_STRINGS.composer.macroEmpty),
    ).toBeInTheDocument();
    expect(strayWords(container)).toEqual([]);
  });

  it('a library with no canned reply in it', async () => {
    serveReads({ macros: { macros: [] } });
    const { container } = render(await SupportMacrosPage());

    expect(
      await screen.findByText(SUPPORT_STRINGS.state.empty),
    ).toBeInTheDocument();
    expect(strayWords(container)).toEqual([]);
  });

  it('all three screens while they are still reading', async () => {
    // An answer that never comes, so each screen stays on its placeholder.
    proxyFetch.mockImplementation(() => new Promise(() => {}));
    const screens = [
      await SupportPage(),
      await SupportTicketPage({
        params: Promise.resolve({ ticketId: TICKET }),
      }),
      await SupportMacrosPage(),
    ];

    for (const node of screens) {
      const { container, unmount } = render(node);
      expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
      expect(strayWords(container)).toEqual([]);
      unmount();
    }
  });

  // -------------------------------------------------------------------------
  // The library's row in the modes a loaded list does not show.
  // -------------------------------------------------------------------------

  it('a macro row being edited, its refused save, and its delete waiting to be confirmed', async () => {
    const { container } = render(await SupportMacrosPage());
    const row = (await screen.findByText(MACRO_TITLE)).closest('li')!;

    // Edit: the row's body becomes the fields, with their own labels.
    fireEvent.click(
      within(row).getByRole('button', { name: SUPPORT_STRINGS.macros.edit }),
    );
    expect(
      within(row).getByRole('button', { name: SUPPORT_STRINGS.macros.cancel }),
    ).toBeInTheDocument();
    expect(strayWords(container)).toEqual([]);

    // A refused save: the inline refusal, the one with no Retry of its own.
    refuseWrites(429, 'RATE_LIMITED');
    fireEvent.change(
      within(row).getByLabelText(SUPPORT_STRINGS.macros.title),
      // Another fixture title, so the change itself introduces no new word.
      { target: { value: GLOBAL_MACRO_TITLE } },
    );
    fireEvent.click(
      within(row).getByRole('button', { name: SUPPORT_STRINGS.macros.save }),
    );
    await waitFor(() =>
      expect(
        within(row).getByText(SUPPORT_STRINGS.refusal.RATE_LIMITED),
      ).toBeInTheDocument(),
    );
    expect(strayWords(container)).toEqual([]);

    // Confirming a delete: the question, and the control that answers it.
    fireEvent.click(
      within(row).getByRole('button', { name: SUPPORT_STRINGS.macros.cancel }),
    );
    fireEvent.click(
      within(row).getByRole('button', { name: SUPPORT_STRINGS.macros.remove }),
    );
    expect(
      within(row).getByText(SUPPORT_STRINGS.macros.confirmRemove),
    ).toBeInTheDocument();
    expect(
      within(row).getByRole('button', {
        name: SUPPORT_STRINGS.macros.removeConfirmed,
      }),
    ).toBeInTheDocument();
    expect(strayWords(container)).toEqual([]);
  });

  it('catches a literal the source scan cannot see (self-check)', () => {
    // Built in a template, so no `>literal<` and no prose line: exactly the
    // shape `strings.test.ts` reads past.
    const Leaky: React.FC = () => (
      <div>{`Sorry about ${'that'}, ${SUBJECT}`}</div>
    );
    const { container } = render(<Leaky />);

    expect(strayWords(container)).toEqual([`Sorry about that, ${SUBJECT}`]);
  });
});
