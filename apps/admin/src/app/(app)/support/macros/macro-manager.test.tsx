/**
 * The canned-reply library over a faked TRANSPORT (milestone Amendment 4,
 * R2, R5), so every case below runs the real path building, the real
 * `CreateMacroSchema`/`PatchMacroSchema` parse on the way out, the real
 * `MacroSchema` parse on the way back and the real refusal mapper.
 *
 * This screen is the only caller of `POST`, `PATCH` and `DELETE /macros`, so
 * the load-bearing evidence is that each of the three is actually issued
 * here. Two more cases carry the rules that would be expensive to get wrong:
 * a save sends ONLY the field that changed (sending all three would overwrite
 * a colleague's edit made a second earlier), and a delete calls nothing until
 * the operator has confirmed (a macro is shared team data with no undo).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import {
  CreateMacroSchema,
  PatchMacroSchema,
  type Macro,
} from '@my-eb-app/admin-shared';
import { SUPPORT_CATEGORY_LABELS } from '@my-eb-app/shared/schemas/support';

const { proxyFetch, proxyFetchBlob } = vi.hoisted(() => ({
  proxyFetch: vi.fn(),
  proxyFetchBlob: vi.fn(),
}));
vi.mock('@/lib/proxy-client', () => ({ proxyFetch, proxyFetchBlob }));

import {
  MacroManager,
  categoryOf,
  choiceOf,
  createBody,
  draftOf,
  macroPatch,
} from './macro-manager';
import { SUPPORT_STRINGS } from '../strings';
import { chooseOption } from '@/lib/testing/select';

const MACROS_PATH = 'api/admin/support/macros';
const NOW = '2026-09-07T15:04:00.000Z';

let nextId = 0;

function macro(overrides: Partial<Macro> = {}): Macro {
  nextId += 1;
  return {
    id: `22222222-2222-4222-8222-${String(nextId).padStart(12, '0')}`,
    category: 'bug',
    title: `Macro ${nextId}`,
    body: `The body of macro ${nextId}`,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** Every proxied call made with `method` (a read carries none). */
function callsWith(method: string | undefined): Array<[string, RequestInit?]> {
  return proxyFetch.mock.calls.filter(
    (call) => (call[1] as RequestInit | undefined)?.method === method,
  ) as Array<[string, RequestInit?]>;
}

const reads = () => callsWith(undefined);

/** The JSON body the nth write of `method` carried. */
function bodyOf(method: 'POST' | 'PATCH', index: number): unknown {
  return JSON.parse(String(callsWith(method)[index][1]?.body)) as unknown;
}

/** The list rows on screen, in order. */
function rows(): HTMLElement[] {
  return screen.getAllByRole('listitem');
}

function button(name: string): HTMLButtonElement {
  return screen.getByRole('button', { name }) as HTMLButtonElement;
}

/** The library answered, then whatever the writes answer, in order. */
function transport(...responses: Array<{ status: number; json?: unknown }>) {
  for (const response of responses) {
    proxyFetch.mockResolvedValueOnce({
      status: response.status,
      json: response.json ?? null,
    });
  }
}

const library = (...macros: Macro[]) => ({
  status: 200,
  json: { macros },
});

beforeEach(() => {
  vi.clearAllMocks();
  nextId = 0;
});

// ---------------------------------------------------------------------------
// The pure rules
// ---------------------------------------------------------------------------

describe('the category control speaks the wire contract (S4)', () => {
  it('maps the unset choice to a null category and back', () => {
    expect(categoryOf('global')).toBeNull();
    expect(categoryOf('bug')).toBe('bug');
    expect(choiceOf(null)).toBe('global');
    expect(choiceOf('payment')).toBe('payment');
  });

  it('takes a draft from a macro, global or scoped', () => {
    const scoped = macro({ category: 'question' });
    expect(draftOf(scoped)).toEqual({
      category: 'question',
      title: scoped.title,
      body: scoped.body,
    });
    expect(draftOf(macro({ category: null })).category).toBe('global');
  });

  it('trims what a create sends, and sends null for a global macro', () => {
    expect(
      createBody({ category: 'global', title: '  Refund  ', body: ' Hello ' }),
    ).toEqual({ category: null, title: 'Refund', body: 'Hello' });
  });
});

