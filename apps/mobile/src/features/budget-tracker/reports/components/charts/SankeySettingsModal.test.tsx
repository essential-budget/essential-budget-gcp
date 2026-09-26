/**
 * SankeySettingsModal display-level labels (flow-terminology slice 2.2): the
 * deepest income/expense depth toggles are labeled "Show flows" (the budget
 * parent renamed); category/subcategory labels and the persisted
 * `incomeItems`/`expenseItems` settings KEYS are unchanged.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@/core/components/EBToggle', () => ({
  EBToggle: ({ checked }: any) => (
    <input type="checkbox" readOnly checked={!!checked} />
  ),
}));
vi.mock('./ZoomControls', () => ({ ZoomControls: () => null }));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen, title }: any) =>
    isOpen ? (
      <div data-testid="modal-layout">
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
    IonItem: ({ children, onClick }: any) => (
      <div onClick={onClick}>{children}</div>
    ),
    IonLabel: Pass,
    IonRange: () => <input type="range" readOnly />,
  };
});

import { SankeySettingsModal, SANKEY_DEFAULTS } from './SankeySettingsModal';

function renderModal() {
  return render(
    <SankeySettingsModal
      isOpen
      onClose={vi.fn()}
      isMobile={false}
      accounts={[]}
      showInnerLabels={false}
      onShowInnerLabelsChange={vi.fn()}
      showAmountsInDiagram={false}
      onShowAmountsInDiagramChange={vi.fn()}
      showPercentagesInDiagram={false}
      onShowPercentagesInDiagramChange={vi.fn()}
      percentDecimals={0}
      onPercentDecimalsChange={vi.fn()}
      zoomLevel={1}
      canZoomIn
      canZoomOut
      isDefaultZoom
      onZoomIn={vi.fn()}
      onZoomOut={vi.fn()}
      onResetZoom={vi.fn()}
      nodePaddingEm={SANKEY_DEFAULTS.NODE_PADDING_EM}
      onNodePaddingEmChange={vi.fn()}
      nodeWidthEm={SANKEY_DEFAULTS.NODE_WIDTH_EM}
      onNodeWidthEmChange={vi.fn()}
      columnSpacingEm={SANKEY_DEFAULTS.COLUMN_SPACING_EM_DESKTOP}
      onColumnSpacingEmChange={vi.fn()}
      displayLevels={SANKEY_DEFAULTS.DISPLAY_LEVELS}
      onDisplayLevelsChange={vi.fn()}
      hiddenAccounts={[]}
      onHiddenAccountsChange={vi.fn()}
      showIndividualIncomeEvents={false}
      onShowIndividualIncomeEventsChange={vi.fn()}
      includeIncomeEventName={false}
      onIncludeIncomeEventNameChange={vi.fn()}
      showIndividualExpenseEvents={false}
      onShowIndividualExpenseEventsChange={vi.fn()}
      includeExpenseEventName={false}
      onIncludeExpenseEventNameChange={vi.fn()}
    />,
  );
}

describe('SankeySettingsModal', () => {
  it('is titled "Chart Settings - Cash Flow Diagram" (R014)', () => {
    renderModal();

    expect(
      screen.getByRole('heading', {
        name: 'Chart Settings - Cash Flow Diagram',
      }),
    ).toBeInTheDocument();
  });

  it('labels the deepest income and expense levels "Show flows"', () => {
    renderModal();

    // One per section: incomeItems and expenseItems.
    expect(screen.getAllByText('Show flows')).toHaveLength(2);
    expect(screen.queryByText('Show items')).toBeNull();
    expect(screen.getAllByText('Show categories').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Show subcategories').length).toBeGreaterThan(0);
  });
});
