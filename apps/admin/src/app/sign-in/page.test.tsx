import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import SignInPage from './page';

describe('SignInPage', () => {
  it('renders the placeholder card', () => {
    render(<SignInPage />);
    expect(screen.getByText('EB Admin')).toBeInTheDocument();
    expect(
      screen.getByText('Sign in with your Google account.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Sign-in lands in B.1')).toBeInTheDocument();
  });
});
