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
import ConsultantsPage, { metadata } from './page';
import { CONSULTANT_STRINGS } from './strings';

vi.mock('./consultants-desk', () => ({
  ConsultantsDesk: () => <div>desk</div>,
}));

describe('ConsultantsPage', () => {
  afterEach(() => {
    vi.clearAllMocks();
    _resetForTesting();
  });

  it('renders the heading and intro for a live session', async () => {
    signedIn(cookies);
    render(await ConsultantsPage());
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: CONSULTANT_STRINGS.module.title,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(CONSULTANT_STRINGS.intro)).toBeInTheDocument();
    expect(screen.getByText('desk')).toBeInTheDocument();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('redirects to /sign-in without a session', async () => {
    signedOut(cookies);
    await expect(ConsultantsPage()).rejects.toThrow('NEXT_REDIRECT:/sign-in');
    expect(redirect).toHaveBeenCalledWith('/sign-in');
  });

  it('titles the document', () => {
    expect(metadata.title).toBe(CONSULTANT_STRINGS.module.title);
  });
});
