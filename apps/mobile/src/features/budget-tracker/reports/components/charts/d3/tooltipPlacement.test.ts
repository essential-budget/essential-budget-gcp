/**
 * `placeTooltip` is the tooltip's whole positioning policy, so the cases
 * below are the contract. Two implementations must FAIL here:
 *
 * - The previous one: when the tooltip fit on neither side of the pointer it
 *   pinned to the container's left edge, on top of the pointer. `never covers
 *   the pointer on a narrow container` catches that.
 * - A fixed nudge (a constant top for narrow containers) that happens to clear
 *   the bars in the audited capture. `above` and `below` each pin the tooltip
 *   to a pointer-relative edge, and one constant cannot satisfy both.
 */
import { describe, it, expect } from 'vitest';
import {
  placeTooltip,
  TOOLTIP_EDGE_MARGIN,
  TOOLTIP_OFFSET,
  type TooltipPlacement,
} from './tooltipPlacement';

const tooltip = { width: 220, height: 100 };
const desktop = { width: 1280, height: 600 };
// Pixel 5 CSS width, a short chart area: neither side of a mid-chart pointer
// has room for a 220px tooltip (needs 245px clear on one side).
const phone = { width: 393, height: 420 };
const m = TOOLTIP_EDGE_MARGIN;

function rect(p: TooltipPlacement) {
  return {
    left: p.left,
    right: p.left + tooltip.width,
    top: p.top,
    bottom: p.top + tooltip.height,
  };
}

function contains(p: TooltipPlacement, x: number, y: number): boolean {
  const r = rect(p);
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

function insideContainer(
  p: TooltipPlacement,
  c: { width: number; height: number },
): boolean {
  const r = rect(p);
  return (
    r.left >= m &&
    r.right <= c.width - m &&
    r.top >= m &&
    r.bottom <= c.height - m
  );
}

describe('placeTooltip', () => {
  it('sits to the right of the pointer when there is room', () => {
    const p = placeTooltip({
      anchor: { x: 100, y: 300 },
      tooltip,
      container: desktop,
    });
    expect(p.side).toBe('right');
    expect(p.left).toBe(100 + TOOLTIP_OFFSET.x);
    expect(p.top).toBe(300 - TOOLTIP_OFFSET.y);
  });

  it('flips to the left of the pointer when the right side does not fit', () => {
    const p = placeTooltip({
      anchor: { x: 1200, y: 300 },
      tooltip,
      container: desktop,
    });
    expect(p.side).toBe('left');
    expect(rect(p).right).toBe(1200 - TOOLTIP_OFFSET.x);
    expect(p.top).toBe(300 - TOOLTIP_OFFSET.y);
  });

  it('flips above the pointer row when the beside position would run off the bottom', () => {
    // The pre-existing vertical rule for the beside cases, kept verbatim:
    // desktop rendering must not move.
    const p = placeTooltip({
      anchor: { x: 100, y: 380 },
      tooltip,
      container: { width: 1280, height: 400 },
    });
    expect(p.side).toBe('right');
    expect(p.top).toBe(380 - tooltip.height - TOOLTIP_OFFSET.y);
  });

  it('goes above the pointer, centred on it, when neither side fits', () => {
    // The audited capture: Pixel 5, pointer on the third of six bars.
    const p = placeTooltip({
      anchor: { x: 178, y: 247 },
      tooltip,
      container: phone,
    });
    expect(p.side).toBe('above');
    expect(rect(p).bottom).toBe(247 - TOOLTIP_OFFSET.y);
    expect(p.left).toBe(178 - tooltip.width / 2);
    expect(contains(p, 178, 247)).toBe(false);
    expect(insideContainer(p, phone)).toBe(true);
  });

  it('goes below the pointer when there is no room above', () => {
    const p = placeTooltip({
      anchor: { x: 178, y: 60 },
      tooltip,
      container: phone,
    });
    expect(p.side).toBe('below');
    expect(p.top).toBe(60 + TOOLTIP_OFFSET.y);
    expect(contains(p, 178, 60)).toBe(false);
    expect(insideContainer(p, phone)).toBe(true);
  });

  it('clamps the centred position to the container edges', () => {
    // 260px wide: the right side fits only for x <= 15 and the left only for
    // x >= 245, so everything between goes above, and centring on a pointer
    // near either edge would push the box out of the container.
    const narrow = { width: 260, height: 420 };
    const nearLeft = placeTooltip({
      anchor: { x: 40, y: 247 },
      tooltip,
      container: narrow,
    });
    expect(nearLeft.side).toBe('above');
    expect(nearLeft.left).toBe(m);

    const nearRight = placeTooltip({
      anchor: { x: 200, y: 247 },
      tooltip,
      container: narrow,
    });
    expect(nearRight.side).toBe('above');
    expect(rect(nearRight).right).toBe(narrow.width - m);
  });

  it('never covers the pointer on a narrow container', () => {
    // Every pointer position that has room above or below it. The previous
    // implementation pinned left at the margin here and covered the pointer
    // for every x inside the tooltip's width.
    for (let x = 0; x <= phone.width; x += 7) {
      for (let y = 140; y <= 280; y += 7) {
        const p = placeTooltip({ anchor: { x, y }, tooltip, container: phone });
        expect(p.side, `pointer ${x},${y}`).not.toBe('clamped');
        expect(contains(p, x, y), `pointer ${x},${y}`).toBe(false);
        expect(insideContainer(p, phone), `pointer ${x},${y}`).toBe(true);
      }
    }
  });

  it('stays inside the container in every placement', () => {
    for (const container of [desktop, phone, { width: 320, height: 180 }]) {
      for (let x = -20; x <= container.width; x += 13) {
        for (let y = 0; y <= container.height; y += 13) {
          const p = placeTooltip({ anchor: { x, y }, tooltip, container });
          const r = rect(p);
          expect(
            r.left,
            `${container.width}x${container.height} ${x},${y}`,
          ).toBeGreaterThanOrEqual(m);
          expect(
            r.right,
            `${container.width}x${container.height} ${x},${y}`,
          ).toBeLessThanOrEqual(container.width - m);
          expect(
            r.top,
            `${container.width}x${container.height} ${x},${y}`,
          ).toBeGreaterThanOrEqual(m);
        }
      }
    }
  });

  it('falls back to a clamped position only when nothing fits', () => {
    // 180px tall: 100px tooltip + 30px gap + 10px margin fits neither above
    // nor below a pointer in the middle, and 320px wide fits neither side.
    const p = placeTooltip({
      anchor: { x: 160, y: 90 },
      tooltip,
      container: { width: 320, height: 180 },
    });
    expect(p.side).toBe('clamped');
    expect(p.left).toBeGreaterThanOrEqual(m);
    expect(p.left + tooltip.width).toBeLessThanOrEqual(320 - m);
    expect(p.top).toBeGreaterThanOrEqual(m);
  });
});
