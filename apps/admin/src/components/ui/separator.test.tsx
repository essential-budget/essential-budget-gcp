import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Separator } from './separator';

describe('Separator', () => {
  it('renders horizontal by default and vertical on request', () => {
    const { container } = render(
      <>
        <Separator />
        <Separator orientation="vertical" className="v" />
      </>,
    );
    const [h, v] = Array.from(
      container.querySelectorAll('[data-slot="separator"]'),
    );
    expect(h).toHaveAttribute('data-orientation', 'horizontal');
    expect(v).toHaveAttribute('data-orientation', 'vertical');
    expect(v).toHaveClass('v');
  });
});
