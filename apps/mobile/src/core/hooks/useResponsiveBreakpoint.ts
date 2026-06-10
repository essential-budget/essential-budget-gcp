import { useState, useEffect, useRef, useCallback } from 'react';

/**
 * Hook that tracks whether the viewport is below a given breakpoint.
 * The breakpoint is specified in em units and scales with root font size.
 *
 * Features:
 * - Debounced resize handler to prevent layout thrashing
 * - Observes font size changes on the root element
 * - SSR-safe with proper initial state
 *
 * @param breakpointEm - Breakpoint in em units (e.g., 64 = 1024px at 16px base font)
 * @param debounceMs - Debounce delay in milliseconds (default: 100)
 * @returns boolean indicating if viewport is below the breakpoint (compact mode)
 */
export function useResponsiveBreakpoint(
  breakpointEm: number,
  debounceMs = 100,
): boolean {
  const getBreakpointPx = useCallback(() => {
    const rootFontSize = parseFloat(
      getComputedStyle(document.documentElement).fontSize,
    );
    return breakpointEm * rootFontSize;
  }, [breakpointEm]);

  const [isCompact, setIsCompact] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.innerWidth < getBreakpointPx();
  });

  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const checkCompact = () => {
      setIsCompact(window.innerWidth < getBreakpointPx());
    };

    const debouncedCheck = () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      timeoutRef.current = setTimeout(checkCompact, debounceMs);
    };

    window.addEventListener('resize', debouncedCheck);

    // Observe font size changes on the root element
    const observer = new MutationObserver(checkCompact);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class'],
    });

    return () => {
      window.removeEventListener('resize', debouncedCheck);
      observer.disconnect();
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, [getBreakpointPx, debounceMs]);

  return isCompact;
}
