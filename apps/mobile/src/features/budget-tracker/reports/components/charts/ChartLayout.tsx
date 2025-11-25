import React, { useRef, useState, useEffect, ReactNode } from 'react';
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
  chart: (containerRef: React.RefObject<HTMLDivElement | null>, dimensions: { width: number; height: number }) => ReactNode;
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
}) => {
  const { isMobile } = useApp();
  const { fontSize } = useFontSize();
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [isLandscape, setIsLandscape] = useState(
    typeof window !== 'undefined' ? window.innerWidth > window.innerHeight : false
  );

  // Desktop: horizontal split (legend width)
  const [legendWidth, setLegendWidth] = useState(300);
  // Mobile: vertical split (legend height)
  const [legendHeight, setLegendHeight] = useState(200);
  // Track if saved dimensions have been loaded from storage
  const [legendDimensionsLoaded, setLegendDimensionsLoaded] = useState(false);

  const [isDragging, setIsDragging] = useState(false);
  const [isHovering, setIsHovering] = useState(false);
  const dragStartX = useRef(0);
  const dragStartY = useRef(0);
  const dragStartWidth = useRef(0);
  const dragStartHeight = useRef(0);

  // Derived state: legend is "open" when size is above threshold
  const legendOpen = isMobile ? legendHeight > 50 : legendWidth > 50;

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
      if (!containerRef.current) return;
      const { width, height } = containerRef.current.getBoundingClientRect();
      if (width > 0 && height > 0) {
        setDimensions({ width, height });
      }
    };

    const updateOrientation = () => {
      setIsLandscape(window.innerWidth > window.innerHeight);
    };

    updateDimensions();
    updateOrientation();

    const resizeObserver = new ResizeObserver(() => {
      requestAnimationFrame(updateDimensions);
      updateOrientation();
    });

    if (containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    window.addEventListener('resize', updateOrientation);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', updateOrientation);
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
        await StorageUtils.set('chartLayout.legendHeight', String(legendHeight));
      }
    };
    saveLegendHeight();
  }, [legendHeight]);

  // Track if current drag is vertical (mobile) or horizontal (desktop)
  const isDraggingVerticalRef = useRef(false);

  // Handle mouse drag for resizing (desktop - horizontal)
  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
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
  const handleTouchStart = (e: React.TouchEvent) => {
    setIsDragging(true);
    isDraggingVerticalRef.current = true;
    dragStartY.current = e.touches[0].clientY;
    dragStartHeight.current = legendHeight;
  };

  useEffect(() => {
    if (!isDragging) return;

    // Mouse move - check direction based on context
    const handleMouseMove = (e: MouseEvent) => {
      if (isDraggingVerticalRef.current) {
        const deltaY = dragStartY.current - e.clientY;
        const newHeight = Math.max(0, Math.min(600, dragStartHeight.current + deltaY));
        setLegendHeight(newHeight);
      } else {
        const deltaX = dragStartX.current - e.clientX;
        const newWidth = Math.max(0, Math.min(600, dragStartWidth.current + deltaX));
        setLegendWidth(newWidth);
      }
    };

    // Touch move - always vertical
    const handleTouchMove = (e: TouchEvent) => {
      const deltaY = dragStartY.current - e.touches[0].clientY;
      const newHeight = Math.max(0, Math.min(600, dragStartHeight.current + deltaY));
      setLegendHeight(newHeight);
    };

    const handleEnd = () => {
      setIsDragging(false);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleEnd);
    document.addEventListener('touchmove', handleTouchMove, { passive: true });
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
            border: '1px solid var(--ion-color-light)',
            borderRadius: '8px',
            backgroundColor: 'var(--ion-color-light-tint)',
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
              marginBottom: '8px',
            }}
          >
            {/* Chart */}
            <div
              style={{
                position: 'relative',
                width: '100%',
                flex: '1 1 auto',
                minHeight: 0,
              }}
            >
              {chart(containerRef, dimensions)}
            </div>
          </div>

          {/* Split Pane Divider (Desktop only) */}
          {!isMobile && legendDimensionsLoaded && (
            <div
              style={{
                position: 'relative',
                width: '8px',
                flexShrink: 0,
                cursor: legendOpen ? 'col-resize' : 'ew-resize',
                backgroundColor: isHovering || isDragging
                  ? 'var(--ion-color-primary)'
                  : 'var(--ion-color-light)',
                transition: isDragging ? 'none' : 'background-color 0.2s ease',
                userSelect: 'none',
              }}
              onMouseDown={handleMouseDown}
              onMouseEnter={() => setIsHovering(true)}
              onMouseLeave={() => setIsHovering(false)}
            >
              {/* Toggle Arrow Button */}
              <button
                style={{
                  position: 'absolute',
                  bottom: '0',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  width: '24px',
                  height: '24px',
                  borderRadius: '50%',
                  border: '1px solid var(--ion-color-medium)',
                  backgroundColor: 'var(--ion-background-color)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 0,
                  zIndex: 10,
                  pointerEvents: 'auto',
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setLegendWidth(legendOpen ? 0 : 300);
                }}
                aria-label={legendOpen ? 'Hide legend' : 'Show legend'}
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  fill="none"
                  style={{
                    transform: legendOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: 'transform 0.2s ease',
                  }}
                >
                  <path
                    d="M3 4.5L6 7.5L9 4.5"
                    stroke="var(--ion-color-medium)"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    transform="rotate(90 6 6)"
                  />
                </svg>
              </button>
            </div>
          )}

          {/* Sidebar: Legend - always render on desktop, hide with width */}
          {!isMobile && legendDimensionsLoaded && (
            <div
              style={{
                width: `${legendWidth}px`,
                flex: 'none',
                display: legendWidth === 0 ? 'none' : 'flex',
                flexDirection: 'column',
                gap: '20px',
                flexShrink: 0,
                paddingLeft: '12px',
                overflow: 'hidden',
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
                position: isLandscape ? 'absolute' : 'relative',
                bottom: isLandscape ? `${legendHeight}px` : undefined,
                left: isLandscape ? 0 : undefined,
                right: isLandscape ? 0 : undefined,
                height: '8px',
                width: '100%',
                flexShrink: 0,
                cursor: legendOpen ? 'row-resize' : 'ns-resize',
                backgroundColor: isHovering || isDragging
                  ? 'var(--ion-color-primary)'
                  : 'var(--ion-color-light)',
                transition: isDragging ? 'none' : 'background-color 0.2s ease',
                userSelect: 'none',
                touchAction: 'none',
                marginTop: isLandscape ? undefined : 'auto', // Push to bottom when legend is collapsed (portrait only)
                zIndex: isLandscape ? 20 : undefined,
              }}
              onMouseDown={handleMouseDown}
              onTouchStart={handleTouchStart}
              onMouseEnter={() => setIsHovering(true)}
              onMouseLeave={() => setIsHovering(false)}
            >
              {/* Toggle Arrow Button */}
              <button
                style={{
                  position: 'absolute',
                  right: '16px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: '24px',
                  height: '24px',
                  borderRadius: '50%',
                  border: '1px solid var(--ion-color-medium)',
                  backgroundColor: 'var(--ion-background-color)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 0,
                  zIndex: 10,
                  pointerEvents: 'auto',
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setLegendHeight(legendOpen ? 0 : 200);
                }}
                aria-label={legendOpen ? 'Hide legend' : 'Show legend'}
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  fill="none"
                  style={{
                    transform: legendOpen ? 'rotate(0deg)' : 'rotate(180deg)',
                    transition: 'transform 0.2s ease',
                  }}
                >
                  <path
                    d="M3 4.5L6 7.5L9 4.5"
                    stroke="var(--ion-color-medium)"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>
          )}

          {/* Mobile Legend */}
          {isMobile && legendDimensionsLoaded && (
            <div
              style={{
                position: isLandscape ? 'absolute' : 'relative',
                bottom: isLandscape ? 0 : undefined,
                left: isLandscape ? 0 : undefined,
                right: isLandscape ? 0 : undefined,
                width: '100%',
                height: `${legendHeight}px`,
                flex: 'none',
                display: legendHeight === 0 ? 'none' : 'flex',
                flexDirection: 'column',
                flexShrink: 0,
                overflow: 'hidden',
                marginTop: isLandscape ? undefined : '12px',
                zIndex: isLandscape ? 10 : undefined,
                backgroundColor: isLandscape ? 'var(--ion-background-color)' : undefined,
                borderTop: isLandscape ? '1px solid var(--ion-color-light)' : undefined,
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
          )}
        </div>
      )}
    </div>
  );
};

export default ChartLayout;
