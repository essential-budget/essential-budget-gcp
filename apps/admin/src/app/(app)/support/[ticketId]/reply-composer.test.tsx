/**
 * The reply composer over a faked TRANSPORT (milestone R8, R9, S5), so every
 * case runs the real path building, the real `StaffMessageSchema` parse on
 * the way out and the real refusal mapper on the way back.
 *
 * Three assertions are load-bearing:
 *  - Send is disabled until an audience is chosen. A composer that opens on
 *    "public reply" sends an internal aside to the customer the first time
 *    an operator types without looking, and nothing on the screen asked them
 *    to decide.
 *  - picking a macro issues NO request. A picker that sent would put a
 *    canned answer in front of a customer with no chance to edit it.
 *  - the body that leaves the browser parses as `StaffMessageSchema`, so the
 *    near half of the double-validation pair is real rather than assumed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StaffMessageSchema, type Macro } from '@my-eb-app/admin-shared';

const { proxyFetch, proxyFetchBlob } = vi.hoisted(() => ({
  proxyFetch: vi.fn(),
  proxyFetchBlob: vi.fn(),
}));
vi.mock('@/lib/proxy-client', () => ({ proxyFetch, proxyFetchBlob }));

import {
  ReplyComposer,
  insertAt,
  macroOptions,
  macrosFor,
  useMacroLibrary,
} from './reply-composer';
import { SUPPORT_STRINGS } from '../strings';
import { chooseOption } from '@/lib/testing/select';

const TICKET = '11111111-1111-4111-8111-111111111111';
const USER = '44444444-4444-4444-8444-444444444444';
const NOW = '2026-09-07T15:04:00.000Z';
const MACROS_PATH = 'api/admin/support/macros';
const MESSAGES_PATH = `api/admin/support/tickets/${TICKET}/messages`;

let nextId = 0;

function id(): string {
  nextId += 1;
  return `00000000-0000-4000-8000-${String(nextId).padStart(12, '0')}`;
}

function macro(overrides: Partial<Macro> = {}): Macro {
  return {
    id: id(),
    category: null,
    title: 'A canned reply',
    body: 'Canned body',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** What each proxied path answers; set per test, so order never matters. */
let macroAnswer: { status: number; json: unknown };
let postAnswer: { status: number; json: unknown };

function macrosAre(macros: Macro[]): void {
  macroAnswer = { status: 200, json: { macros } };
}

function macrosRefuse(status: number, code: string): void {
  macroAnswer = { status, json: { error: code, code } };
}

function postAnswers(status: number, json: unknown): void {
  postAnswer = { status, json };
}

function sentMessage(overrides: Record<string, unknown> = {}) {
  return {
    message: {
      id: id(),
      ticketId: TICKET,
      authorRole: 'staff' as const,
      body: 'The answer',
      createdAt: NOW,
      visibility: 'public' as const,
      authorUserId: USER,
    },
    status: 'pending' as const,
    ...overrides,
  };
}

/** Every POST the composer made, with the init it made it with. */
function posts(): Array<[string, RequestInit]> {
  return proxyFetch.mock.calls.filter(
    (call) => call[0] === MESSAGES_PATH,
  ) as Array<[string, RequestInit]>;
}

function body(): HTMLTextAreaElement {
  return screen.getByLabelText(
    SUPPORT_STRINGS.composer.body,
  ) as HTMLTextAreaElement;
}

function sendButton(): HTMLButtonElement {
  return screen.getByRole('button', {
    name: SUPPORT_STRINGS.composer.send,
  }) as HTMLButtonElement;
}

function type(text: string): void {
  fireEvent.change(body(), { target: { value: text } });
}

/**
 * The composer takes the library as a prop, but these tests drive it through
 * the REAL `useMacroLibrary` over the faked transport, so the states they
 * assert are the ones a browser produces - including `reading`, which is what
 * makes the "library holds nothing" test discriminate instead of passing at
 * t=0 off the initial value.
 */
function Harness({
  category,
  onPosted,
}: {
  category: 'bug' | 'payment';
  onPosted: () => void;
}) {
  const library = useMacroLibrary();
  return (
    <ReplyComposer
      ticketId={TICKET}
      category={category}
      onPosted={onPosted}
      library={library}
    />
  );
}

function render1(category: 'bug' | 'payment' = 'bug', onPosted = vi.fn()) {
  render(<Harness category={category} onPosted={onPosted} />);
  return onPosted;
}

