import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const { cookies, redirect } = vi.hoisted(() => ({
  cookies: vi.fn(),
  redirect: vi.fn((href: string) => {
    throw new Error(`NEXT_REDIRECT:${href}`);
  }),
}));
vi.mock('next/headers', () => ({ cookies }));
vi.mock('next/navigation', () => ({ redirect }));

// The queue below the heading reads through the proxy on mount; the page's
// own job is the session check and the frame, so the transport is faked.
const { proxyFetch, proxyFetchBlob } = vi.hoisted(() => ({
  proxyFetch: vi.fn(),
  proxyFetchBlob: vi.fn(),
}));
vi.mock('@/lib/proxy-client', () => ({ proxyFetch, proxyFetchBlob }));

import { _resetForTesting } from '@/lib/session-store';
import { signedIn, signedOut } from '@/lib/test-support/guarded-render';
import SupportPage, { metadata } from './page';
import { SUPPORT_STRINGS } from './strings';

describe('SupportPage', () => {
  afterEach(() => {
    vi.clearAllMocks();
    _resetForTesting();
  });

  it('renders the Support heading and the queue for a live session', async () => {
    signedIn(cookies);
    proxyFetch.mockResolvedValue({
      status: 200,
      json: { rows: [], nextCursor: null },
    });
    render(await SupportPage());

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: SUPPORT_STRINGS.module.title,
      }),
    ).toBeInTheDocument();
    // The queue is mounted, not merely imported: it issued its first read.
    await waitFor(() =>
      expect(proxyFetch).toHaveBeenCalledWith(
        'api/admin/support/tickets',
        undefined,
      ),
    );
    expect(
      await screen.findByText(SUPPORT_STRINGS.state.empty),
    ).toBeInTheDocument();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('redirects to /sign-in without a session', async () => {
    signedOut(cookies);
    await expect(SupportPage()).rejects.toThrow('NEXT_REDIRECT:/sign-in');
    expect(redirect).toHaveBeenCalledWith('/sign-in');
    // Nothing was read before the guard ran.
    expect(proxyFetch).not.toHaveBeenCalled();
  });

  it('titles the document', () => {
    expect(metadata.title).toBe(SUPPORT_STRINGS.module.title);
  });
});
