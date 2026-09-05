import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import SupportPage from './page';

describe('SupportPage', () => {
  it('renders the Support heading', () => {
    render(<SupportPage />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Support' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Lands with C: the support module.'),
    ).toBeInTheDocument();
  });
});
