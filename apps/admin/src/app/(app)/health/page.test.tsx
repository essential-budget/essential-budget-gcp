import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import HealthPage from './page';

describe('HealthPage', () => {
  it('renders the Health heading', () => {
    render(<HealthPage />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Health' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Lands in C.2.')).toBeInTheDocument();
  });
});
