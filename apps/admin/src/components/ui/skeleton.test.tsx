import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Skeleton } from './skeleton';

describe('Skeleton', () => {
  it('renders a pulsing block with extra classes', () => {
    const { container } = render(<Skeleton className="h-4" />);
    const el = container.querySelector('[data-slot="skeleton"]');
    expect(el).toHaveClass('animate-pulse', 'h-4');
  });
});
