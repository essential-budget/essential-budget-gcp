import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const { cookies, redirect, push } = vi.hoisted(() => ({
  cookies: vi.fn(),
  redirect: vi.fn((href: string) => {
    throw new Error(`NEXT_REDIRECT:${href}`);
  }),
  push: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies }));
vi.mock('next/navigation', () => ({
  redirect,
  usePathname: () => '/health',
  useRouter: () => ({ push }),
}));

import { _resetForTesting } from '@/lib/session-store';
import { signedIn, signedOut } from '@/lib/test-support/guarded-render';
import AppLayout from './layout';

describe('AppLayout (the guarded module frame)', () => {
  afterEach(() => {
    vi.clearAllMocks();
    _resetForTesting();
  });

  it('renders the sidebar, the signed-in account, sign-out and the page for a live session', async () => {
    const session = signedIn(cookies);
    render(await AppLayout({ children: <p>page content</p> }));

    expect(screen.getByText('page content')).toBeInTheDocument();
    expect(
      screen.getByText(`Signed in as ${session.email}`),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Sign out' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Toggle Sidebar' }),
    ).toBeInTheDocument();
    for (const name of ['Support', 'Consultants', 'Insights', 'Health']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('link', { name: 'Health' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(redirect).not.toHaveBeenCalled();
  });

  it('redirects to /sign-in and renders nothing without a session', async () => {
    signedOut(cookies);
    await expect(AppLayout({ children: <p>page content</p> })).rejects.toThrow(
      'NEXT_REDIRECT:/sign-in',
    );
    expect(redirect).toHaveBeenCalledWith('/sign-in');
    expect(screen.queryByText('page content')).toBeNull();
  });

  it('redirects when the cookie names an unknown session', async () => {
    signedIn(cookies);
    _resetForTesting(); // the store forgot it (a restart); the cookie remains
    await expect(AppLayout({ children: null })).rejects.toThrow(
      'NEXT_REDIRECT:/sign-in',
    );
  });
});
