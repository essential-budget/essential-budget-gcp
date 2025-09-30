/**
 * Feature Requests Chart Component
 *
 * Interactive horizontal bar chart displaying most requested features.
 * Click on bars to see who requested and in what context.
 */

import React, { useCallback } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import { IonChip } from '@ionic/react';

interface FeatureRequestData {
  request: string;
  frequency: number;
  mentionedBy: string[];
  sourceIds: string[];
}

interface FeatureRequestsChartProps {
  data: FeatureRequestData[];
  onBarClick?: (data: FeatureRequestData) => void;
}

const COLORS = [
  '#45B7D1', // Blue
  '#96CEB4', // Light Green
  '#FFEAA7', // Light Yellow
  '#74B9FF', // Light Blue
  '#A29BFE', // Purple
  '#FD79A8', // Pink
  '#FDCB6E', // Gold
  '#6C5CE7', // Deep Purple
  '#00B894', // Teal
  '#00CEC9', // Cyan
];

// Custom tooltip component
interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: FeatureRequestData }>;
}

const CustomTooltip: React.FC<CustomTooltipProps> = ({ active, payload }) => {
  if (active && payload && payload[0]) {
    const data = payload[0].payload as FeatureRequestData;
    return (
      <div className="chart-tooltip">
        <p className="tooltip-label">{data.request}</p>
        <p className="tooltip-value">
          <strong>{data.frequency}</strong> requests
        </p>
        <p className="tooltip-info">
          by {data.mentionedBy.length} unique users
        </p>
        <p className="tooltip-hint">Click to view details →</p>
      </div>
    );
  }
  return null;
};

// Custom Y-axis tick to handle long feature names
interface CustomYAxisTickProps {
  x?: number;
  y?: number;
  payload?: {
    value: string;
  };
}

const CustomYAxisTick: React.FC<CustomYAxisTickProps> = ({ x = 0, y = 0, payload }) => {
  const maxLength = 30;
  const text = payload?.value && payload.value.length > maxLength
    ? `${payload.value.substring(0, maxLength)}...`
    : payload?.value || '';

  return (
    <text
      x={x}
      y={y}
      dy={4}
      textAnchor="end"
      fill="#666"
      fontSize={11}
    >
      {text}
    </text>
  );
};

const FeatureRequestsChart: React.FC<FeatureRequestsChartProps> = ({ data, onBarClick }) => {
  // Sort data by frequency and limit to top 10
  const chartData = [...data]
    .sort((a, b) => b.frequency - a.frequency)
    .slice(0, 10)
    .reverse(); // Reverse for horizontal layout (highest at top)

  const handleClick = useCallback((data: FeatureRequestData) => {
    if (onBarClick && data) {
      onBarClick(data);
    }
  }, [onBarClick]);

  if (!chartData.length) {
    return (
      <div className="chart-empty-state">
        <p>No feature requests data available for the selected time range.</p>
      </div>
    );
  }

  // Calculate max value for domain
  const maxValue = Math.max(...chartData.map(d => d.frequency));

  return (
    <div className="feature-requests-chart">
      <ResponsiveContainer width="100%" height={350}>
        <BarChart
          layout="horizontal"
          data={chartData}
          margin={{ top: 20, right: 30, left: 150, bottom: 20 }}
          onClick={(e) => {
            const chartEvent = e as { activePayload?: Array<{ payload: FeatureRequestData }> };
            if (chartEvent?.activePayload?.[0]?.payload) {
              handleClick(chartEvent.activePayload[0].payload);
            }
          }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
          <XAxis
            type="number"
            domain={[0, maxValue * 1.1]}
            label={{
              value: 'Number of Requests',
              position: 'insideBottom',
              offset: -10,
              style: { fill: '#666' },
            }}
          />
          <YAxis
            type="category"
            dataKey="request"
            tick={<CustomYAxisTick />}
            width={140}
          />
          <Tooltip
            content={<CustomTooltip />}
            cursor={{ fill: 'rgba(0, 0, 0, 0.05)' }}
          />
          <Bar
            dataKey="frequency"
            radius={[0, 8, 8, 0]}
            cursor="pointer"
            animationDuration={800}
          >
            {chartData.map((_entry, index) => (
              <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>

      {/* Top requested features summary */}
      <div className="chart-summary">
        <h4>Most Requested Features</h4>
        <div className="feature-chips">
          {data.slice(0, 5).map((item, index) => (
            <IonChip
              key={item.request}
              color={index === 0 ? 'primary' : 'medium'}
              onClick={() => onBarClick?.(item)}
              className="clickable-chip"
            >
              {item.request.substring(0, 20)}... ({item.frequency})
            </IonChip>
          ))}
        </div>
      </div>
    </div>
  );
};

export default FeatureRequestsChart;