describe('insertAt', () => {
  it('splices at the cursor, over a selection, and at the end', () => {
    expect(insertAt('Hello world', 6, 6, 'brave ')).toBe('Hello brave world');
    expect(insertAt('Hello world', 6, 11, 'there')).toBe('Hello there');
    expect(insertAt('', 0, 0, 'Canned')).toBe('Canned');
    expect(insertAt('Hi', 2, 2, '!')).toBe('Hi!');
  });
});

describe('macrosFor', () => {
  it('offers this ticket category plus the global macros, and nothing else', () => {
    const global = macro({ category: null, title: 'Global' });
    const mine = macro({ category: 'bug', title: 'Mine' });
    const theirs = macro({ category: 'payment', title: 'Theirs' });
    expect(macrosFor([global, mine, theirs], 'bug')).toEqual([global, mine]);
    expect(macrosFor([global, mine, theirs], 'payment')).toEqual([
      global,
      theirs,
    ]);
    expect(macrosFor([], 'bug')).toEqual([]);
  });
});

describe('macroOptions', () => {
  it('puts the unselected label first, then every macro by title', () => {
    const first = macro({ title: 'Refund steps' });
    const second = macro({ title: 'Password reset' });
    expect(macroOptions([first, second])).toEqual([
      { value: 'none', label: SUPPORT_STRINGS.composer.macroNone },
      { value: first.id, label: 'Refund steps' },
      { value: second.id, label: 'Password reset' },
    ]);
  });
});

