/**
 * CommunityChartFrame tests (Plan 2.5 correction): the shared decider routes
 * loading -> ChartLayout spinner, a gated state -> the card-free recruiting body
 * (not a chart), and eligible -> ChartLayout with the chart + selectors.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { CommunityDashboard } from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock(
  '@/features/budget-tracker/reports/components/charts/ChartLayout',
  () => ({
    default: ({ isLoading, modeSelector, legend, chart }: any) =>
      isLoading ? (
        <div data-testid="cl-loading" />
      ) : (
        <div data-testid="chart-layout">
          <div data-testid="cl-mode">{modeSelector}</div>
          <div data-testid="cl-legend">{legend}</div>
          <div data-testid="cl-chart">{chart({ width: 100, height: 100 })}</div>
        </div>
      ),
  }),
);
vi.mock('./CommunityGateBody', () => ({
  default: ({ state }: any) => <div data-testid={`gate-body-${state}`} />,
}));

import CommunityChartFrame from './CommunityChartFrame';

const dash = (): CommunityDashboard => ({
  access: { sharing: true, hasRecentReceipt: true, eligible: true },
  area: null,
  level: 'P',
  availableLevels: ['N', 'P'],
  areaProgressPercent: null,
  comparisons: [],
  summary: null,
});

describe('CommunityChartFrame', () => {
  it('loading -> ChartLayout spinner (no chart, no gate body)', () => {
    render(
      <CommunityChartFrame
        gate="loading"
        dashboard={null}
        legend={null}
        chart={() => <svg data-testid="the-svg" />}
      />,
    );
    expect(screen.getByTestId('cl-loading')).toBeTruthy();
    expect(screen.queryByTestId('the-svg')).toBeNull();
  });

  it('gated -> the recruiting body, not a chart', () => {
    render(
      <CommunityChartFrame
        gate="optin"
        dashboard={dash()}
        legend={null}
        chart={() => <svg data-testid="the-svg" />}
      />,
    );
    expect(screen.getByTestId('community-chart-gated')).toBeTruthy();
    expect(screen.getByTestId('gate-body-optin')).toBeTruthy();
    expect(screen.queryByTestId('the-svg')).toBeNull();
  });

  it('eligible -> ChartLayout with the chart + legend', () => {
    render(
      <CommunityChartFrame
        gate="eligible"
        dashboard={dash()}
        legend={<div data-testid="my-legend" />}
        chart={() => <svg data-testid="the-svg" />}
      />,
    );
    expect(screen.getByTestId('chart-layout')).toBeTruthy();
    expect(screen.getByTestId('the-svg')).toBeTruthy();
    expect(screen.getByTestId('my-legend')).toBeTruthy();
  });
});
