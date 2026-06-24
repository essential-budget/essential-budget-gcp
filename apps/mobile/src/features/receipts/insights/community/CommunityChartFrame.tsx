/**
 * Shared host for the community charts (Plan 2.5 correction). Decides between
 * three states so every chart behaves the same:
 *  - loading        -> ChartLayout's spinner
 *  - gated          -> the card-free recruiting / opt-in body (not a chart)
 *  - eligible       -> ChartLayout with the chart's geo selector (modeSelector),
 *                      legend, and SVG, plus an empty state when the selected
 *                      level has nothing to draw.
 *
 * Each chart owns its own data hooks (geo, product, series) and passes the
 * resolved gate + nodes here; this component is purely presentational so the
 * D3 + the gate UX never drift between charts.
 */

import React, { type ReactNode } from 'react';
import ChartLayout from '@/features/budget-tracker/reports/components/charts/ChartLayout';
import type { CommunityDashboard } from '@my-eb-app/shared/schemas/budget-tracker';
import CommunityGateBody from './CommunityGateBody';
import type { CommunityGateState } from './communityGate';
import './community-charts.scss';

interface CommunityChartFrameProps {
  gate: CommunityGateState;
  dashboard: CommunityDashboard | null;
  legendHeader?: ReactNode;
  legend: ReactNode;
  chart: (dimensions: { width: number; height: number }) => ReactNode;
  isEmpty?: boolean;
  emptyMessage?: ReactNode;
}

const CommunityChartFrame: React.FC<CommunityChartFrameProps> = ({
  gate,
  dashboard,
  legendHeader,
  legend,
  chart,
  isEmpty = false,
  emptyMessage,
}) => {
  if (gate === 'loading') {
    return <ChartLayout isLoading legend={null} chart={() => null} />;
  }

  if (gate !== 'eligible') {
    return (
      <div
        className="community-chart-gated"
        data-testid="community-chart-gated"
      >
        {legendHeader}
        <CommunityGateBody state={gate} dashboard={dashboard} />
      </div>
    );
  }

  return (
    <ChartLayout
      legendHeader={legendHeader}
      legend={legend}
      chart={chart}
      isEmpty={isEmpty}
      emptyMessage={emptyMessage}
    />
  );
};

export default CommunityChartFrame;
