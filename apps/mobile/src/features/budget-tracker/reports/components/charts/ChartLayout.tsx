import React, {
  useRef,
  useState,
  useEffect,
  useCallback,
  ReactNode,
} from 'react';
import { IonSpinner } from '@ionic/react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useFontSize } from '@/core/hooks/useFontSize';
import { StorageUtils } from '@/core/utils/StorageUtils';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import { analyticsOutline } from 'ionicons/icons';
import './ChartLayout.scss';

interface ChartLayoutProps {
  /** Header content rendered at top of legend area */
  legendHeader?: ReactNode;
  /** Chart visualization mode selector buttons (optional) */
  modeSelector?: ReactNode;
  /** Settings button/icon to show on right side of toolbar (optional) */
  settingsButton?: ReactNode;
  /** Chart SVG element */
  chart: (dimensions: { width: number; height: number }) => ReactNode;
  /** Legend/summary sidebar content */
  legend: ReactNode;
  /** Loading state */
  isLoading?: boolean;
  /** Loading state message (displayed below spinner) */
  loadingMessage?: string | null;
  /** Empty state flag */
  isEmpty?: boolean;
  /** Empty state heading (defaults to "Nothing to show yet") */
  emptyTitle?: string;
  /** Empty state message */
  emptyMessage?: ReactNode;
  /** Additional styles for the chart wrapper div */
  chartStyle?: React.CSSProperties;
}

/**
 * Reusable chart layout component that handles:
 * - Responsive resizing with ResizeObserver
 * - Mobile vs desktop layouts (legend below on mobile, beside on desktop)
 * - Resizable legend panel with drag splitter
 * - Loading and empty states
 */
