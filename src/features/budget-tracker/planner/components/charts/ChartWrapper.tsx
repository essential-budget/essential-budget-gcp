import React, { useEffect, useState } from 'react';
import { ResponsiveContainer } from 'recharts';

interface ChartWrapperProps {
  children: React.ReactElement;
  height?: number | string;
  width?: string;
}

const ChartWrapper: React.FC<ChartWrapperProps> = ({
  children,
  height,
  width = '100%',
}) => {
  const [dynamicHeight, setDynamicHeight] = useState<number | string>(400);

  useEffect(() => {
    const calculateHeight = () => {
      // If a specific height is provided, use it
      if (height !== undefined) {
        setDynamicHeight(height);
        return;
      }

      // Calculate available height based on viewport
      const viewportHeight = window.innerHeight;
      const isMobile = window.innerWidth < 768;
      
      // Account for various UI elements
      // These are approximate values - adjust as needed
      const headerHeight = 60; // App header
      const chartHeaderHeight = 80; // Chart title, period selector, date navigator
      const summaryStatsHeight = 100; // Summary statistics box
      const legendHeight = 50; // Legend or bottom controls
      const paddingBuffer = 30; // Additional padding/margins
      const tabBarHeight = isMobile ? 50 : 0; // Mobile tab bar
      
      const reservedHeight = headerHeight + chartHeaderHeight + summaryStatsHeight + 
                            legendHeight + paddingBuffer + tabBarHeight;
      
      // Calculate available height for the chart
      let chartHeight = viewportHeight - reservedHeight;
      
      // Set min and max bounds
      if (isMobile) {
        chartHeight = Math.max(200, Math.min(chartHeight, 350));
      } else {
        chartHeight = Math.max(350, Math.min(chartHeight, 600));
      }
      
      setDynamicHeight(chartHeight);
    };

    calculateHeight();
    
    // Recalculate on window resize
    window.addEventListener('resize', calculateHeight);
    return () => window.removeEventListener('resize', calculateHeight);
  }, [height]);

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        minHeight: typeof dynamicHeight === 'number' ? `${dynamicHeight}px` : dynamicHeight,
        display: 'flex',
        flexDirection: 'column',
      }}
      className="chart-wrapper-no-focus"
    >
      <style>{`
        .chart-wrapper-no-focus svg:focus,
        .chart-wrapper-no-focus svg *:focus,
        .chart-wrapper-no-focus .recharts-wrapper:focus,
        .chart-wrapper-no-focus .recharts-wrapper *:focus,
        .chart-wrapper-no-focus .recharts-surface:focus {
          outline: none !important;
          box-shadow: none !important;
        }
      `}</style>
      <ResponsiveContainer width={width} height={dynamicHeight}>
        {children}
      </ResponsiveContainer>
    </div>
  );
};

export default ChartWrapper;
