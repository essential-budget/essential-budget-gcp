import React from 'react';
import { ResponsiveContainer } from 'recharts';

interface ChartWrapperProps {
  children: React.ReactElement;
  height?: number | string;
  width?: string;
}

const ChartWrapper: React.FC<ChartWrapperProps> = ({ 
  children, 
  height = 400,
  width = '100%' 
}) => {
  return (
    <div style={{ 
      width: '100%', 
      height: '100%',
      minHeight: typeof height === 'number' ? `${height}px` : height,
      display: 'flex',
      flexDirection: 'column'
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
      <ResponsiveContainer width={width} height={height}>
        {children}
      </ResponsiveContainer>
    </div>
  );
};

export default ChartWrapper;