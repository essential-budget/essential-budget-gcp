import React, { useRef, useState, useEffect, ReactNode } from 'react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useFontSize } from '@/core/hooks/useFontSize';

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
  }, [isMobile, fontSize]);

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
            gap: '20px',
            alignItems: 'stretch',
            flex: '1 1 auto',
            minHeight: 0,
            overflow: isMobile ? 'visible' : 'hidden',
          }}
        >
          {/* Chart Container */}
          <div
            style={{
              flex: isMobile ? '0 0 calc(60vh - 180px)' : '1 1 auto',
              minWidth: 0,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
            }}
          >
            {/* Mode Selector (if provided) */}
            {modeSelector && (
              <div
                style={{
                  display: 'flex',
                  gap: '8px',
                  marginBottom: '12px',
                  justifyContent: 'flex-start',
                  flexWrap: 'wrap',
                }}
              >
                {modeSelector}
              </div>
            )}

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

          {/* Sidebar: Legend */}
          <div
            style={{
              width: isMobile ? '100%' : '300px',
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
        </div>
      )}
    </div>
  );
};

export default ChartLayout;
