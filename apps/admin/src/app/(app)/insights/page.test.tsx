import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import InsightsPage from './page';

describe('InsightsPage', () => {
  it('renders the Insights heading', () => {
    render(<InsightsPage />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Insights' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Lands with C: insights.')).toBeInTheDocument();
  });
});