describe('ReplyComposer', () => {
  beforeEach(() => {
    proxyFetch.mockReset();
    nextId = 0;
    macrosAre([]);
    postAnswers(201, sentMessage());
    proxyFetch.mockImplementation(async (path: string) =>
      path === MACROS_PATH ? macroAnswer : postAnswer,
    );
  });

  it('keeps Send disabled until an audience is chosen and the body has words', async () => {
    render1();
    expect(sendButton()).toBeDisabled();
    expect(
      screen.getByText(SUPPORT_STRINGS.composer.visibilityHint),
    ).toBeInTheDocument();

    // A body alone is not enough: the audience is still unchosen, and both
    // radios are unselected.
    type('The answer');
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).toHaveAttribute('aria-checked', 'false');
    }
    expect(sendButton()).toBeDisabled();

    // An audience alone is not enough either.
    type('   ');
    fireEvent.click(
      screen.getByRole('radio', { name: SUPPORT_STRINGS.composer.public }),
    );
    expect(sendButton()).toBeDisabled();
    expect(
      screen.queryByText(SUPPORT_STRINGS.composer.visibilityHint),
    ).not.toBeInTheDocument();

    type('The answer');
    expect(sendButton()).toBeEnabled();
    expect(posts()).toHaveLength(0);
  });

  it('posts a body that parses as StaffMessageSchema and renders the status it answered', async () => {
    const onPosted = render1();
    type('  The answer  ');
    fireEvent.click(
      screen.getByRole('radio', { name: SUPPORT_STRINGS.composer.internal }),
    );
    fireEvent.click(sendButton());

    await waitFor(() => expect(posts()).toHaveLength(1));
    const [path, init] = posts()[0];
    expect(path).toBe(MESSAGES_PATH);
    expect(init.method).toBe('POST');
    const parsed = StaffMessageSchema.safeParse(
      JSON.parse(String(init.body)) as unknown,
    );
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({
      body: 'The answer',
      visibility: 'internal',
    });

    // The status the BACKEND reported, in words, not the wire member.
    expect(
      await screen.findByText(
        (text) =>
          text.includes(SUPPORT_STRINGS.composer.sent) &&
          text.includes(SUPPORT_STRINGS.ticketStatus.pending),
      ),
    ).toBeInTheDocument();
    expect(onPosted).toHaveBeenCalledTimes(1);
    expect(onPosted.mock.calls[0][0]).toMatchObject({ status: 'pending' });

    // The field is empty and the audience is unchosen again, so the next
    // message chooses its own (S5).
    expect(body().value).toBe('');
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).toHaveAttribute('aria-checked', 'false');
    }
    expect(sendButton()).toBeDisabled();
  });

  it('fills the field over the selection and sends nothing', async () => {
    macrosAre([
      macro({ category: 'bug', title: 'Refund steps', body: 'everyone' }),
    ]);
    render1();
    await screen.findByRole('combobox', {
      name: SUPPORT_STRINGS.composer.macro,
    });

    type('Hello world');
    // The operator has "world" selected: a macro replaces what is selected
    // and lands where the caret is, rather than being appended at the end.
    body().setSelectionRange(6, 11);
    await chooseOption(SUPPORT_STRINGS.composer.macro, 'Refund steps');

    await waitFor(() => expect(body().value).toBe('Hello everyone'));
    // The one thing a picker must never do.
    expect(posts()).toHaveLength(0);
    // And it is back to its unselected label, ready for the next pick.
    expect(
      screen.getByRole('combobox', { name: SUPPORT_STRINGS.composer.macro }),
    ).toHaveTextContent(SUPPORT_STRINGS.composer.macroNone);
  });

  it('offers this ticket category and the global macros, and reads the library once', async () => {
    macrosAre([
      macro({ category: null, title: 'Global' }),
      macro({ category: 'bug', title: 'Mine' }),
      macro({ category: 'payment', title: 'Theirs' }),
    ]);
    render1('bug');
    const trigger = await screen.findByRole('combobox', {
      name: SUPPORT_STRINGS.composer.macro,
    });
    fireEvent.pointerDown(trigger, { pointerType: 'mouse' });
    fireEvent.mouseDown(trigger);

    expect(await screen.findByRole('option', { name: 'Global' })).toBeVisible();
    expect(screen.getByRole('option', { name: 'Mine' })).toBeVisible();
    expect(
      screen.queryByRole('option', { name: 'Theirs' }),
    ).not.toBeInTheDocument();
    expect(
      proxyFetch.mock.calls.filter((call) => call[0] === MACROS_PATH),
    ).toHaveLength(1);
  });

  it('says so when the library holds nothing for this ticket, and NOT before the answer arrives', async () => {
    macrosAre([macro({ category: 'payment', title: 'Theirs' })]);
    render1('bug');

    // The discriminating half. Before the read answers the screen must say it
    // is reading, NOT that the library is empty: the branch review found this
    // test passed at t=0 off the initial `[]`, so it would have stayed green
    // with the read deleted entirely.
    expect(
      screen.getByText(SUPPORT_STRINGS.composer.macroReading),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(SUPPORT_STRINGS.composer.macroEmpty),
    ).not.toBeInTheDocument();

    expect(
      await screen.findByText(SUPPORT_STRINGS.composer.macroEmpty),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(SUPPORT_STRINGS.composer.macroReading),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('combobox', { name: SUPPORT_STRINGS.composer.macro }),
    ).not.toBeInTheDocument();
  });

  it('shows the reading state, not an empty one, until macros arrive', async () => {
    macrosAre([macro({ category: 'bug', title: 'Ours' })]);
    render1('bug');
    expect(
      screen.getByText(SUPPORT_STRINGS.composer.macroReading),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(SUPPORT_STRINGS.composer.macroEmpty),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole('combobox', {
        name: SUPPORT_STRINGS.composer.macro,
      }),
    ).toBeInTheDocument();
  });

  it('words a refused library by its code and still sends', async () => {
    macrosRefuse(403, 'NOT_STAFF');
    render1();
    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.NOT_STAFF),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('combobox', { name: SUPPORT_STRINGS.composer.macro }),
    ).not.toBeInTheDocument();

    type('The answer');
    fireEvent.click(
      screen.getByRole('radio', { name: SUPPORT_STRINGS.composer.public }),
    );
    fireEvent.click(sendButton());
    await waitFor(() => expect(posts()).toHaveLength(1));
  });

  it('words a refused send by its code and keeps what the operator wrote', async () => {
    postAnswers(409, { error: 'Ticket closed', code: 'TICKET_CLOSED' });
    const onPosted = render1();
    type('The answer');
    fireEvent.click(
      screen.getByRole('radio', { name: SUPPORT_STRINGS.composer.public }),
    );
    fireEvent.click(sendButton());

    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.TICKET_CLOSED),
    ).toBeInTheDocument();
    // A refused send must not cost the operator the text they wrote.
    expect(body().value).toBe('The answer');
    expect(onPosted).not.toHaveBeenCalled();
    // Send is the retry; there is no second control offering the same thing.
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    ).not.toBeInTheDocument();
    expect(sendButton()).toBeEnabled();
  });

  it('turns a body the backend cannot have meant into a refusal before sending', async () => {
    // 5001 characters: over `SUPPORT_MESSAGE_MAX`, so the data layer's own
    // `StaffMessageSchema` parse refuses it and no request is issued.
    render1();
    type('x'.repeat(5001));
    fireEvent.click(
      screen.getByRole('radio', { name: SUPPORT_STRINGS.composer.public }),
    );
    fireEvent.click(sendButton());

    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.INVALID_INPUT),
    ).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });
});
