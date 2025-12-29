import React, {
  useRef,
  useState,
  useEffect,
  useCallback,
  ReactNode,
} from 'react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useFontSize } from '@/core/hooks/useFontSize';
import { StorageUtils } from '@/core/utils/StorageUtils';

interface ChartLayoutProps {
  /** Title of the chart (optional - page may already have title) */
  title?: string;
  /** Optional subtitle/date range text */
  subtitle?: string;
  /** Chart visualization mode selector buttons (optional) */
  modeSelector?: ReactNode;
  /** Settings button/icon to show on right side of toolbar (optional) */
  settingsButton?: ReactNode;
  /** Chart SVG element */
  chart: (
    containerRef: React.RefObject<HTMLDivElement | null>,
    dimensions: { width: number; height: number },
  ) => ReactNode;
  /** Legend/summary sidebar content */
  legend: ReactNode;
  /** Loading state */
  isLoading?: boolean;
  /** Loading message */
  loadingMessage?: ReactNode;
  /** Empty state flag */
  isEmpty?: boolean;
  /** Empty state message */
  emptyMessage?: ReactNode;
  /** Additional styles for the chart wrapper div */
  chartStyle?: React.CSSProperties;
}

/**
 * Reusable chart layout component that handles:
 * - Consistent title, subtitle, options, chart, and legend layout
 * - Responsive resizing with ResizeObserver
 * - Mobile vs desktop layouts
 * - Loading and empty states
 */
