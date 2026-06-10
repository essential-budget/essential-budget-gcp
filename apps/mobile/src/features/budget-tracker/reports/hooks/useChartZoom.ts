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
 * Hook for adding zoom functionality to charts with scroll containers.
 */
export function useChartZoom(
  options: UseChartZoomOptions = {},
): UseChartZoomResult {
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
  const zoomBehaviorRef = useRef<ZoomBehavior<HTMLElement, unknown> | null>(
    null,
  );
  const zoomLevelRef = useRef(1.0);
  const isUpdatingRef = useRef(false);

  // Keep zoom level ref in sync with state
  useEffect(() => {
    zoomLevelRef.current = zoomLevel;
  }, [zoomLevel]);

  // Clamp zoom level to valid range
  const clampZoom = useCallback(
    (level: number) => Math.min(maxScale, Math.max(minScale, level)),
    [minScale, maxScale],
  );

  // Container ref callback
  const containerRef = useCallback((node: HTMLElement | null) => {
    setContainerNode(node);
  }, []);

  // Set up d3-zoom behavior
  useEffect(() => {
    if (!containerNode) return;

    const zoomBehavior = zoom<HTMLElement, unknown>()
      .scaleExtent([minScale, maxScale])
      .filter((event: D3ZoomEvent<HTMLElement, unknown>['sourceEvent']) => {
        if (event.type === 'wheel') {
          const wheelEvent = event as WheelEvent;
          return wheelEnabled && (wheelEvent.ctrlKey || wheelEvent.metaKey);
        }

        if (event.type === 'touchstart' || event.type === 'touchmove') {
          const touchEvent = event as TouchEvent;
          return pinchEnabled && touchEvent.touches.length >= 2;
        }

        return false;
      })
      .on('zoom', (event: D3ZoomEvent<HTMLElement, unknown>) => {
        if (isUpdatingRef.current) return;

        const newScale = clampZoom(event.transform.k);
        const oldScale = zoomLevelRef.current;
        const sourceEvent = event.sourceEvent;

        if (Math.abs(newScale - oldScale) < 0.001) return;

        // Get cursor/touch position relative to container viewport
        let cursorX = 0;
        let cursorY = 0;

        if (sourceEvent instanceof WheelEvent) {
          const rect = containerNode.getBoundingClientRect();
          cursorX = sourceEvent.clientX - rect.left;
          cursorY = sourceEvent.clientY - rect.top;
        } else if (
          sourceEvent instanceof TouchEvent &&
          sourceEvent.touches.length >= 2
        ) {
          const rect = containerNode.getBoundingClientRect();
          const touch1 = sourceEvent.touches[0];
          const touch2 = sourceEvent.touches[1];
          cursorX = (touch1.clientX + touch2.clientX) / 2 - rect.left;
          cursorY = (touch1.clientY + touch2.clientY) / 2 - rect.top;
        }

        // Calculate new scroll position to keep the zoom point stable
        const ratio = newScale / oldScale;
        const newScrollLeft = Math.round(
          (containerNode.scrollLeft + cursorX) * ratio - cursorX,
        );
        const newScrollTop = Math.round(
          (containerNode.scrollTop + cursorY) * ratio - cursorY,
        );

        // Update zoom level
        zoomLevelRef.current = newScale;
        setZoomLevel(newScale);

        // Apply scroll position after a microtask to let React update the DOM
        queueMicrotask(() => {
          containerNode.scrollLeft = Math.max(0, newScrollLeft);
          containerNode.scrollTop = Math.max(0, newScrollTop);
        });

        // Reset D3's internal transform to only have scale (no translate)
        isUpdatingRef.current = true;
        select(containerNode).call(
          zoomBehavior.transform,
          zoomIdentity.scale(newScale),
        );
        isUpdatingRef.current = false;

        onZoomChange?.(newScale);
      });

    zoomBehaviorRef.current = zoomBehavior;

    const selection = select(containerNode);
    selection.call(zoomBehavior);
    selection.on('dblclick.zoom', null);

    const preventBrowserZoom = (event: WheelEvent) => {
      if (wheelEnabled && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
      }
    };
    containerNode.addEventListener('wheel', preventBrowserZoom, {
      passive: false,
    });

    selection.call(
      zoomBehavior.transform,
      zoomIdentity.scale(zoomLevelRef.current),
    );

    return () => {
      selection.on('.zoom', null);
      containerNode.removeEventListener('wheel', preventBrowserZoom);
      zoomBehaviorRef.current = null;
    };
  }, [
    containerNode,
    minScale,
    maxScale,
    wheelEnabled,
    pinchEnabled,
    clampZoom,
    onZoomChange,
  ]);

  const resetZoom = useCallback(() => {
    const zoomBehavior = zoomBehaviorRef.current;
    if (!containerNode || !zoomBehavior) {
      setZoomLevel(1.0);
      zoomLevelRef.current = 1.0;
      return;
    }

    containerNode.scrollLeft = 0;
    containerNode.scrollTop = 0;

    setZoomLevel(1.0);
    zoomLevelRef.current = 1.0;
    select(containerNode).call(zoomBehavior.transform, zoomIdentity);
  }, [containerNode]);

  const zoomIn = useCallback(() => {
    const zoomBehavior = zoomBehaviorRef.current;
    if (!containerNode || !zoomBehavior) return;

    const oldScale = zoomLevelRef.current;
    const newScale = clampZoom(oldScale + zoomStep);
    if (newScale === oldScale) return;

    const rect = containerNode.getBoundingClientRect();
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;

    const ratio = newScale / oldScale;
    const newScrollLeft = Math.round(
      (containerNode.scrollLeft + centerX) * ratio - centerX,
    );
    const newScrollTop = Math.round(
      (containerNode.scrollTop + centerY) * ratio - centerY,
    );

    zoomLevelRef.current = newScale;
    setZoomLevel(newScale);

    queueMicrotask(() => {
      containerNode.scrollLeft = Math.max(0, newScrollLeft);
      containerNode.scrollTop = Math.max(0, newScrollTop);
    });

    select(containerNode).call(
      zoomBehavior.transform,
      zoomIdentity.scale(newScale),
    );
  }, [containerNode, zoomStep, clampZoom]);

  const zoomOut = useCallback(() => {
    const zoomBehavior = zoomBehaviorRef.current;
    if (!containerNode || !zoomBehavior) return;

    const oldScale = zoomLevelRef.current;
    const newScale = clampZoom(oldScale - zoomStep);
    if (newScale === oldScale) return;

    const rect = containerNode.getBoundingClientRect();
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;

    const ratio = newScale / oldScale;
    const newScrollLeft = Math.round(
      (containerNode.scrollLeft + centerX) * ratio - centerX,
    );
    const newScrollTop = Math.round(
      (containerNode.scrollTop + centerY) * ratio - centerY,
    );

    zoomLevelRef.current = newScale;
    setZoomLevel(newScale);

    queueMicrotask(() => {
      containerNode.scrollLeft = Math.max(0, newScrollLeft);
      containerNode.scrollTop = Math.max(0, newScrollTop);
    });

    select(containerNode).call(
      zoomBehavior.transform,
      zoomIdentity.scale(newScale),
    );
  }, [containerNode, zoomStep, clampZoom]);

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
