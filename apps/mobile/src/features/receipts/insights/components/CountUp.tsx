/**
 * One-time count-up number (Plan 2 section 3.4: "numbers count up"). Animates
 * from zero to the value once on mount via requestAnimationFrame (easeOutCubic),
 * then renders the value directly. Re-renders with a new value jump straight to
 * it rather than re-animating.
 */

import React, { useEffect, useRef, useState } from 'react';

interface CountUpProps {
  value: number;
  format: (n: number) => string;
  durationMs?: number;
}

const CountUp: React.FC<CountUpProps> = ({
  value,
  format,
  durationMs = 700,
}) => {
  // Initialize to the value so a non-animating environment (no rAF / SSR /
  // reduced motion) renders the final number directly; the rAF effect below
  // counts up from ~0 to the value when it actually runs.
  const [display, setDisplay] = useState(value);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) {
      setDisplay(value);
      return;
    }
    started.current = true;
    let raf = 0;
    let startTs = 0;
    const step = (ts: number) => {
      if (!startTs) startTs = ts;
      const t = Math.min(1, (ts - startTs) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(value * eased);
      if (t < 1) raf = requestAnimationFrame(step);
      else setDisplay(value);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, durationMs]);

  return <>{format(display)}</>;
};

export default CountUp;
