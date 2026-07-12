import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: vi
    .fn()
    .mockImplementation(() => ({ setCustomParameters: vi.fn() })),
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

vi.mock('./CompareBudgetResults', () => ({
  CompareBudgetResults: () => (
    <div data-testid="compare-budget-results">results</div>
  ),
}));
vi.mock('./TransactionInputPanel', () => ({
  TransactionInputPanel: () => <div data-testid="transaction-input-panel" />,
}));
vi.mock('@/core/components/HelpAccordion', () => ({
  HelpAccordion: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock('./ActionButtons', () => ({
  ActionButtons: () => <div data-testid="action-buttons" />,
}));

import { CompareBudgetTab } from './CompareBudgetTab';
import type { BudgetAnalysisResponse } from '@my-eb-app/shared';
import type {
  Flow,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';

const baseProps = {
  accounts: [] as Account[],
  categories: [] as Category[],
  flows: [] as Flow[],
  budgetId: 'budget-1',
  currency: 'USD',
  inputPanelProps: {} as any,
  step: 'input' as const,
  isInputReady: false,
  isSaveDisabled: false,
  effectiveUseIntegratedAI: true,
  onAnalyze: vi.fn(),
  onNext: vi.fn(),
  onBack: vi.fn(),
  onSubmit: vi.fn(),
  onClose: vi.fn(),
  onDismissUnchanged: vi.fn(),
};

describe('CompareBudgetTab error state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the error card with Try Again button when analysisError is set', () => {
    const onForceAnalysis = vi.fn();

    render(
      <CompareBudgetTab
        {...baseProps}
        analysis={null}
        analysisLoading={false}
        analysisError={new Error('Analysis produced invalid results')}
        dataUnchanged={false}
        onForceAnalysis={onForceAnalysis}
      />,
    );

    expect(screen.getByText('Unable to complete analysis')).toBeTruthy();
    expect(screen.getByText('Try Again')).toBeTruthy();
  });

  it('clicking Try Again invokes onForceAnalysis', () => {
    const onForceAnalysis = vi.fn();

    render(
      <CompareBudgetTab
        {...baseProps}
        analysis={null}
        analysisLoading={false}
        analysisError={new Error('boom')}
        dataUnchanged={false}
        onForceAnalysis={onForceAnalysis}
      />,
    );

    fireEvent.click(screen.getByText('Try Again'));
    expect(onForceAnalysis).toHaveBeenCalledTimes(1);
  });

  it('does not show the error card while analysis is loading', () => {
    render(
      <CompareBudgetTab
        {...baseProps}
        analysis={null}
        analysisLoading={true}
        analysisError={new Error('boom')}
        dataUnchanged={false}
        onForceAnalysis={vi.fn()}
      />,
    );

    expect(screen.queryByText('Unable to complete analysis')).toBeNull();
  });

  it('does not show the error card on a successful empty result', () => {
    // A 200 response with empty arrays is a legitimate "Budget Up to Date" — not an error.
    // The error card must only appear when analysisError is set (i.e., backend returned non-2xx).
    const emptyAnalysis: BudgetAnalysisResponse = {
      newFlows: [],
      updates: [],
      removals: [],
      summary: '',
    };

    render(
      <CompareBudgetTab
        {...baseProps}
        analysis={emptyAnalysis}
        analysisLoading={false}
        analysisError={null}
        dataUnchanged={false}
        onForceAnalysis={vi.fn()}
      />,
    );

    expect(screen.queryByText('Unable to complete analysis')).toBeNull();
    expect(screen.queryByText('Try Again')).toBeNull();
  });

  it('help copy explains results in Flow terms (Item -> Flow rename, slice 3.3)', () => {
    render(
      <CompareBudgetTab
        {...baseProps}
        analysis={null}
        analysisLoading={false}
        analysisError={null}
        dataUnchanged={false}
        onForceAnalysis={vi.fn()}
      />,
    );

    expect(screen.getByText('Inactive flows:')).toBeTruthy();
    expect(screen.getByText(/Budget flows you may no longer/)).toBeTruthy();
    expect(screen.getByText(/Flows where your actual/)).toBeTruthy();
    expect(screen.queryByText(/budget items/i)).toBeNull();
    expect(screen.queryByText('Inactive items:')).toBeNull();
  });
});
