/**
 * Bridge ChartLayout's measured `dimensions` (passed to the chart render
 * callback) into a D3 draw effect: a ref holds the live size and a key bumps to
 * retrigger the effect when it changes. Mirrors the budget charts' pattern so
 * the community charts resize the same way.
 */

import { useCallback, useRef, useState } from 'react';

export interface ChartDimensions {
  width: number;
  height: number;
}

export function useChartDimensions() {
  const dimensionsRef = useRef<ChartDimensions>({ width: 0, height: 0 });
  const [dimensionsKey, setDimensionsKey] = useState(0);

  const onDimensions = useCallback((d: ChartDimensions) => {
    if (
      dimensionsRef.current.width !== d.width ||
      dimensionsRef.current.height !== d.height
    ) {
      dimensionsRef.current = d;
      // Defer the state bump out of render (ChartLayout calls this during its
      // render); the D3 effect then re-runs with the new size.
      queueMicrotask(() => setDimensionsKey((k) => k + 1));
    }
  }, []);

  return { dimensionsRef, dimensionsKey, onDimensions };
}
