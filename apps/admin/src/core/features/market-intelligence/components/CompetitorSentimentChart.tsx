/**
 * Competitor Sentiment Chart Component
 *
 * Displays competitor mentions with sentiment analysis using a combination chart.
 * Shows both mention frequency (bars) and average sentiment (line).
 */

import React, { useCallback } from 'react';
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import { IonBadge } from '@ionic/react';

interface CompetitorData {
  name: string;
  mentions: number;
  avgSentiment: number;
  sourceIds: string[];
  exampleContexts?: string[];
}

interface CompetitorSentimentChartProps {
  data: CompetitorData[];
  onCompetitorClick?: (data: CompetitorData) => void;
}

// Sentiment color scale (1-5)
const getSentimentColor = (sentiment: number): string => {
  if (sentiment >= 4) return '#00B894'; // Positive - Green
  if (sentiment >= 3) return '#74B9FF'; // Neutral - Blue
  if (sentiment >= 2) return '#FDCB6E'; // Mixed - Yellow
  return '#FF6B6B'; // Negative - Red
};

// Bar colors for mention frequency
const BAR_COLORS = [
  '#6C5CE7', // Purple
  '#00B894', // Green
  '#74B9FF', // Blue
  '#FDCB6E', // Yellow
  '#FF6B6B', // Red
  '#A29BFE', // Light Purple
  '#55EFC4', // Light Green
  '#81ECEC', // Cyan
  '#FD79A8', // Pink
  '#636E72', // Gray
];

// Custom tooltip component
interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: CompetitorData }>;
}

const CustomTooltip: React.FC<CustomTooltipProps> = ({ active, payload }) => {
  if (active && payload && payload[0]) {
    const data = payload[0].payload as CompetitorData;
    const sentimentLabel = data.avgSentiment >= 4 ? 'Positive' :
                          data.avgSentiment >= 3 ? 'Neutral' :
                          data.avgSentiment >= 2 ? 'Mixed' : 'Negative';

    return (
      <div className="chart-tooltip">
        <p className="tooltip-label">{data.name}</p>
        <div className="tooltip-stats">
          <p><strong>{data.mentions}</strong> mentions</p>
          <p>
            Sentiment: <strong>{data.avgSentiment.toFixed(1)}/5</strong>
            <IonBadge
              color={sentimentLabel.toLowerCase() as 'positive' | 'neutral' | 'mixed' | 'negative'}
              style={{ marginLeft: '8px' }}
            >
              {sentimentLabel}
            </IonBadge>
          </p>
        </div>
        {data.exampleContexts && data.exampleContexts[0] && (
          <p className="tooltip-context">
            &quot;{data.exampleContexts[0].substring(0, 100)}...&quot;
          </p>
        )}
        <p className="tooltip-hint">Click to view all mentions →</p>
      </div>
    );
  }
  return null;
};

// Custom dot for sentiment line
interface CustomDotProps {
  cx?: number;
  cy?: number;
  payload?: CompetitorData;
}

const CustomDot: React.FC<CustomDotProps> = ({ cx = 0, cy = 0, payload }) => {
  if (!payload) return null;
  const color = getSentimentColor(payload.avgSentiment);
  return (
    <circle
      cx={cx}
      cy={cy}
      r={6}
      fill={color}
      stroke="#fff"
      strokeWidth={2}
    />
  );
};

const CompetitorSentimentChart: React.FC<CompetitorSentimentChartProps> = ({ data, onCompetitorClick }) => {
  // Sort by mentions and limit to top 10
  const chartData = [...data]
    .sort((a, b) => b.mentions - a.mentions)
    .slice(0, 10);

  const handleClick = useCallback((data: CompetitorData) => {
    if (onCompetitorClick && data) {
      onCompetitorClick(data);
    }
  }, [onCompetitorClick]);

  if (!chartData.length) {
    return (
      <div className="chart-empty-state">
        <p>No competitor data available for the selected time range.</p>
      </div>
    );
  }

  // Calculate max values for scaling
  const maxMentions = Math.max(...chartData.map(d => d.mentions));

  return (
    <div className="competitor-sentiment-chart">
      <ResponsiveContainer width="100%" height={350}>
        <ComposedChart
          data={chartData}
          margin={{ top: 20, right: 30, left: 20, bottom: 60 }}
          onClick={(e) => {
            const chartEvent = e as { activePayload?: Array<{ payload: CompetitorData }> };
            if (chartEvent?.activePayload?.[0]?.payload) {
              handleClick(chartEvent.activePayload[0].payload);
            }
          }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
          <XAxis
            dataKey="name"
            angle={-45}
            textAnchor="end"
            height={80}
            style={{ fontSize: 12 }}
          />
          <YAxis
            yAxisId="mentions"
            label={{
              value: 'Mentions',
              angle: -90,
              position: 'insideLeft',
              style: { fill: '#666' },
            }}
            domain={[0, maxMentions * 1.2]}
          />
          <YAxis
            yAxisId="sentiment"
            orientation="right"
            label={{
              value: 'Sentiment (1-5)',
              angle: 90,
              position: 'insideRight',
              style: { fill: '#666' },
            }}
            domain={[1, 5]}
            ticks={[1, 2, 3, 4, 5]}
          />
          <Tooltip
            content={<CustomTooltip />}
            cursor={{ fill: 'rgba(0, 0, 0, 0.05)' }}
          />
          <Legend
            verticalAlign="top"
            height={36}
          />
          <Bar
            yAxisId="mentions"
            dataKey="mentions"
            name="Mention Count"
            radius={[8, 8, 0, 0]}
            cursor="pointer"
            animationDuration={800}
          >
            {chartData.map((_entry, index) => (
              <Cell key={`cell-${index}`} fill={BAR_COLORS[index % BAR_COLORS.length]} />
            ))}
          </Bar>
          <Line
            yAxisId="sentiment"
            type="monotone"
            dataKey="avgSentiment"
            name="Avg Sentiment"
            stroke="#FF6B6B"
            strokeWidth={3}
            dot={<CustomDot />}
            activeDot={{ r: 8 }}
            animationDuration={800}
          />
        </ComposedChart>
      </ResponsiveContainer>

      {/* Sentiment Summary */}
      <div className="chart-summary">
        <h4>Sentiment Overview</h4>
        <div className="sentiment-badges">
          {chartData.slice(0, 5).map((item) => {
            const sentimentLabel = item.avgSentiment >= 4 ? 'positive' :
                                  item.avgSentiment >= 3 ? 'medium' :
                                  item.avgSentiment >= 2 ? 'warning' : 'danger';
            return (
              <div
                key={item.name}
                className="competitor-badge"
                onClick={() => onCompetitorClick?.(item)}
              >
                <span className="competitor-name">{item.name}</span>
                <IonBadge color={sentimentLabel as 'positive' | 'medium' | 'warning' | 'danger'}>
                  {item.avgSentiment.toFixed(1)}/5
                </IonBadge>
                <span className="mention-count">({item.mentions})</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default CompetitorSentimentChart;