const ChartLayout: React.FC<ChartLayoutProps> = ({
  title,
  subtitle,
  modeSelector,
  settingsButton,
  chart,
  legend,
  isLoading = false,
  loadingMessage,
  isEmpty = false,
  emptyMessage,
  chartStyle,
}) => {
  const { isMobile } = useApp();

  useFontSize(); // Subscribe to font size changes for re-render
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [isLandscape, setIsLandscape] = useState(
    typeof window !== 'undefined'
      ? window.innerWidth > window.innerHeight
      : false,
  );

  // Desktop: horizontal split (legend width)
  const [legendWidth, setLegendWidth] = useState(300);
  // Mobile: vertical split (legend height)
  const [legendHeight, setLegendHeight] = useState(200);
  // Track if saved dimensions have been loaded from storage
  const [legendDimensionsLoaded, setLegendDimensionsLoaded] = useState(false);

  const [isDragging, setIsDragging] = useState(false);
  const [isHovering, setIsHovering] = useState(false);
  const isDraggingRef = useRef(false); // Ref for use in ResizeObserver callback

  // Cache the last rendered chart content to avoid re-rendering during splitter drag
  const lastChartContentRef = useRef<ReactNode>(null);
  const dragStartX = useRef(0);
  const dragStartY = useRef(0);
  const dragStartWidth = useRef(0);
  const dragStartHeight = useRef(0);

  // Derived state: legend is "open" when it has any visibility
  const legendOpen = isMobile ? legendHeight > 0 : legendWidth > 0;

  // Track previous isMobile to detect breakpoint changes
  const prevIsMobileRef = useRef(isMobile);

  // Sync collapsed state when switching between mobile and desktop
  useEffect(() => {
    if (prevIsMobileRef.current !== isMobile) {
      // Switching from desktop to mobile
      if (isMobile && legendWidth <= 50) {
        setLegendHeight(0);
      }
      // Switching from mobile to desktop
      if (!isMobile && legendHeight <= 50) {
        setLegendWidth(0);
      }
      prevIsMobileRef.current = isMobile;
    }
  }, [isMobile, legendWidth, legendHeight]);

  // Load saved legend dimensions from Capacitor Preferences
  useEffect(() => {
    const loadLegendDimensions = async () => {
      const savedWidth = await StorageUtils.get('chartLayout.legendWidth');
      if (savedWidth !== null) {
        const width = parseInt(savedWidth, 10);
        if (!isNaN(width) && width >= 0 && width <= 600) {
          setLegendWidth(width);
        }
      }
      const savedHeight = await StorageUtils.get('chartLayout.legendHeight');
      if (savedHeight !== null) {
        const height = parseInt(savedHeight, 10);
        if (!isNaN(height) && height >= 0 && height <= 600) {
          setLegendHeight(height);
        }
      }
      setLegendDimensionsLoaded(true);
    };
    loadLegendDimensions();
  }, []);

  // Handle container resize and orientation changes
  useEffect(() => {
    const updateDimensions = () => {
      // Skip dimension updates while dragging to prevent chart re-renders
      if (isDraggingRef.current) return;
      if (!containerRef.current) return;
      const { width, height } = containerRef.current.getBoundingClientRect();
      if (width > 0 && height > 0) {
        setDimensions({ width, height });
      }
    };

    const updateOrientation = () => {
      setIsLandscape(window.innerWidth > window.innerHeight);
    };

    // Cap legend height at 50% of container when window resizes (so splitter remains reachable)
    // Only called on window resize, NOT during user dragging
    const capLegendHeight = () => {
      if (!containerRef.current) return;
      const containerHeight =
        containerRef.current.parentElement?.getBoundingClientRect().height ||
        window.innerHeight;
      const maxHeight = Math.floor(containerHeight * 0.5);
      setLegendHeight((currentHeight) => {
        // Only cap if legend is open (height > 50) and exceeds max
        if (currentHeight > 50 && currentHeight > maxHeight) {
          return maxHeight;
        }
        return currentHeight;
      });
    };

    updateDimensions();
    updateOrientation();

    const resizeObserver = new ResizeObserver(() => {
      requestAnimationFrame(updateDimensions);
      updateOrientation();
      // Don't cap here - only on window resize
    });

    if (containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    // Only cap legend height on actual window resize (e.g., orientation change)
    const handleWindowResize = () => {
      updateOrientation();
      capLegendHeight();
    };

    // Debounce window resize handler
    let rafId: number;
    const debouncedWindowResize = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(handleWindowResize);
    };

    window.addEventListener('resize', debouncedWindowResize);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      window.removeEventListener('resize', debouncedWindowResize);
    };
  }, []);

  // Save legend dimensions to Capacitor Preferences
  useEffect(() => {
    const saveLegendWidth = async () => {
      if (legendWidth >= 0 && legendWidth <= 600) {
        await StorageUtils.set('chartLayout.legendWidth', String(legendWidth));
      }
    };
    saveLegendWidth();
  }, [legendWidth]);

  useEffect(() => {
    const saveLegendHeight = async () => {
      if (legendHeight >= 0 && legendHeight <= 600) {
        await StorageUtils.set(
          'chartLayout.legendHeight',
          String(legendHeight),
        );
      }
    };
    saveLegendHeight();
  }, [legendHeight]);

  // Track if current drag is vertical (mobile) or horizontal (desktop)
  const isDraggingVerticalRef = useRef(false);

  // Track last tap time for double-tap detection on mobile splitter
  const lastTapTimeRef = useRef(0);

  // Mobile legend scroll container - use callback ref for manual touch handling
  const [legendScrollNode, setLegendScrollNode] =
    useState<HTMLDivElement | null>(null);
  const legendScrollRef = useCallback((node: HTMLDivElement | null) => {
    if (node) {
      setLegendScrollNode(node);
    }
  }, []);

  // Manual touch scroll handling for mobile legend (same pattern as charts)
  useEffect(() => {
    if (!legendScrollNode) return;

    let touchStartY = 0;
    let scrollStartY = 0;

    const handleTouchStart = (e: TouchEvent) => {
      touchStartY = e.touches[0].clientY;
      scrollStartY = legendScrollNode.scrollTop;
    };

    const handleTouchMove = (e: TouchEvent) => {
      const touchY = e.touches[0].clientY;
      const deltaY = touchStartY - touchY;
      legendScrollNode.scrollTop = scrollStartY + deltaY;

      // Prevent default to stop page scroll, but only if we can scroll
      if (e.cancelable) {
        e.preventDefault();
      }
    };

    legendScrollNode.addEventListener('touchstart', handleTouchStart, {
      passive: true,
    });
    legendScrollNode.addEventListener('touchmove', handleTouchMove, {
      passive: false,
    });

    return () => {
      legendScrollNode.removeEventListener('touchstart', handleTouchStart);
      legendScrollNode.removeEventListener('touchmove', handleTouchMove);
    };
  }, [legendScrollNode]);

  // Handle mouse drag for resizing (desktop - horizontal)
  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
    isDraggingRef.current = true;
    if (isMobile) {
      isDraggingVerticalRef.current = true;
      dragStartY.current = e.clientY;
      dragStartHeight.current = legendHeight;
    } else {
      isDraggingVerticalRef.current = false;
      dragStartX.current = e.clientX;
      dragStartWidth.current = legendWidth;
    }
  };

  // Handle touch drag for resizing (mobile - vertical)
  // Also detects double-tap to toggle legend
  const handleTouchStart = (e: React.TouchEvent) => {
    const now = Date.now();
    const timeSinceLastTap = now - lastTapTimeRef.current;

    // Double-tap detected (within 300ms)
    if (timeSinceLastTap < 300 && timeSinceLastTap > 0) {
      // Toggle legend
      if (legendOpen) {
        setLegendHeight(0);
      } else {
        const containerHeight = containerRef.current?.parentElement
          ? containerRef.current.parentElement.getBoundingClientRect().height
          : 400;
        const targetHeight = isLandscape
          ? containerHeight - 16
          : Math.floor(containerHeight * 0.4);
        setLegendHeight(targetHeight);
      }
      lastTapTimeRef.current = 0; // Reset to prevent triple-tap
      return; // Don't start dragging
    }

    lastTapTimeRef.current = now;
    setIsDragging(true);
    isDraggingRef.current = true;
    isDraggingVerticalRef.current = true;
    dragStartY.current = e.touches[0].clientY;
    dragStartHeight.current = legendHeight;
  };

  // Minimum dimensions for legend (visual size stays at minimum, but slides off-screen)
  const MIN_LEGEND_WIDTH = 150;
  const MIN_LEGEND_HEIGHT = 100;

  // Calculate how much the legend should slide off-screen
  // When legendWidth < MIN_LEGEND_WIDTH, the legend slides right (off-screen)
  const legendOffsetX =
    legendWidth < MIN_LEGEND_WIDTH ? MIN_LEGEND_WIDTH - legendWidth : 0;
  const legendOffsetY =
    legendHeight < MIN_LEGEND_HEIGHT ? MIN_LEGEND_HEIGHT - legendHeight : 0;

  // Visual width/height is clamped to minimum (but legend slides off-screen)
  const visualLegendWidth = Math.max(MIN_LEGEND_WIDTH, legendWidth);
  const visualLegendHeight = Math.max(MIN_LEGEND_HEIGHT, legendHeight);

  useEffect(() => {
    if (!isDragging) return;

    // Get container dimensions for max bounds (keep slider visible)
    const getMaxHeight = () => {
      if (!containerRef.current?.parentElement) return 600;
      // Leave just 16px so slider stays visible at top
      return (
        containerRef.current.parentElement.getBoundingClientRect().height - 16
      );
    };

    const getMaxWidth = () => {
      if (!containerRef.current?.parentElement) return 600;
      // Leave at least 100px for chart visibility
      return (
        containerRef.current.parentElement.getBoundingClientRect().width - 100
      );
    };

    // Mouse move - check direction based on context
    // Updates start position on each move to eliminate dead zones at bounds
    const handleMouseMove = (e: MouseEvent) => {
      if (isDraggingVerticalRef.current) {
        const deltaY = dragStartY.current - e.clientY;
        const maxHeight = getMaxHeight();
        const newHeight = Math.max(
          0,
          Math.min(maxHeight, dragStartHeight.current + deltaY),
        );
        // Update start position for next frame to avoid dead zones at bounds
        dragStartY.current = e.clientY;
        dragStartHeight.current = newHeight;
        setLegendHeight(newHeight);
      } else {
        const deltaX = dragStartX.current - e.clientX;
        const maxWidth = getMaxWidth();
        const newWidth = Math.max(
          0,
          Math.min(maxWidth, dragStartWidth.current + deltaX),
        );
        // Update start position for next frame to avoid dead zones at bounds
        dragStartX.current = e.clientX;
        dragStartWidth.current = newWidth;
        setLegendWidth(newWidth);
      }
    };

    // Touch move - always vertical
    // Updates start position on each move to eliminate dead zones at bounds
    const handleTouchMove = (e: TouchEvent) => {
      // Prevent scrolling while dragging splitter
      if (e.cancelable) {
        e.preventDefault();
      }
      const deltaY = dragStartY.current - e.touches[0].clientY;
      const maxHeight = getMaxHeight();
      const newHeight = Math.max(
        0,
        Math.min(maxHeight, dragStartHeight.current + deltaY),
      );
      // Update start position for next frame to avoid dead zones at bounds
      dragStartY.current = e.touches[0].clientY;
      dragStartHeight.current = newHeight;
      setLegendHeight(newHeight);
    };

    const handleEnd = () => {
      setIsDragging(false);
      isDraggingRef.current = false;
      // Schedule dimension update for next frame after isDraggingRef is cleared
      // This allows ResizeObserver logic to run and update dimensions smoothly
      requestAnimationFrame(() => {
        if (containerRef.current) {
          const { width, height } =
            containerRef.current.getBoundingClientRect();
          if (width > 0 && height > 0) {
            setDimensions((prev) => {
              if (prev.width !== width || prev.height !== height) {
                return { width, height };
              }
              return prev;
            });
          }
        }
      });
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleEnd);
    document.addEventListener('touchmove', handleTouchMove, { passive: false });
    document.addEventListener('touchend', handleEnd);

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleEnd);
      document.removeEventListener('touchmove', handleTouchMove);
      document.removeEventListener('touchend', handleEnd);
    };
  }, [isDragging]);

  return (
    <div
      style={{
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        flex: '1 1 auto',
        minHeight: 0,
      }}
    >
      {/* Header (only if title or subtitle provided, hidden on mobile) */}
      {(title || subtitle) && !isMobile && (
        <div
          style={{
            marginBottom: '20px',
            flexShrink: 0,
          }}
        >
          {title && (
            <h2
              style={{
                fontSize: '24px',
                fontWeight: '700',
                margin: '0 0 8px 0',
                color: 'var(--ion-text-color)',
              }}
            >
              {title}
            </h2>
          )}
          {subtitle && (
            <p
              style={{
                fontSize: '14px',
                color: 'var(--ion-color-medium)',
                margin: 0,
              }}
            >
              {subtitle}
            </p>
          )}
        </div>
      )}

      {/* Mode Selector and Settings (if provided) */}
      {(modeSelector || settingsButton) && (
        <div
          style={{
            marginBottom: '16px',
            flexShrink: 0,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div>{modeSelector}</div>
          <div>{settingsButton}</div>
        </div>
      )}

      {/* Content */}
      {isLoading ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '200px',
            color: 'var(--ion-color-medium)',
          }}
        >
          {loadingMessage || 'Loading...'}
        </div>
      ) : isEmpty ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '200px',
            color: 'var(--ion-color-medium)',
            border: '1px solid var(--eb-theme-border, var(--ion-color-light))',
            borderRadius: '8px',
            backgroundColor:
              'var(--eb-theme-surface-alt, var(--ion-color-light-tint))',
          }}
        >
          {emptyMessage || 'No data to display'}
        </div>
      ) : (
        <div
          style={{
            display: 'flex',
            flexDirection: isMobile && !isLandscape ? 'column' : 'row',
            gap: '0',
            alignItems: 'stretch',
            flex: '1 1 auto',
            minHeight: 0,
            overflow: 'visible',
            position: 'relative', // For absolute positioning of legend in landscape
          }}
        >
          {/* Chart Container */}
          <div
            ref={containerRef}
            style={{
              flex: '1 1 auto',
              minWidth: 0,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              // Account for absolutely positioned legend + splitter on desktop
              marginRight:
                !isMobile && legendDimensionsLoaded
                  ? `${legendWidth + 8}px` // legend width + splitter (8)
                  : undefined,
              // Account for absolutely positioned legend + splitter on mobile
              marginBottom:
                isMobile && legendDimensionsLoaded
                  ? legendOpen
                    ? `${legendHeight + 8}px`
                    : '8px' // legend + splitter when open, just splitter when closed
                  : undefined,
            }}
          >
            {/* Chart */}
            <div
              style={{
                position: 'relative',
                width: '100%',
                flex: '1 1 auto',
                minHeight: 0,
                pointerEvents: isDragging ? 'none' : undefined, // Disable interactions during splitter drag
                ...chartStyle,
              }}
            >
              {(() => {
                // During splitter drag, use cached content to prevent re-renders
                if (isDragging && lastChartContentRef.current) {
                  return lastChartContentRef.current;
                }
                // Otherwise render and cache
                lastChartContentRef.current = chart(containerRef, dimensions);
                return lastChartContentRef.current;
              })()}
            </div>
          </div>

          {/* Split Pane Divider (Desktop only) */}
          {!isMobile && legendDimensionsLoaded && (
            <div
              style={{
                position: 'absolute',
                right: `${legendWidth}px`, // matches mobile behavior - reaches edge at 0
                top: '-56px', // Extend up to match legend
                bottom: 0,
                width: '8px',
                cursor: legendOpen ? 'col-resize' : 'ew-resize',
                backgroundColor:
                  isHovering || isDragging
                    ? 'var(--eb-theme-primary, var(--ion-color-primary))'
                    : 'var(--eb-theme-border, var(--ion-border-color, rgba(128, 128, 128, 0.3)))',
                transition: isDragging ? 'none' : 'background-color 0.2s ease',
                userSelect: 'none',
                zIndex: 20,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
              }}
              onMouseDown={handleMouseDown}
              onMouseEnter={() => setIsHovering(true)}
              onMouseLeave={() => setIsHovering(false)}
              onDoubleClick={() => setLegendWidth(legendOpen ? 0 : 300)}
            >
              {/* Grip dots */}
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  style={{
                    width: '4px',
                    height: '4px',
                    borderRadius: '50%',
                    backgroundColor:
                      isHovering || isDragging
                        ? 'var(--eb-theme-primary-contrast, rgba(255,255,255,0.9))'
                        : 'var(--eb-theme-text-muted, rgba(128, 128, 128, 0.5))',
                  }}
                />
              ))}
            </div>
          )}

          {/* Sidebar: Legend - always render on desktop, hide with width */}
          {!isMobile && legendDimensionsLoaded && (
            <div
              className="legend"
              style={{
                position: 'absolute',
                right: -legendOffsetX - 24, // align with splitter, slides off-screen when closing
                top: '-56px', // Extend up into title area for full height
                bottom: 0,
                width: `${visualLegendWidth + 24}px`, // Visual width + left padding (8) + right padding (16)
                display: legendWidth === 0 ? 'none' : 'flex',
                flexDirection: 'column',
                gap: '20px',
                overflow: 'hidden',
                backgroundColor:
                  'var(--eb-theme-surface, var(--ion-background-color))',
                paddingTop: '16px', // Small top padding for content
                paddingLeft: '8px',
                paddingRight: '30px',
                zIndex: 10,
                pointerEvents: isDragging ? 'none' : undefined, // Disable hover during splitter drag
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  flex: 'auto',
                  minHeight: 0,
                }}
              >
                {/* Legend Container */}
                <div
                  style={{
                    overflowY: 'auto',
                    overflowX: 'hidden',
                    flex: '1 1 auto',
                    minHeight: 0,
                    WebkitOverflowScrolling: 'touch',
                  }}
                  onTouchMove={(e) => e.stopPropagation()}
                >
                  {legend}
                </div>
              </div>
            </div>
          )}
          {/* Mobile: Vertical Split Pane Divider */}
          {isMobile && legendDimensionsLoaded && (
            <div
              style={{
                position: 'absolute',
                bottom: `${legendHeight}px`,
                left: 0,
                right: 0,
                height: '8px',
                width: '100%',
                cursor: legendOpen ? 'row-resize' : 'ns-resize',
                backgroundColor:
                  isHovering || isDragging
                    ? 'var(--eb-theme-primary, var(--ion-color-primary))'
                    : 'var(--eb-theme-border, var(--ion-border-color, rgba(128, 128, 128, 0.3)))',
                transition: isDragging ? 'none' : 'background-color 0.2s ease',
                userSelect: 'none',
                touchAction: 'none',
                zIndex: 20,
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
              }}
              onMouseDown={handleMouseDown}
              onTouchStart={handleTouchStart}
              onMouseEnter={() => setIsHovering(true)}
              onMouseLeave={() => setIsHovering(false)}
              onDoubleClick={() => {
                if (legendOpen) {
                  setLegendHeight(0);
                } else {
                  const containerHeight = containerRef.current?.parentElement
                    ? containerRef.current.parentElement.getBoundingClientRect()
                        .height
                    : 400;
                  const targetHeight = isLandscape
                    ? containerHeight - 16
                    : Math.floor(containerHeight * 0.4);
                  setLegendHeight(targetHeight);
                }
              }}
            >
              {/* Grip dots */}
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  style={{
                    width: '4px',
                    height: '4px',
                    borderRadius: '50%',
                    backgroundColor:
                      isHovering || isDragging
                        ? 'var(--eb-theme-primary-contrast, rgba(255,255,255,0.9))'
                        : 'var(--eb-theme-text-muted, rgba(128, 128, 128, 0.5))',
                  }}
                />
              ))}
            </div>
          )}

          {/* Mobile Legend */}
          {isMobile && legendDimensionsLoaded && (
            <div
              style={{
                position: 'absolute',
                bottom: -legendOffsetY, // Slides off-screen when below minimum height
                left: 0,
                right: 0,
                height: `${visualLegendHeight}px`, // Visual height stays at minimum
                display: legendHeight === 0 ? 'none' : 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                zIndex: 10,
                backgroundColor:
                  'var(--eb-theme-surface, var(--ion-background-color))',
                paddingTop: '8px',
                paddingLeft: dimensions.width < 768 ? '8px' : '16px',
                paddingRight: dimensions.width < 768 ? '8px' : '16px',
                pointerEvents: isDragging ? 'none' : undefined, // Disable hover during splitter drag
              }}
            >
              {/* Legend Container */}
              <div
                ref={legendScrollRef}
                style={{
                  overflowY: 'auto',
                  overflowX: 'hidden',
                  flex: '1 1 auto',
                  minHeight: 0,
                  WebkitOverflowScrolling: 'touch',
                }}
              >
                {legend}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ChartLayout;
