/**
 * TreeLegend interaction tests, pinned on the D-045 fix: a tap's synthetic
 * mouseenter must not drive the hover highlight (touch has no pointer to
 * leave with, so the highlight stuck to the last tapped row), while real
 * mouse hover keeps working.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';

vi.mock('@/core/components/Icon', () => ({
  Icon: () => <span data-testid="icon" />,
}));
vi.mock('@/features/budget-tracker/components/PositionBadge', () => ({
  default: () => null,
}));

import TreeLegend, { type TreeLegendItem } from './TreeLegend';

const ITEMS: TreeLegendItem[] = [
  { id: 'a', name: 'Alpha', value: 100, color: '#111111' },
  { id: 'b', name: 'Beta', value: 50, color: '#222222' },
];

const renderLegend = (
  overrides: Partial<React.ComponentProps<typeof TreeLegend>> = {},
) => {
  const onItemHover = vi.fn();
  const onItemClick = vi.fn();
  const utils = render(
    <TreeLegend
      items={ITEMS}
      formatValue={(v) => String(v)}
      onItemHover={onItemHover}
      onItemClick={onItemClick}
      isMobile={false}
      fontSize={14}
      {...overrides}
    />,
  );
  const row = (id: string) =>
    utils.container.querySelector(`[data-legend-id="${id}"]`) as HTMLElement;
  return { ...utils, onItemHover, onItemClick, row };
};

afterEach(() => {
  vi.useRealTimers();
});

describe('TreeLegend hover vs touch', () => {
  it('mouse hover fires onItemHover and clears on leave', () => {
    const { onItemHover, row } = renderLegend();
    fireEvent.mouseEnter(row('a'));
    expect(onItemHover).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'a' }),
    );
    fireEvent.mouseLeave(row('a'));
    expect(onItemHover).toHaveBeenLastCalledWith(null);
  });

  it('a tap (touchstart then synthetic mouseenter) never drives hover, but still clicks', () => {
    const { onItemHover, onItemClick, row } = renderLegend();
    fireEvent.touchStart(row('a'));
    fireEvent.mouseEnter(row('a'));
    expect(onItemHover).not.toHaveBeenCalled();
    fireEvent.click(row('a'));
    expect(onItemClick).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a' }),
    );
  });

  it('real mouse hover works again once the touch window has passed', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 5, 12, 0, 0));
    const { onItemHover, row } = renderLegend();
    fireEvent.touchStart(row('a'));
    fireEvent.mouseEnter(row('a'));
    expect(onItemHover).not.toHaveBeenCalled();

    vi.setSystemTime(new Date(2026, 7, 5, 12, 0, 2));
    fireEvent.mouseEnter(row('a'));
    expect(onItemHover).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'a' }),
    );
  });

  it('a touch on one row does not suppress mouse hover on another', () => {
    const { onItemHover, row } = renderLegend();
    fireEvent.touchStart(row('a'));
    fireEvent.mouseEnter(row('b'));
    expect(onItemHover).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'b' }),
    );
  });
});
