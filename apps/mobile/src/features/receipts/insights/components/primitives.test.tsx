/**
 * Tests for the reusable insight primitives (Plan 2, Phase 2.0b). Sparkline and
 * CountUp are depended on by every card, so they get a small render smoke test
 * (the full draw-on animation is visual and not asserted). getTotalLength is
 * polyfilled because jsdom does not implement it.
 */

import React from 'react';
import { describe, it, expect, beforeAll } from 'vitest';
import { render } from '@testing-library/react';
import Sparkline from './Sparkline';
import CountUp from './CountUp';

beforeAll(() => {
  (
    SVGElement.prototype as unknown as { getTotalLength: () => number }
  ).getTotalLength = () => 100;
});

describe('Sparkline', () => {
  it('draws a path and an end dot for two or more values', () => {
    const { container } = render(<Sparkline values={[1, 2, 3]} />);
    expect(container.querySelector('path')).not.toBeNull();
    expect(container.querySelector('circle')).not.toBeNull();
  });

  it('renders an empty svg without crashing for fewer than two values', () => {
    const { container } = render(<Sparkline values={[5]} />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('path')).toBeNull();
  });

  it('strokes danger when the trend rises and success when it falls', () => {
    const up = render(<Sparkline values={[1, 5]} />);
    expect(
      up.container.querySelector('path')?.getAttribute('stroke'),
    ).toContain('danger');
    const down = render(<Sparkline values={[5, 1]} />);
    expect(
      down.container.querySelector('path')?.getAttribute('stroke'),
    ).toContain('success');
  });

  it('honors an explicit color override', () => {
    const { container } = render(
      <Sparkline values={[1, 2]} color="var(--ion-color-medium)" />,
    );
    expect(container.querySelector('path')?.getAttribute('stroke')).toBe(
      'var(--ion-color-medium)',
    );
  });
});

describe('CountUp', () => {
  const pct = (n: number) => `${n.toFixed(1)}%`;

  it('renders the formatted value', () => {
    const { container } = render(<CountUp value={4.2} format={pct} />);
    expect(container.textContent).toContain('4.2%');
  });

  it('jumps to a new value on re-render (animation runs once)', () => {
    const { container, rerender } = render(<CountUp value={1} format={pct} />);
    rerender(<CountUp value={9} format={pct} />);
    expect(container.textContent).toContain('9.0%');
  });
});
