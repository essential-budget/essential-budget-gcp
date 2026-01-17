import { useState, useEffect, useCallback, useRef } from 'react';
import { select } from 'd3-selection';
import { zoom, zoomIdentity, ZoomBehavior, D3ZoomEvent } from 'd3-zoom';

export interface UseChartZoomOptions {
  /** Minimum zoom scale (default: 0.5 = 50%) */
  minScale?: number;
  /** Maximum zoom scale (default: 3.0 = 300%) */
  maxScale?: number;
  /** Enable wheel zoom on desktop (default: true) */
  wheelEnabled?: boolean;
  /** Enable pinch zoom on touch devices (default: true) */
  pinchEnabled?: boolean;
  /** Zoom step for zoomIn/zoomOut buttons (default: 0.25) */
  zoomStep?: number;
  /** Callback when zoom level changes */
  onZoomChange?: (zoomLevel: number) => void;
}

export interface UseChartZoomResult {
  /** Current zoom level (1.0 = 100%) */
  zoomLevel: number;
  /** Reset zoom to 100% */
  resetZoom: () => void;
  /** Zoom in by one step */
  zoomIn: () => void;
  /** Zoom out by one step */
  zoomOut: () => void;
  /** Whether zoom can be increased */
  canZoomIn: boolean;
  /** Whether zoom can be decreased */
  canZoomOut: boolean;
  /** Whether zoom is at default level (1.0) */
  isDefaultZoom: boolean;
  /** Ref callback to attach to the zoomable container */
  containerRef: (node: HTMLElement | null) => void;
}

/**
 * Hook for adding zoom functionality to charts.
 *
 * Zoom gestures:
 * - **Desktop**: Ctrl + scroll wheel (matches Google Maps, Figma convention)
 * - **Mobile/Tablet**: Pinch-to-zoom (2+ finger touch)
 *
 * Designed to NOT interfere with:
 * - Normal scrolling (without Ctrl)
 * - Click and double-click interactions
 * - Single-touch gestures
 *
 * @example
 * ```tsx
 * const { zoomLevel, resetZoom, containerRef } = useChartZoom({
 *   minScale: 0.5,
 *   maxScale: 3.0,
 * });
 *
 * // Apply zoomLevel to your chart's layout parameters
 * const scaledSpacing = baseSpacing * zoomLevel;
 *
 * return (
 *   <div ref={containerRef}>
 *     <MyChart spacing={scaledSpacing} />
 *   </div>
 * );
 * ```
 */
export function useChartZoom(options: UseChartZoomOptions = {}): UseChartZoomResult {
  const {
    minScale = 0.5,
    maxScale = 3.0,
    wheelEnabled = true,
    pinchEnabled = true,
    zoomStep = 0.25,
    onZoomChange,
  } = options;

  const [zoomLevel, setZoomLevel] = useState(1.0);
  const [containerNode, setContainerNode] = useState<HTMLElement | null>(null);
  const zoomBehaviorRef = useRef<ZoomBehavior<HTMLElement, unknown> | null>(null);

  // Clamp zoom level to valid range
  const clampZoom = useCallback(
    (level: number) => Math.min(maxScale, Math.max(minScale, level)),
    [minScale, maxScale]
  );

  // Update zoom level and notify
  const updateZoomLevel = useCallback(
    (newLevel: number) => {
      const clamped = clampZoom(newLevel);
      setZoomLevel(clamped);
      onZoomChange?.(clamped);
    },
    [clampZoom, onZoomChange]
  );

  // Container ref callback - uses state so effect re-runs when container changes
  const containerRef = useCallback((node: HTMLElement | null) => {
    setContainerNode(node);
  }, []);

  // Set up d3-zoom behavior
  useEffect(() => {
    if (!containerNode) return;

    const zoomBehavior = zoom<HTMLElement, unknown>()
      .scaleExtent([minScale, maxScale])
      .filter((event: D3ZoomEvent<HTMLElement, unknown>['sourceEvent']) => {
        // Only respond to:
        // 1. Ctrl + wheel (desktop convention for zoom, like Google Maps/Figma)
        // 2. Multi-touch pinch gestures (mobile/tablet)
        // This preserves click, double-click, single-touch, and normal scrolling

        if (event.type === 'wheel') {
          const wheelEvent = event as WheelEvent;
          // Require Ctrl key for wheel zoom (standard desktop convention)
          return wheelEnabled && (wheelEvent.ctrlKey || wheelEvent.metaKey);
        }

        // For touch events, only respond to 2+ finger gestures (pinch)
        if (event.type === 'touchstart' || event.type === 'touchmove') {
          const touchEvent = event as TouchEvent;
          return pinchEnabled && touchEvent.touches.length >= 2;
        }

        // Block all other events (click, dblclick, mousedown, etc.)
        return false;
      })
      .on('zoom', (event: D3ZoomEvent<HTMLElement, unknown>) => {
        // We only track scale - we don't apply transforms to the container
        // The chart will re-render with scaled parameters
        updateZoomLevel(event.transform.k);
      });

    zoomBehaviorRef.current = zoomBehavior;

    const selection = select(containerNode);

    // Apply zoom behavior
    selection.call(zoomBehavior);

    // Explicitly disable double-click zoom (belt and suspenders with filter)
    selection.on('dblclick.zoom', null);

    // Prevent browser's default Ctrl+wheel zoom when over the chart
    const preventBrowserZoom = (event: WheelEvent) => {
      if (wheelEnabled && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
      }
    };
    containerNode.addEventListener('wheel', preventBrowserZoom, { passive: false });

    // Set initial transform to match current zoom level
    selection.call(zoomBehavior.transform, zoomIdentity.scale(zoomLevel));

    return () => {
      // Clean up zoom behavior and event listeners
      selection.on('.zoom', null);
      containerNode.removeEventListener('wheel', preventBrowserZoom);
      zoomBehaviorRef.current = null;
    };
  }, [containerNode, minScale, maxScale, wheelEnabled, pinchEnabled, updateZoomLevel]);

  // Sync zoom behavior transform when zoomLevel changes programmatically
  useEffect(() => {
    const zoomBehavior = zoomBehaviorRef.current;
    if (!containerNode || !zoomBehavior) return;

    // Update the zoom transform to match the current zoom level
    // This ensures programmatic changes (resetZoom, zoomIn, zoomOut) are reflected
    select(containerNode).call(zoomBehavior.transform, zoomIdentity.scale(zoomLevel));
  }, [containerNode, zoomLevel]);

  // Zoom control functions
  const resetZoom = useCallback(() => {
    updateZoomLevel(1.0);
  }, [updateZoomLevel]);

  const zoomIn = useCallback(() => {
    updateZoomLevel(zoomLevel + zoomStep);
  }, [zoomLevel, zoomStep, updateZoomLevel]);

  const zoomOut = useCallback(() => {
    updateZoomLevel(zoomLevel - zoomStep);
  }, [zoomLevel, zoomStep, updateZoomLevel]);

  // Computed state
  const canZoomIn = zoomLevel < maxScale;
  const canZoomOut = zoomLevel > minScale;
  const isDefaultZoom = Math.abs(zoomLevel - 1.0) < 0.01;

  return {
    zoomLevel,
    resetZoom,
    zoomIn,
    zoomOut,
    canZoomIn,
    canZoomOut,
    isDefaultZoom,
    containerRef,
  };
}
