import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

const { push, signInWithGoogle } = vi.hoisted(() => ({
  push: vi.fn(),
  signInWithGoogle: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/lib/firebase-client', () => ({ signInWithGoogle }));

import { SignInButton } from './sign-in-button';

describe('SignInButton', () => {
  afterEach(() => vi.clearAllMocks());

  it('routes to /health after a 204', async () => {
    signInWithGoogle.mockResolvedValue({ status: 204, code: null });
    render(<SignInButton />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Sign in with Google' }),
    );
    await waitFor(() => expect(push).toHaveBeenCalledWith('/health'));
    expect(signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the server code when the session is refused, and does not route', async () => {
    signInWithGoogle.mockResolvedValue({
      status: 403,
      code: 'NOT_ALLOWLISTED',
    });
    render(<SignInButton />);
    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Sign-in failed: NOT_ALLOWLISTED',
    );
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole('button')).toBeEnabled();
  });

  it('shows the status when a failure carries no code', async () => {
    signInWithGoogle.mockResolvedValue({ status: 502, code: null });
    render(<SignInButton />);
    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByRole('alert')).toHaveTextContent('HTTP_502');
  });

  it('shows the Firebase error code when the popup fails, or UNKNOWN', async () => {
    signInWithGoogle.mockRejectedValueOnce(
      Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' }),
    );
    render(<SignInButton />);
    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'auth/popup-closed-by-user',
    );

    signInWithGoogle.mockRejectedValueOnce(new Error('no code'));
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('UNKNOWN'),
    );
  });

  it('disables the button and clears the old error while a sign-in is pending', async () => {
    let resolve!: (value: { status: number; code: string | null }) => void;
    signInWithGoogle
      .mockResolvedValueOnce({ status: 403, code: 'NOT_ALLOWLISTED' })
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolve = r;
          }),
      );
    render(<SignInButton />);
    fireEvent.click(screen.getByRole('button'));
    await screen.findByRole('alert');

    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByRole('button', { name: 'Signing in…' })).toBeDisabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // A second click while pending does nothing.
    fireEvent.click(screen.getByRole('button'));
    expect(signInWithGoogle).toHaveBeenCalledTimes(2);

    await act(async () => resolve({ status: 204, code: null }));
    expect(push).toHaveBeenCalledWith('/health');
  });
});
