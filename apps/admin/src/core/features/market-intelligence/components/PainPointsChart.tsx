/**
 * Pain Points Chart Component
 *
 * Interactive bar chart displaying pain points with frequency.
 * Click on bars to drill down to source content.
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
import { IonBadge } from '@ionic/react';

interface PainPointData {
  point: string;
  frequency: number;
  sourceIds: string[];
}

interface PainPointsChartProps {
  data: PainPointData[];
  onBarClick?: (data: PainPointData) => void;
}

const COLORS = [
  '#FF6B6B', // Red
  '#FF9F40', // Orange
  '#FFD93D', // Yellow
  '#6BCF7F', // Green
  '#4ECDC4', // Teal
  '#45B7D1', // Blue
  '#96CEB4', // Light Green
  '#FFEAA7', // Light Yellow
  '#74B9FF', // Light Blue
  '#A29BFE', // Purple
];

// Custom tooltip component
interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: PainPointData }>;
}

const CustomTooltip: React.FC<CustomTooltipProps> = ({ active, payload }) => {
  if (active && payload && payload[0]) {
    const data = payload[0].payload as PainPointData;
    return (
      <div className="chart-tooltip">
        <p className="tooltip-label">{data.point}</p>
        <p className="tooltip-value">
          <strong>{data.frequency}</strong> mentions
        </p>
        <p className="tooltip-hint">Click to view sources →</p>
      </div>
    );
  }
  return null;
};

// Custom label to truncate long text
interface CustomizedAxisTickProps {
  x?: number;
  y?: number;
  payload?: {
    value: string;
  };
}

const CustomizedAxisTick: React.FC<CustomizedAxisTickProps> = ({ x = 0, y = 0, payload }) => {
  const maxLength = 15;
  const text = payload?.value && payload.value.length > maxLength
    ? `${payload.value.substring(0, maxLength)}...`
    : payload?.value || '';

  return (
    <g transform={`translate(${x},${y})`}>
      <text
        x={0}
        y={0}
        dy={16}
        textAnchor="end"
        fill="#666"
        transform="rotate(-35)"
        fontSize={12}
      >
        {text}
      </text>
    </g>
  );
};

const PainPointsChart: React.FC<PainPointsChartProps> = ({ data, onBarClick }) => {
  // Sort data by frequency and limit to top 10
  const chartData = [...data]
    .sort((a, b) => b.frequency - a.frequency)
    .slice(0, 10);

  const handleClick = useCallback((data: PainPointData) => {
    if (onBarClick && data) {
      onBarClick(data);
    }
  }, [onBarClick]);

  if (!chartData.length) {
    return (
      <div className="chart-empty-state">
        <p>No pain points data available for the selected time range.</p>
      </div>
    );
  }

  return (
    <div className="pain-points-chart">
      <ResponsiveContainer width="100%" height={300}>
        <BarChart
          data={chartData}
          margin={{ top: 20, right: 30, left: 20, bottom: 80 }}
          onClick={(e) => {
            const chartEvent = e as { activePayload?: Array<{ payload: PainPointData }> };
            if (chartEvent?.activePayload?.[0]?.payload) {
              handleClick(chartEvent.activePayload[0].payload);
            }
          }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
          <XAxis
            dataKey="point"
            tick={<CustomizedAxisTick />}
            height={80}
          />
          <YAxis
            label={{
              value: 'Frequency',
              angle: -90,
              position: 'insideLeft',
              style: { fill: '#666' },
            }}
          />
          <Tooltip
            content={<CustomTooltip />}
            cursor={{ fill: 'rgba(0, 0, 0, 0.05)' }}
          />
          <Bar
            dataKey="frequency"
            radius={[8, 8, 0, 0]}
            cursor="pointer"
            animationDuration={800}
          >
            {chartData.map((_entry, index) => (
              <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>

      {/* Legend showing top 3 pain points */}
      <div className="chart-legend">
        {chartData.slice(0, 3).map((item, index) => (
          <div key={item.point} className="legend-item">
            <IonBadge
              color={index === 0 ? 'danger' : index === 1 ? 'warning' : 'medium'}
            >
              #{index + 1}
            </IonBadge>
            <span className="legend-text">
              {item.point} ({item.frequency} mentions)
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default PainPointsChart;