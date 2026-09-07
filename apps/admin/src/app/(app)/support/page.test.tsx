import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const { cookies, redirect } = vi.hoisted(() => ({
  cookies: vi.fn(),
  redirect: vi.fn((href: string) => {
    throw new Error(`NEXT_REDIRECT:${href}`);
  }),
}));
vi.mock('next/headers', () => ({ cookies }));
vi.mock('next/navigation', () => ({ redirect }));

import { _resetForTesting } from '@/lib/session-store';
import { signedIn, signedOut } from '@/lib/test-support/guarded-render';
import SupportPage, { metadata } from './page';
import { SUPPORT_STRINGS } from './strings';

describe('SupportPage', () => {
  afterEach(() => {
    vi.clearAllMocks();
    _resetForTesting();
  });

  it('renders the Support heading and its empty state for a live session', async () => {
    signedIn(cookies);
    render(await SupportPage());
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: SUPPORT_STRINGS.module.title,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(SUPPORT_STRINGS.module.placeholder),
    ).toBeInTheDocument();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('redirects to /sign-in without a session', async () => {
    signedOut(cookies);
    await expect(SupportPage()).rejects.toThrow('NEXT_REDIRECT:/sign-in');
    expect(redirect).toHaveBeenCalledWith('/sign-in');
  });

  it('titles the document', () => {
    expect(metadata.title).toBe(SUPPORT_STRINGS.module.title);
  });
});
