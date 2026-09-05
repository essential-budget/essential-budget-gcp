import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import AppLayout from './layout';

describe('AppLayout', () => {
  it('renders the module sidebar around the page content', () => {
    render(
      <AppLayout>
        <p>page content</p>
      </AppLayout>,
    );
    expect(screen.getByText('page content')).toBeInTheDocument();
    for (const name of ['Support', 'Insights', 'Health']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    }
  });
});
