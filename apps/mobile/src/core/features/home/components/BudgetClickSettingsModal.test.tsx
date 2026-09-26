/**
 * Budget Click Destination chart labels (R014, D-125): the two Cash Flow
 * reports are listed under the same names the Select Report picker and the
 * report title use, so the three places cannot drift apart.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { chartTypes } from '@/features/budget-tracker/reports/constants/chartTypes';

vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: { saveBudgetClickDestination: vi.fn() },
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen, title }: any) =>
    isOpen ? (
      <div>
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
}));
vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonList: Pass,
    IonListHeader: Pass,
    IonRadioGroup: Pass,
    IonItem: Pass,
    IonLabel: ({ children }: any) => <span>{children}</span>,
    IonRadio: () => null,
  };
});

import BudgetClickSettingsModal from './BudgetClickSettingsModal';

function registryName(id: string): string | undefined {
  return chartTypes
    .flatMap((chart) => [chart, ...(chart.children ?? [])])
    .find((chart) => chart.id === id)?.name;
}

describe('BudgetClickSettingsModal chart labels', () => {
  it('lists the Cash Flow reports under their report names', () => {
    render(
      <BudgetClickSettingsModal
        isOpen
        onClose={vi.fn()}
        onDestinationChange={vi.fn()}
        currentDestination="chart:cashflow-bars"
      />,
    );

    expect(screen.getByText('Cash Flow Bar Chart')).toBeInTheDocument();
    expect(screen.getByText('Cash Flow Diagram')).toBeInTheDocument();
    expect(
      screen.getByText(registryName('cashflow-bars')!),
    ).toBeInTheDocument();
    expect(
      screen.getByText(registryName('cashflow-sankey')!),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Cash Flow - /)).toBeNull();
  });
});