describe('macroPatch', () => {
  const base = macro({ category: 'bug', title: 'Refund', body: 'Hello' });

  it('answers null when nothing differs, whitespace included', () => {
    expect(macroPatch(base, draftOf(base))).toBeNull();
    expect(
      macroPatch(base, { ...draftOf(base), title: '  Refund ' }),
    ).toBeNull();
  });

  it('carries only the field that changed', () => {
    expect(macroPatch(base, { ...draftOf(base), title: 'Refunds' })).toEqual({
      title: 'Refunds',
    });
    expect(macroPatch(base, { ...draftOf(base), body: 'Hi' })).toEqual({
      body: 'Hi',
    });
    expect(macroPatch(base, { ...draftOf(base), category: 'global' })).toEqual({
      category: null,
    });
  });

  it('sends an emptied field as a change, so the schema refuses it', () => {
    expect(macroPatch(base, { ...draftOf(base), title: '   ' })).toEqual({
      title: '',
    });
    expect(PatchMacroSchema.safeParse({ title: '' }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The screen
// ---------------------------------------------------------------------------

describe('MacroManager', () => {
  it('renders the library the backend answered, newest first', async () => {
    const scoped = macro({ category: 'payment', title: 'Refund policy' });
    const global = macro({ category: null, title: 'Thanks' });
    transport(library(scoped, global));
    render(<MacroManager />);

    expect(await screen.findByText('Refund policy')).toBeInTheDocument();
    expect(reads()).toHaveLength(1);
    expect(reads()[0][0]).toBe(MACROS_PATH);

    const [first, second] = rows();
    expect(
      within(first).getByText(SUPPORT_CATEGORY_LABELS.payment),
    ).toBeInTheDocument();
    expect(within(first).getByText(scoped.body)).toBeInTheDocument();
    // A macro with no category is offered on every ticket, and says so.
    expect(
      within(second).getByText(SUPPORT_STRINGS.macros.global),
    ).toBeInTheDocument();
  });

  it('shows the loading shape first, then the empty note', async () => {
    transport(library());
    render(<MacroManager />);

    expect(
      screen.getByLabelText(SUPPORT_STRINGS.state.loading),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(SUPPORT_STRINGS.state.empty),
    ).toBeInTheDocument();
  });

  it('creates a macro, prepends the row it answered and re-reads nothing', async () => {
    const existing = macro({ title: 'Thanks' });
    const created = macro({ category: null, title: 'Refund policy' });
    transport(library(existing), { status: 201, json: { macro: created } });
    render(<MacroManager />);
    await screen.findByText('Thanks');

    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.macros.title), {
      target: { value: '  Refund policy  ' },
    });
    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.macros.body), {
      target: { value: created.body },
    });
    fireEvent.click(button(SUPPORT_STRINGS.macros.create));

    await waitFor(() => expect(callsWith('POST')).toHaveLength(1));
    expect(callsWith('POST')[0][0]).toBe(MACROS_PATH);
    // The body parses as the schema the backend validates it with, and the
    // unset category is sent as the null that means "every ticket" (S4).
    const body = bodyOf('POST', 0);
    expect(CreateMacroSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({
      category: null,
      title: 'Refund policy',
      body: created.body,
    });

    // The answer is folded in at the top; nothing re-read the library.
    await waitFor(() =>
      expect(within(rows()[0]).getByText('Refund policy')).toBeInTheDocument(),
    );
    expect(rows()).toHaveLength(2);
    expect(reads()).toHaveLength(1);
    // The form is empty for the next one.
    expect(screen.getByLabelText(SUPPORT_STRINGS.macros.title)).toHaveValue('');
  });

  it('sends the category the operator chose on a create', async () => {
    const created = macro({ category: 'payment', title: 'Refund policy' });
    transport(library(), { status: 201, json: { macro: created } });
    render(<MacroManager />);
    await screen.findByText(SUPPORT_STRINGS.state.empty);

    await chooseOption(
      SUPPORT_STRINGS.macros.category,
      SUPPORT_CATEGORY_LABELS.payment,
    );
    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.macros.title), {
      target: { value: created.title },
    });
    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.macros.body), {
      target: { value: created.body },
    });
    fireEvent.click(button(SUPPORT_STRINGS.macros.create));

    await waitFor(() => expect(callsWith('POST')).toHaveLength(1));
    expect(bodyOf('POST', 0)).toEqual({
      category: 'payment',
      title: created.title,
      body: created.body,
    });
  });

  it.each([
    ['a title over its bound', 'x'.repeat(81), 'A body'],
    ['a body over its bound', 'A title', 'x'.repeat(5001)],
    ['an empty title', '   ', 'A body'],
  ])(
    'refuses %s before anything reaches the network',
    async (_label, title, body) => {
      transport(library());
      render(<MacroManager />);
      await screen.findByText(SUPPORT_STRINGS.state.empty);

      fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.macros.title), {
        target: { value: title },
      });
      fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.macros.body), {
        target: { value: body },
      });
      fireEvent.click(button(SUPPORT_STRINGS.macros.create));

      expect(
        await screen.findByText(SUPPORT_STRINGS.refusal.INVALID_INPUT),
      ).toBeInTheDocument();
      expect(callsWith('POST')).toHaveLength(0);
      // What the operator typed is still there to fix.
      expect(screen.getByLabelText(SUPPORT_STRINGS.macros.title)).toHaveValue(
        title,
      );
    },
  );

  it('keeps the typed macro when the create is refused, and offers no second Retry', async () => {
    transport(library(), { status: 500, json: { code: 'NOPE' } });
    render(<MacroManager />);
    await screen.findByText(SUPPORT_STRINGS.state.empty);

    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.macros.title), {
      target: { value: 'Refund policy' },
    });
    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.macros.body), {
      target: { value: 'Hello' },
    });
    fireEvent.click(button(SUPPORT_STRINGS.macros.create));

    expect(
      await screen.findByText(SUPPORT_STRINGS.status.server),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(SUPPORT_STRINGS.macros.title)).toHaveValue(
      'Refund policy',
    );
    // Add IS the retry; a Retry button beside it would be two doing one job.
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    ).not.toBeInTheDocument();
  });

  it('re-reads when a create lands with no library to fold it into', async () => {
    const created = macro({ title: 'Refund policy' });
    transport(
      { status: 502, json: { code: 'UPSTREAM_UNREACHABLE' } },
      { status: 201, json: { macro: created } },
      library(created),
    );
    render(<MacroManager />);
    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.UPSTREAM_UNREACHABLE),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.macros.title), {
      target: { value: created.title },
    });
    fireEvent.change(screen.getByLabelText(SUPPORT_STRINGS.macros.body), {
      target: { value: created.body },
    });
    fireEvent.click(button(SUPPORT_STRINGS.macros.create));

    // The macro exists on the backend; without the re-read it would exist on
    // no screen, because there was no list for its answer to land in.
    expect(await screen.findByText(created.title)).toBeInTheDocument();
    await waitFor(() => expect(reads()).toHaveLength(2));
  });

  it('saves only the field that changed and re-renders from the answer', async () => {
    const original = macro({ category: 'bug', title: 'Refund', body: 'Hello' });
    const saved = { ...original, title: 'Refunds' };
    transport(library(original), { status: 200, json: { macro: saved } });
    render(<MacroManager />);
    await screen.findByText('Refund');

    fireEvent.click(button(SUPPORT_STRINGS.macros.edit));
    const row = rows()[0];
    // Nothing has changed yet, so there is nothing to save.
    expect(button(SUPPORT_STRINGS.macros.save)).toBeDisabled();
    fireEvent.change(within(row).getByLabelText(SUPPORT_STRINGS.macros.title), {
      target: { value: 'Refunds' },
    });
    fireEvent.click(button(SUPPORT_STRINGS.macros.save));

    await waitFor(() => expect(callsWith('PATCH')).toHaveLength(1));
    expect(callsWith('PATCH')[0][0]).toBe(`${MACROS_PATH}/${original.id}`);
    const body = bodyOf('PATCH', 0);
    expect(PatchMacroSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({ title: 'Refunds' });

    // The editor closes on the answer, and the row shows what came back.
    expect(await screen.findByText('Refunds')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.macros.save }),
    ).not.toBeInTheDocument();
    expect(reads()).toHaveLength(1);
  });

  it('makes a macro global by sending the category alone', async () => {
    const original = macro({ category: 'bug' });
    const saved = { ...original, category: null };
    transport(library(original), { status: 200, json: { macro: saved } });
    render(<MacroManager />);
    await screen.findByText(original.title);

    fireEvent.click(button(SUPPORT_STRINGS.macros.edit));
    await chooseOption(
      SUPPORT_STRINGS.macros.category,
      SUPPORT_STRINGS.macros.global,
      rows()[0],
    );
    fireEvent.click(button(SUPPORT_STRINGS.macros.save));

    await waitFor(() => expect(callsWith('PATCH')).toHaveLength(1));
    expect(bodyOf('PATCH', 0)).toEqual({ category: null });
    expect(
      await within(rows()[0]).findByText(SUPPORT_STRINGS.macros.global),
    ).toBeInTheDocument();
  });

  it('sends an edited body alone, and drops the edit on Cancel', async () => {
    const original = macro({ body: 'Hello' });
    const saved = { ...original, body: 'Hello there' };
    transport(library(original), { status: 200, json: { macro: saved } });
    render(<MacroManager />);
    await screen.findByText('Hello');

    fireEvent.click(button(SUPPORT_STRINGS.macros.edit));
    fireEvent.change(
      within(rows()[0]).getByLabelText(SUPPORT_STRINGS.macros.body),
      { target: { value: 'Discarded' } },
    );
    fireEvent.click(button(SUPPORT_STRINGS.macros.cancel));
    // Cancel writes nothing and keeps what the row already said.
    expect(callsWith('PATCH')).toHaveLength(0);
    expect(screen.getByText('Hello')).toBeInTheDocument();

    fireEvent.click(button(SUPPORT_STRINGS.macros.edit));
    fireEvent.change(
      within(rows()[0]).getByLabelText(SUPPORT_STRINGS.macros.body),
      { target: { value: 'Hello there' } },
    );
    fireEvent.click(button(SUPPORT_STRINGS.macros.save));

    await waitFor(() => expect(callsWith('PATCH')).toHaveLength(1));
    expect(bodyOf('PATCH', 0)).toEqual({ body: 'Hello there' });
  });

  it('keeps the editor open with its words when a save is refused', async () => {
    const original = macro({ title: 'Refund' });
    transport(library(original), { status: 403, json: { code: 'NOT_STAFF' } });
    render(<MacroManager />);
    await screen.findByText('Refund');

    fireEvent.click(button(SUPPORT_STRINGS.macros.edit));
    fireEvent.change(
      within(rows()[0]).getByLabelText(SUPPORT_STRINGS.macros.title),
      { target: { value: 'Refunds' } },
    );
    fireEvent.click(button(SUPPORT_STRINGS.macros.save));

    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.NOT_STAFF),
    ).toBeInTheDocument();
    expect(
      within(rows()[0]).getByLabelText(SUPPORT_STRINGS.macros.title),
    ).toHaveValue('Refunds');
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    ).not.toBeInTheDocument();
  });

  it('asks before a delete, and calls nothing until it is confirmed', async () => {
    const doomed = macro({ title: 'Refund' });
    const kept = macro({ title: 'Thanks' });
    transport(library(doomed, kept), { status: 204 });
    render(<MacroManager />);
    await screen.findByText('Refund');

    fireEvent.click(
      within(rows()[0]).getByRole('button', {
        name: SUPPORT_STRINGS.macros.remove,
      }),
    );
    expect(
      screen.getByText(SUPPORT_STRINGS.macros.confirmRemove),
    ).toBeInTheDocument();
    expect(callsWith('DELETE')).toHaveLength(0);

    // Backing out asks nothing of the backend and keeps the macro.
    fireEvent.click(button(SUPPORT_STRINGS.macros.cancel));
    expect(
      screen.queryByText(SUPPORT_STRINGS.macros.confirmRemove),
    ).not.toBeInTheDocument();
    expect(callsWith('DELETE')).toHaveLength(0);

    fireEvent.click(
      within(rows()[0]).getByRole('button', {
        name: SUPPORT_STRINGS.macros.remove,
      }),
    );
    fireEvent.click(button(SUPPORT_STRINGS.macros.removeConfirmed));

    await waitFor(() => expect(callsWith('DELETE')).toHaveLength(1));
    expect(callsWith('DELETE')[0][0]).toBe(`${MACROS_PATH}/${doomed.id}`);
    // The row is gone from the list already on screen; nothing re-read it.
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(within(rows()[0]).getByText('Thanks')).toBeInTheDocument();
    expect(reads()).toHaveLength(1);
  });

  it('keeps the macro and says why when a delete is refused', async () => {
    const doomed = macro({ title: 'Refund' });
    transport(library(doomed), { status: 500, json: { code: 'NOPE' } });
    render(<MacroManager />);
    await screen.findByText('Refund');

    fireEvent.click(button(SUPPORT_STRINGS.macros.remove));
    fireEvent.click(button(SUPPORT_STRINGS.macros.removeConfirmed));

    expect(
      await screen.findByText(SUPPORT_STRINGS.status.server),
    ).toBeInTheDocument();
    expect(rows()).toHaveLength(1);
    expect(screen.getByText('Refund')).toBeInTheDocument();
  });

  it.each([
    {
      code: 'NO_SESSION',
      status: 401,
      words: SUPPORT_STRINGS.refusal.NO_SESSION,
    },
    {
      code: 'NOT_ALLOWLISTED',
      status: 403,
      words: SUPPORT_STRINGS.refusal.NOT_ALLOWLISTED,
    },
    {
      code: 'NOT_STAFF',
      status: 403,
      words: SUPPORT_STRINGS.refusal.NOT_STAFF,
    },
  ])(
    'words a refused library by its code ($code) and offers no Retry',
    async ({ code, status, words }) => {
      transport({ status, json: { code } });
      render(<MacroManager />);

      expect(await screen.findByText(words)).toBeInTheDocument();
      // Retrying a refusal the operator caused nothing to change is a lie.
      expect(
        screen.queryByRole('button', { name: SUPPORT_STRINGS.state.retry }),
      ).not.toBeInTheDocument();
    },
  );

  it('offers Retry on a refusal that may pass, and re-reads on it', async () => {
    const recovered = macro({ title: 'Refund' });
    transport(
      { status: 502, json: { code: 'UPSTREAM_UNREACHABLE' } },
      library(recovered),
    );
    render(<MacroManager />);
    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.UPSTREAM_UNREACHABLE),
    ).toBeInTheDocument();

    fireEvent.click(button(SUPPORT_STRINGS.state.retry));

    expect(await screen.findByText('Refund')).toBeInTheDocument();
    expect(reads()).toHaveLength(2);
    // The refusal belonged to the reading it was recorded on, and that
    // reading is over.
    expect(
      screen.queryByText(SUPPORT_STRINGS.refusal.UPSTREAM_UNREACHABLE),
    ).not.toBeInTheDocument();
  });

  it('refuses a body this app cannot read rather than rendering it', async () => {
    transport({ status: 200, json: { macros: [{ id: 'not-a-uuid' }] } });
    render(<MacroManager />);

    expect(
      await screen.findByText(SUPPORT_STRINGS.refusal.BAD_RESPONSE),
    ).toBeInTheDocument();
  });
});
