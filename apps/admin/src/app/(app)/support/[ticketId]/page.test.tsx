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

// The thread below the link reads through the proxy on mount; the page's own
// job is the session check, the route parameter and the frame.
const { proxyFetch, proxyFetchBlob } = vi.hoisted(() => ({
  proxyFetch: vi.fn(),
  proxyFetchBlob: vi.fn(),
}));
vi.mock('@/lib/proxy-client', () => ({ proxyFetch, proxyFetchBlob }));

import { _resetForTesting } from '@/lib/session-store';
import { signedIn, signedOut } from '@/lib/test-support/guarded-render';
import SupportTicketPage, { metadata } from './page';
import { SUPPORT_STRINGS } from '../strings';

const TICKET = '11111111-1111-4111-8111-111111111111';

const EMPTY_CONTEXT = {
  appVersion: null,
  platform: null,
  route: null,
  userAgent: null,
  locale: null,
  timezone: null,
  isPremium: null,
  tier: null,
  accountAgeDays: null,
  lastLoginAt: null,
  plaidLinked: null,
  lastPlaidSyncAt: null,
  lastPlaidSyncStatus: null,
  budgetCount: null,
  receiptCount: null,
  recentErrors: null,
  _degraded: [],
};

const THREAD = {
  ticket: {
    id: TICKET,
    category: 'bug',
    status: 'open',
    subject: 'The chart is blank',
    providedName: null,
    source: 'modal',
    context: EMPTY_CONTEXT,
    createdAt: '2026-09-01T09:00:00.000Z',
    updatedAt: '2026-09-01T09:00:00.000Z',
    firstResponseAt: null,
    solvedAt: null,
    closedAt: null,
    userId: '44444444-4444-4444-8444-444444444444',
    userEmail: 'owner@example.com',
  },
  messages: [],
  attachments: [],
  events: [],
};

describe('SupportTicketPage', () => {
  afterEach(() => {
    vi.clearAllMocks();
    _resetForTesting();
  });

  it('reads the ticket named by the route and offers the way back', async () => {
    signedIn(cookies);
    proxyFetch.mockResolvedValue({ status: 200, json: THREAD });
    render(
      await SupportTicketPage({
        params: Promise.resolve({ ticketId: TICKET }),
      }),
    );

    expect(
      screen.getByRole('link', { name: SUPPORT_STRINGS.thread.back }),
    ).toHaveAttribute('href', '/support');
    // The thread is mounted, not merely imported, and it read the ticket the
    // route named rather than any other.
    await waitFor(() =>
      expect(proxyFetch).toHaveBeenCalledWith(
        `api/admin/support/tickets/${TICKET}`,
        undefined,
      ),
    );
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'The chart is blank',
      }),
    ).toBeInTheDocument();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('redirects to /sign-in without a session', async () => {
    signedOut(cookies);
    await expect(
      SupportTicketPage({ params: Promise.resolve({ ticketId: TICKET }) }),
    ).rejects.toThrow('NEXT_REDIRECT:/sign-in');
    expect(redirect).toHaveBeenCalledWith('/sign-in');
    // Nothing was read before the guard ran.
    expect(proxyFetch).not.toHaveBeenCalled();
  });

  it('titles the document', () => {
    expect(metadata.title).toBe(SUPPORT_STRINGS.module.threadTitle);
  });
});