const ChartLayout: React.FC<ChartLayoutProps> = ({
  legendHeader,
  modeSelector,
  settingsButton,
  chart,
  legend,
  isLoading = false,
  loadingMessage,
  isEmpty = false,
  emptyTitle,
  emptyMessage,
  chartStyle,
}) => {
  const { isMobile } = useApp();

  const { fontSize } = useFontSize();
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  // TEMPORARY: Disable fade-in animation to diagnose slide-down issue
  const [readyToAnimate, _setReadyToAnimate] = useState(true);
  const [isLandscape, setIsLandscape] = useState(
    typeof window !== 'undefined'
      ? window.innerWidth > window.innerHeight
      : false,
  );

  // Desktop: horizontal split (legend width)
  const [legendWidth, setLegendWidth] = useState(25 * 16); // 25em = 400px at default font size
  // Mobile: vertical split (legend height)
  const [legendHeight, setLegendHeight] = useState(200);

  const [isDragging, setIsDragging] = useState(false);
  const [isHovering, setIsHovering] = useState(false);
  const isDraggingRef = useRef(false); // Ref for use in ResizeObserver callback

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
    };
    loadLegendDimensions();
  }, []);

  // TEMPORARILY DISABLED - investigating slide-down issue
  // Reset animation state when loading starts (so fade-in plays after loading completes)
  // useEffect(() => {
  //   if (isLoading) {
  //     setReadyToAnimate(false);
  //     setDimensions({ width: 0, height: 0 });
  //   }
  // }, [isLoading]);

  // Delay fade-in animation until layout has settled
  // useEffect(() => {
  //   if (dimensions.width > 0 && dimensions.height > 0 && !readyToAnimate) {
  //     const timer = requestAnimationFrame(() => {
  //       setReadyToAnimate(true);
  //     });
  //     return () => cancelAnimationFrame(timer);
  //   }
  // }, [dimensions.width, dimensions.height, readyToAnimate]);

  // Handle container resize and orientation changes
  // NOTE: isLoading is in dependencies so ResizeObserver re-attaches when loading completes.
  // Without this, the observer would never attach if the component mounts while loading
  // (because containerRef.current would be null - only the spinner is rendered).
  useEffect(() => {
    const updateDimensions = () => {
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
  }, [isLoading]);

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

  // Mobile: minimum visual height for legend (slides off-screen when closing)
  const MIN_LEGEND_HEIGHT = 100;
  const legendOffsetY =
    legendHeight < MIN_LEGEND_HEIGHT ? MIN_LEGEND_HEIGHT - legendHeight : 0;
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
        // Legend is on left side: dragging right (toward chart) increases width
        const deltaX = e.clientX - dragStartX.current;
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
            position: 'relative',
            flex: '1 1 auto',
            minHeight: '200px',
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              transform: 'translate(-50%, -50%)',
              textAlign: 'center',
            }}
          >
            <IonSpinner
              name="lines-sharp-small"
              style={{ transform: 'scale(2)' }}
            />
            {loadingMessage && (
              <p
                style={{
                  marginTop: '16px',
                  color: 'var(--ion-color-medium)',
                  fontSize: '0.875rem',
                }}
              >
                {loadingMessage}
              </p>
            )}
          </div>
        </div>
      ) : (
        <div
          // TEMPORARILY DISABLED - investigating slide-down issue
          // className={readyToAnimate ? 'animate-fade-in' : undefined}
          style={{
            display: 'flex',
            flexDirection: isMobile ? 'column' : 'row',
            flex: '1 1 auto',
            minHeight: 0,
            overflow: 'hidden',
            position: 'relative',
            opacity: readyToAnimate ? undefined : 0,
          }}
        >
          {/* Desktop: Legend (left side) */}
          {!isMobile && (
            <div
              className="legend"
              style={{
                width: legendWidth,
                flexShrink: 0,
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                backgroundColor:
                  'var(--eb-theme-surface, var(--ion-background-color))',
                pointerEvents: isDragging ? 'none' : undefined,
              }}
            >
              {legendWidth > 0 && (
                <div
                  className="legend-content"
                  style={{
                    minWidth: '20em',
                    display: 'flex',
                    flexDirection: 'column',
                    flex: '1 1 auto',
                    minHeight: 0,
                  }}
                >
                  {/* Legend Header */}
                  {legendHeader && (
                    <div style={{ flexShrink: 0, padding: '8px 16px 0 16px' }}>
                      {legendHeader}
                    </div>
                  )}
                  {/* Legend Content */}
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      flex: '1 1 auto',
                      minHeight: 0,
                    }}
                  >
                    <div
                      data-testid="chart-legend-scroll"
                      style={{
                        overflowY: 'auto',
                        overflowX: 'hidden',
                        flex: '1 1 auto',
                        minHeight: 0,
                        WebkitOverflowScrolling: 'touch',
                        paddingLeft: '16px',
                        paddingRight: '8px',
                      }}
                      onTouchMove={(e) => e.stopPropagation()}
                    >
                      {legend}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Desktop: Splitter */}
          {!isMobile && (
            <div
              style={{
                width: '16px',
                flexShrink: 0,
                cursor: 'col-resize',
                backgroundColor:
                  isHovering || isDragging
                    ? 'var(--eb-theme-primary, var(--ion-color-primary))'
                    : 'var(--eb-theme-border, var(--ion-border-color, rgba(128, 128, 128, 0.3)))',
                transition: isDragging ? 'none' : 'background-color 0.2s ease',
                userSelect: 'none',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
              }}
              onMouseDown={handleMouseDown}
              onMouseEnter={() => setIsHovering(true)}
              onMouseLeave={() => setIsHovering(false)}
              onDoubleClick={() =>
                setLegendWidth(
                  legendOpen ? 0 : Math.round(27.5 * 16 * fontSize),
                )
              }
            >
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  style={{
                    width: '4px',
                    height: '4px',
                    borderRadius: '50%',
                    backgroundColor:
                      isHovering || isDragging
                        ? 'var(--eb-theme-primary-contrast, var(--ion-color-primary-contrast))'
                        : 'var(--eb-theme-text-muted, rgba(var(--ion-color-medium-rgb), 0.5))',
                  }}
                />
              ))}
            </div>
          )}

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
              // Mobile: account for absolutely positioned legend + splitter
              marginBottom: isMobile
                ? legendOpen
                  ? `${legendHeight + 16}px`
                  : '16px'
                : undefined,
            }}
          >
            <div
              style={{
                position: 'relative',
                width: '100%',
                flex: '1 1 auto',
                minHeight: 0,
                overflow: 'hidden',
                pointerEvents: isDragging ? 'none' : undefined,
                userSelect: 'none',
                WebkitUserSelect: 'none',
                WebkitTouchCallout: 'none',
                ...chartStyle,
              }}
            >
              {dimensions.width > 0 &&
                dimensions.height > 0 &&
                chart(dimensions)}
              {isEmpty && (
                <div
                  data-testid="chart-empty-state"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    // Top-aligned with standard padding, like every other
                    // in-chart note: a centered, edge-to-edge message reads
                    // as a rendering glitch on phone widths.
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'flex-start',
                    padding: '16px',
                    zIndex: 5,
                  }}
                >
                  <EmptyListMessage
                    inline
                    delay={0}
                    listName="Data"
                    title={emptyTitle ?? 'Nothing to show yet'}
                    description={emptyMessage ?? 'No data to display'}
                    showToolbarTip={false}
                    icon={analyticsOutline}
                    testId="chart-empty-message"
                  />
                </div>
              )}
            </div>
          </div>
          {/* Mobile: Vertical Split Pane Divider */}
          {isMobile && (
            <div
              style={{
                position: 'absolute',
                bottom: `${legendHeight}px`,
                left: 0,
                right: 0,
                height: '16px',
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
                        ? 'var(--eb-theme-primary-contrast, var(--ion-color-primary-contrast))'
                        : 'var(--eb-theme-text-muted, rgba(var(--ion-color-medium-rgb), 0.5))',
                  }}
                />
              ))}
            </div>
          )}

          {/* Mobile Legend */}
          {isMobile && (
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
                paddingTop: '4px',
                paddingLeft: dimensions.width < 768 ? '8px' : '16px',
                paddingRight: dimensions.width < 768 ? '8px' : '16px',
                pointerEvents: isDragging ? 'none' : undefined, // Disable hover during splitter drag
              }}
            >
              {/* Legend Header (chart title, info popover) */}
              {legendHeader && (
                <div style={{ flexShrink: 0 }}>{legendHeader}</div>
              )}
              {/* Legend Container */}
              <div
                ref={legendScrollRef}
                data-testid="chart-legend-scroll"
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
