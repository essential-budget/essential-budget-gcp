/**
 * Where a chart tooltip goes, as a pure function of the pointer, the
 * tooltip's size and the chart container's size.
 *
 * WHY A FUNCTION. `D3Tooltip` used to decide this inline, twice (an estimate
 * before the tooltip was measured, then the measured pass), and the
 * narrow-container branch was wrong in both: when the tooltip fit on neither
 * side of the pointer it was pinned to the container's left edge, which on a
 * phone put it on top of the very bar it described and its two neighbours
 * (screenshot audit P1-10). One function, one order of preference, and the
 * order is testable without a DOM.
 *
 * Order of preference:
 *   1. right of the pointer      (desktop's normal case)
 *   2. left of the pointer       (pointer near the right edge)
 *   3. above the pointer, centred on it   (narrow container)
 *   4. below the pointer, centred on it   (narrow container, pointer near top)
 *   5. clamped inside the container       (nothing fits; a very short chart)
 *
 * 1 and 2 reproduce the previous beside-the-pointer behaviour exactly, so
 * desktop rendering does not move. 3 and 4 are the narrow case: a callout
 * above a touch point is what a finger does not hide, and centring it on the
 * pointer keeps the association readable instead of hugging a screen edge.
 */

export interface TooltipPoint {
  x: number;
  y: number;
}

export interface TooltipBox {
  width: number;
  height: number;
}

export type TooltipSide = 'right' | 'left' | 'above' | 'below' | 'clamped';

export interface TooltipPlacementInput {
  /** Pointer position in the container's coordinate space. */
  anchor: TooltipPoint;
  /** Measured or estimated size of the tooltip. */
  tooltip: TooltipBox;
  /** Size of the positioned parent the tooltip is absolutely placed in. */
  container: TooltipBox;
  /** Gap between the pointer and the tooltip's near edge. */
  offset?: TooltipPoint;
  /** Inset kept from every container edge. */
  margin?: number;
}

export interface TooltipPlacement {
  left: number;
  top: number;
  side: TooltipSide;
}

/** Gap between the pointer and the tooltip: 15px beside, 30px above/below. */
export const TOOLTIP_OFFSET: TooltipPoint = { x: 15, y: 30 };

/** Inset the tooltip keeps from the container's edges. */
export const TOOLTIP_EDGE_MARGIN = 10;

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

/**
 * Vertical position for the beside-the-pointer cases (and the last-resort
 * clamp). The tooltip's top sits `offset.y` above the pointer so the pointer
 * row is inside the box; if that runs off the bottom it flips above the
 * pointer, and if it fits neither way it takes whichever end has more room.
 */
function besideTop(
  y: number,
  height: number,
  containerHeight: number,
  offsetY: number,
  margin: number,
): number {
  const spaceBelow = containerHeight - y - margin;
  const spaceAbove = y - margin;
  let top = y - offsetY;
  if (height <= spaceBelow) {
    // Fits with the pointer row inside the box.
  } else if (height <= spaceAbove) {
    top = y - height - offsetY;
  } else if (spaceAbove > spaceBelow) {
    top = margin;
  } else {
    top = Math.max(margin, containerHeight - height - margin);
  }
  return Math.max(margin, top);
}

export function placeTooltip({
  anchor,
  tooltip,
  container,
  offset = TOOLTIP_OFFSET,
  margin = TOOLTIP_EDGE_MARGIN,
}: TooltipPlacementInput): TooltipPlacement {
  const { x, y } = anchor;
  const { width, height } = tooltip;
  const maxLeft = container.width - width - margin;
  const sideTop = besideTop(y, height, container.height, offset.y, margin);

  if (x + offset.x + width <= container.width - margin) {
    // max() for parity with the old code: a pointer reported left of the
    // container (x < -offset.x) still lands inside the margin.
    return {
      left: Math.max(margin, x + offset.x),
      top: sideTop,
      side: 'right',
    };
  }
  if (x - offset.x - width >= margin) {
    return { left: x - offset.x - width, top: sideTop, side: 'left' };
  }

  const centredLeft = clamp(x - width / 2, margin, maxLeft);
  if (y - offset.y - height >= margin) {
    return { left: centredLeft, top: y - offset.y - height, side: 'above' };
  }
  if (y + offset.y + height <= container.height - margin) {
    return { left: centredLeft, top: y + offset.y, side: 'below' };
  }

  return { left: centredLeft, top: sideTop, side: 'clamped' };
}
