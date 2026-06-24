/**
 * Small D3 sparkline (Plan 2 section 3.4). Draws once, left to right, on first
 * paint and then updates instantly - no re-animation on every render.
 *
 * Follows the repo D3 race-condition rules (CLAUDE.md section 8): the <svg>
 * container is ALWAYS rendered (never gated behind a conditional around the
 * ref), the draw-on animation waits for a `requestAnimationFrame` so layout has
 * settled, and a `hasAnimatedRef` makes it a one-time transition.
 */

import React, { useEffect, useRef } from 'react';
import { select } from 'd3-selection';
import { scaleLinear } from 'd3-scale';
import { line, curveMonotoneX } from 'd3-shape';
import 'd3-transition';

interface SparklineProps {
  values: number[];
  width?: number;
  height?: number;
  /** Override the trend color (default: red when rising, green when falling). */
  color?: string;
  ariaLabel?: string;
}

const Sparkline: React.FC<SparklineProps> = ({
  values,
  width = 96,
  height = 28,
  color,
  ariaLabel,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const hasAnimatedRef = useRef(false);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const sel = select(svg);
    sel.selectAll('*').remove();
    if (values.length < 2) return;

    const pad = 3;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const x = scaleLinear()
      .domain([0, values.length - 1])
      .range([pad, width - pad]);
    const y = scaleLinear()
      .domain([min, max === min ? min + 1 : max])
      .range([height - pad, pad]);
    const gen = line<number>()
      .x((_, i) => x(i))
      .y((d) => y(d))
      .curve(curveMonotoneX);

    const rising = values[values.length - 1] >= values[0];
    const stroke =
      color ??
      (rising ? 'var(--ion-color-danger)' : 'var(--ion-color-success)');

    const path = sel
      .append('path')
      .attr('d', gen(values) ?? '')
      .attr('fill', 'none')
      .attr('stroke', stroke)
      .attr('stroke-width', 2)
      .attr('stroke-linecap', 'round')
      .attr('stroke-linejoin', 'round');

    sel
      .append('circle')
      .attr('cx', x(values.length - 1))
      .attr('cy', y(values[values.length - 1]))
      .attr('r', 2.5)
      .attr('fill', stroke);

    if (!hasAnimatedRef.current) {
      const len = (path.node() as SVGPathElement).getTotalLength();
      path
        .attr('stroke-dasharray', `${len} ${len}`)
        .attr('stroke-dashoffset', len);
      requestAnimationFrame(() => {
        path.transition().duration(600).attr('stroke-dashoffset', 0);
      });
      hasAnimatedRef.current = true;
    }
  }, [values, width, height, color]);

  return (
    <svg
      ref={svgRef}
      width={width}
      height={height}
      role="img"
      aria-label={ariaLabel ?? 'Price trend'}
      style={{ overflow: 'visible', flexShrink: 0 }}
    />
  );
};

export default Sparkline;
