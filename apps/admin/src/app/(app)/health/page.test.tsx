import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const { cookies, redirect, getAdminKeyStatus } = vi.hoisted(() => ({
  cookies: vi.fn(),
  redirect: vi.fn((href: string) => {
    throw new Error(`NEXT_REDIRECT:${href}`);
  }),
  getAdminKeyStatus: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies }));
vi.mock('next/navigation', () => ({ redirect }));
vi.mock('@/lib/admin-key', () => ({ getAdminKeyStatus }));

import { _resetForTesting } from '@/lib/session-store';
import { signedIn, signedOut } from '@/lib/test-support/guarded-render';
import HealthPage, { metadata } from './page';

const fetchMock = vi.fn<typeof fetch>();

describe('HealthPage', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (input) =>
      String(input).endsWith('/api/health')
        ? Response.json({ status: 'ok' })
        : Response.json({ email: 'staff@example.com' }),
    );
    getAdminKeyStatus.mockResolvedValue({
      status: 'loaded',
      message: 'loaded (40 chars)',
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    _resetForTesting();
  });

  it('renders the heading and the panel with the server-side admin-key status for a live session', async () => {
    signedIn(cookies);
    render(await HealthPage());
    expect(
      screen.getByRole('heading', { level: 1, name: 'Health' }),
    ).toBeInTheDocument();
    expect(getAdminKeyStatus).toHaveBeenCalledTimes(1);
    expect(screen.getByText('loaded (40 chars)')).toBeInTheDocument();
    expect(await screen.findByText('ok')).toBeInTheDocument();
    expect(screen.getByText('staff@example.com')).toBeInTheDocument();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('redirects to /sign-in without a session, before reading the admin key', async () => {
    signedOut(cookies);
    await expect(HealthPage()).rejects.toThrow('NEXT_REDIRECT:/sign-in');
    expect(redirect).toHaveBeenCalledWith('/sign-in');
    expect(getAdminKeyStatus).not.toHaveBeenCalled();
  });

  it('titles the document', () => {
    expect(metadata.title).toBe('Health');
  });
});
