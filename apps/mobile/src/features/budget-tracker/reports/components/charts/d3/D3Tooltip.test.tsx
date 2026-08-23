/**
 * D3Tooltip wires `placeTooltip` into a rendered element. The policy itself
 * is tested in tooltipPlacement.test.ts; this checks the component actually
 * consults it (estimate, then the measured pass), re-places when the pointer
 * or container changes, and exposes the side it took as `data-side`.
 *
 * jsdom measures every element as 0x0, so the measured pass falls back to the
 * same estimated size as the first frame; the positions asserted below are
 * therefore the estimate's, which is what the policy test pins in detail.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import D3Tooltip from './D3Tooltip';
import { TOOLTIP_OFFSET } from './tooltipPlacement';

function tooltipEl(container: HTMLElement): HTMLElement {
  const el = container.querySelector<HTMLElement>('[data-side]');
  if (!el) throw new Error('tooltip not rendered');
  return el;
}

describe('D3Tooltip', () => {
  it('renders nothing while hidden', () => {
    const { container } = render(
      <D3Tooltip
        visible={false}
        position={{ x: 100, y: 300 }}
        containerWidth={1280}
        containerHeight={600}
      >
        Rent
      </D3Tooltip>,
    );
    expect(container.querySelector('[data-side]')).toBeNull();
  });

  it('sits beside the pointer on a wide container and becomes visible once measured', () => {
    const { container } = render(
      <D3Tooltip
        visible
        position={{ x: 100, y: 300 }}
        containerWidth={1280}
        containerHeight={600}
      >
        Rent
      </D3Tooltip>,
    );
    const el = tooltipEl(container);
    expect(el.dataset.side).toBe('right');
    expect(el.style.left).toBe(`${100 + TOOLTIP_OFFSET.x}px`);
    expect(el.style.top).toBe(`${300 - TOOLTIP_OFFSET.y}px`);
    // The measured pass has run, so the tooltip is no longer held invisible.
    expect(el.style.opacity).toBe('1');
  });

  it('re-places above the pointer when the pointer moves to where neither side fits', () => {
    const { container, rerender } = render(
      <D3Tooltip
        visible
        position={{ x: 100, y: 300 }}
        containerWidth={1280}
        containerHeight={600}
      >
        Rent
      </D3Tooltip>,
    );
    expect(tooltipEl(container).dataset.side).toBe('right');

    // The audited phone capture: Pixel 5, pointer on the third of six bars.
    rerender(
      <D3Tooltip
        visible
        position={{ x: 178, y: 247 }}
        containerWidth={393}
        containerHeight={420}
      >
        Rent
      </D3Tooltip>,
    );
    const el = tooltipEl(container);
    expect(el.dataset.side).toBe('above');
    const bottom = parseFloat(el.style.top) + 100; // estimated height
    expect(bottom).toBe(247 - TOOLTIP_OFFSET.y);
  });
});
