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
  const [legendWidth, setLegendWidth] = useState(300);
  const [isDragging, setIsDragging] = useState(false);
  const [isHovering, setIsHovering] = useState(false);
  const dragStartX = useRef(0);
  const dragStartWidth = useRef(0);

  // Derived state: legend is "open" when width is above threshold
  const legendOpen = legendWidth > 50;

  // Load saved legend width from Capacitor Preferences
  useEffect(() => {
    const loadLegendWidth = async () => {
      const savedWidth = await StorageUtils.get('chartLayout.legendWidth');
      if (savedWidth !== null) {
        const width = parseInt(savedWidth, 10);
        if (!isNaN(width) && width >= 0 && width <= 600) {
          setLegendWidth(width);
        }
      }
    };
    loadLegendWidth();
  }, []);

  // Handle container resize
  useEffect(() => {
    const updateDimensions = () => {
      if (!containerRef.current) return;
      const { width, height } = containerRef.current.getBoundingClientRect();
      if (width > 0 && height > 0) {
        setDimensions({ width, height });
      }
    };

    updateDimensions();
    const resizeObserver = new ResizeObserver(() => {
      requestAnimationFrame(updateDimensions);
    });

    if (containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => resizeObserver.disconnect();
  }, []);

  // Save legend width to Capacitor Preferences
  useEffect(() => {
    const saveLegendWidth = async () => {
      if (legendWidth >= 0 && legendWidth <= 600) {
        await StorageUtils.set('chartLayout.legendWidth', String(legendWidth));
      }
    };
    saveLegendWidth();
  }, [legendWidth]);

  // Handle mouse drag for resizing
  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
    dragStartX.current = e.clientX;
    dragStartWidth.current = legendWidth;
  };

  useEffect(() => {
    if (!isDragging) return;

    const handleMouseMove = (e: MouseEvent) => {
      const deltaX = dragStartX.current - e.clientX;
      const newWidth = Math.max(0, Math.min(600, dragStartWidth.current + deltaX));
      setLegendWidth(newWidth);
    };

    const handleMouseUp = () => {
      setIsDragging(false);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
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
      {/* Header (only if title or subtitle provided) */}
      {(title || subtitle) && (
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

      {/* Mode Selector (if provided) */}
      {modeSelector && (
        <div
          style={{
            marginBottom: '16px',
            flexShrink: 0,
          }}
        >
          {modeSelector}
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
            flexDirection: isMobile ? 'column' : 'row',
            gap: isMobile ? '20px' : '0',
            alignItems: 'stretch',
            flex: '1 1 auto',
            minHeight: 0,
            overflow: 'visible',
            marginRight: isMobile ? '0' : '20px',
          }}
        >
          {/* Chart Container */}
          <div
            ref={containerRef}
            style={{
              flex: isMobile ? '0 0 calc(60vh - 180px)' : '1 1 auto',
              minWidth: 0,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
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
          {!isMobile && (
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
          {!isMobile && (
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
          {/* Mobile Legend */}
          {isMobile && (
            <div
              style={{
                width: '100%',
                flex: 'none',
                display: 'flex',
                flexDirection: 'column',
                gap: '20px',
                flexShrink: 0,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  flex: isMobile ? 'none' : 'auto',
                  minHeight: 0,
                  maxHeight: isMobile ? 'calc(40vh - 100px)' : undefined,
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
        </div>
      )}
    </div>
  );
};

export default ChartLayout;
