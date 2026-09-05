import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import type { AdminKeyStatus } from '@/lib/admin-key';
import { FETCH_FAILED, HealthPanel, NO_ACCOUNT_TEXT } from './health-panel';

const LOADED: AdminKeyStatus = {
  status: 'loaded',
  message: 'loaded (40 chars)',
};
const UNAVAILABLE: AdminKeyStatus = {
  status: 'unavailable',
  message: 'Could not load the default credentials',
};

const fetchMock = vi.fn<typeof fetch>();

/** Queues one response per request, in the order the panel issues them. */
function answer(health: Response | Error, profile: Response | Error): void {
  for (const reply of [health, profile]) {
    if (reply instanceof Error) fetchMock.mockRejectedValueOnce(reply);
    else fetchMock.mockResolvedValueOnce(reply);
  }
}

/** The `<dd>` beside the `<dt>` labelled `label`. */
function cell(label: string): HTMLElement {
  const dt = screen.getByText(label, { selector: 'dt' });
  return dt.nextElementSibling as HTMLElement;
}

describe('HealthPanel', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('requests /api/health and /api/users/profile through the proxy, both before either answers', async () => {
    const pending: Array<(response: Response) => void> = [];
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          pending.push(resolve);
        }),
    );
    render(<HealthPanel adminKey={LOADED} />);

    // The parallel assertion (AGENTS.md rule 9): two calls recorded while
    // neither promise has resolved.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      '/proxy/api/health',
      '/proxy/api/users/profile',
    ]);
    for (const call of fetchMock.mock.calls) {
      expect(call[1]).toMatchObject({ credentials: 'same-origin' });
    }
    expect(pending).toHaveLength(2);

    await act(async () => {
      pending[0](Response.json({ status: 'ok' }));
      pending[1](Response.json({ eml: 'staff@example.com' }));
    });
    expect(cell('Backend')).toHaveTextContent('ok');
    expect(cell('Account')).toHaveTextContent('staff@example.com');
  });

  it('renders the mocked backend status and the mocked email, not hard-coded text', async () => {
    answer(
      Response.json({ status: 'degraded' }),
      Response.json({ id: 'u1', eml: 'someone@example.com' }),
    );
    render(<HealthPanel adminKey={LOADED} />);
    expect(await screen.findByText('degraded')).toBeInTheDocument();
    expect(cell('Account')).toHaveTextContent('someone@example.com');
  });

  it('renders the no-account text on a 404 profile, not an error', async () => {
    answer(
      Response.json({ status: 'ok' }),
      Response.json({ error: 'User not found' }, { status: 404 }),
    );
    render(<HealthPanel adminKey={LOADED} />);
    expect(await screen.findByText(NO_ACCOUNT_TEXT)).toBeInTheDocument();
    expect(cell('Backend')).toHaveTextContent('ok');
  });

  it('renders the error code on a 503 from the proxy', async () => {
    const refused = () =>
      Response.json(
        { error: 'Admin key unavailable', code: 'ADMIN_KEY_UNAVAILABLE' },
        { status: 503 },
      );
    answer(refused(), refused());
    render(<HealthPanel adminKey={UNAVAILABLE} />);
    expect(await screen.findAllByText('ADMIN_KEY_UNAVAILABLE')).toHaveLength(2);
    expect(cell('Backend')).toHaveTextContent('ADMIN_KEY_UNAVAILABLE');
    expect(cell('Account')).toHaveTextContent('ADMIN_KEY_UNAVAILABLE');
  });

  it('renders the HTTP status when a failure carries no code', async () => {
    answer(
      new Response('<html>', { status: 502 }),
      Response.json({ error: 'boom' }, { status: 500 }),
    );
    render(<HealthPanel adminKey={LOADED} />);
    expect(await screen.findByText('HTTP 502')).toBeInTheDocument();
    expect(cell('Account')).toHaveTextContent('HTTP 500');
  });

  it('marks a 200 whose status is not ok, and a 200 profile without an eml, as errors', async () => {
    answer(Response.json({ status: 'down' }), Response.json({ id: 'u1' }));
    render(<HealthPanel adminKey={LOADED} />);
    expect(await screen.findByText('down')).toBeInTheDocument();
    expect(cell('Account')).toHaveTextContent('HTTP 200');
  });

  it('reads the account from the API key `eml`, not a spelled-out `email` (the D.1 live proof)', async () => {
    // The users row crosses the proxy in its API shape (user.schema.ts:
    // `eml`). Before D.1 the panel read `email` and the live Health page
    // showed "HTTP 200" for a signed-in account with a product row.
    answer(
      Response.json({ status: 'ok' }),
      Response.json({ id: 'u1', email: 'wrong-key@example.com' }),
    );
    render(<HealthPanel adminKey={LOADED} />);
    expect(await screen.findByText('ok')).toBeInTheDocument();
    expect(cell('Account')).toHaveTextContent('HTTP 200');
    expect(screen.queryByText('wrong-key@example.com')).toBeNull();
  });

  it('reports a request that could not be made at all, per row', async () => {
    answer(new TypeError('Failed to fetch'), Response.json({ eml: 'a@b.c' }));
    render(<HealthPanel adminKey={LOADED} />);
    expect(await screen.findByText(FETCH_FAILED)).toBeInTheDocument();
    expect(cell('Account')).toHaveTextContent('a@b.c');
  });

  it('shows the admin-key status from the server, with the hint only when unavailable', async () => {
    answer(Response.json({ status: 'ok' }), Response.json({ eml: 'a@b.c' }));
    const { unmount } = render(<HealthPanel adminKey={LOADED} />);
    await screen.findByText('ok');
    expect(cell('Admin key')).toHaveTextContent('loaded');
    expect(cell('Admin key')).toHaveTextContent('loaded (40 chars)');
    expect(screen.queryByText(/Until the key can be read/)).toBeNull();
    unmount();

    answer(Response.json({ status: 'ok' }), Response.json({ eml: 'a@b.c' }));
    render(<HealthPanel adminKey={UNAVAILABLE} />);
    await screen.findByText('ok');
    expect(cell('Admin key')).toHaveTextContent('unavailable');
    expect(cell('Admin key')).toHaveTextContent(
      'Could not load the default credentials',
    );
    expect(screen.getByText(/Until the key can be read/)).toBeInTheDocument();
  });

  it('ignores answers that arrive after unmount', async () => {
    let resolve!: (response: Response) => void;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((r) => {
          resolve = r;
        }),
    );
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { unmount } = render(<HealthPanel adminKey={LOADED} />);
    unmount();
    await act(async () => resolve(Response.json({ status: 'ok' })));
    // No "update on an unmounted component" complaint and nothing rendered.
    expect(error).not.toHaveBeenCalled();
    expect(screen.queryByText('ok')).toBeNull();
    error.mockRestore();
  });
});
