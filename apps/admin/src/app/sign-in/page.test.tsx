import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/firebase-client', () => ({ signInWithGoogle: vi.fn() }));

import SignInPage, { metadata } from './page';

describe('SignInPage', () => {
  it('renders the card with the Google sign-in button', () => {
    render(<SignInPage />);
    expect(screen.getByText('EB Admin')).toBeInTheDocument();
    expect(
      screen.getByText('Sign in with your Google account.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Sign in with Google' }),
    ).toBeInTheDocument();
  });

  it('titles the document', () => {
    expect(metadata.title).toBe('Sign in');
  });
});
