import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

import { SignOutButton } from './sign-out-button';

const fetchMock = vi.fn<typeof fetch>();

describe('SignOutButton', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    push.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('posts to /sign-out with the cookie and routes to /sign-in on 204', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    render(<SignOutButton />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/sign-in'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/sign-out', {
      method: 'POST',
      credentials: 'same-origin',
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('stays on the page and shows the status when the server does not answer 204', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    render(<SignOutButton />);
    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Sign-out failed: HTTP_500',
    );
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  });

  it('stays on the page and shows NETWORK when the request fails', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<SignOutButton />);
    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByRole('alert')).toHaveTextContent('NETWORK');
    expect(push).not.toHaveBeenCalled();
  });

  it('disables the button and clears the old error while a sign-out is pending', async () => {
    let resolve!: (value: Response) => void;
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolve = r;
          }),
      );
    render(<SignOutButton />);
    fireEvent.click(screen.getByRole('button'));
    await screen.findByRole('alert');

    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByRole('button', { name: 'Signing out…' })).toBeDisabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // A second click while pending does nothing.
    fireEvent.click(screen.getByRole('button'));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await act(async () => resolve(new Response(null, { status: 204 })));
    expect(push).toHaveBeenCalledWith('/sign-in');
  });
});
