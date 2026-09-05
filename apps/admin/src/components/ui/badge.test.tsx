import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Badge } from './badge';

describe('Badge', () => {
  it('renders a span with the variant applied', () => {
    render(<Badge variant="outline">ok</Badge>);
    const badge = screen.getByText('ok');
    expect(badge.tagName).toBe('SPAN');
    expect(badge).toHaveAttribute('data-slot', 'badge');
    expect(badge).toHaveAttribute('data-variant', 'outline');
    expect(badge).toHaveClass('border-border');
  });

  it('renders through a custom element when given `render`', () => {
    render(<Badge render={<a href="/health" />}>link</Badge>);
    expect(screen.getByRole('link', { name: 'link' })).toHaveAttribute(
      'href',
      '/health',
    );
  });
});
