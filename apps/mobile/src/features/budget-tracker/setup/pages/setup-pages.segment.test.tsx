/**
 * The Setup tab's three sibling pages share an Accounts / Categories / Flows
 * segment control. This locks the user-facing segment labels (the budget
 * parent reads "Flows"; the segment VALUE is 'flows' (renamed with the e2e
 * contract) and each page's view wiring.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const { mockNavigate, mockSetConfig } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockSetConfig: vi.fn(),
}));

vi.mock('react-router-dom', () => ({
  useParams: () => ({ budgetId: 'budget-1' }),
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useSetAppHeaderConfig: () => mockSetConfig,
}));

const { viewSearchSpy, viewBehavior } = vi.hoisted(() => ({
  viewSearchSpy: vi.fn(),
  viewBehavior: { reportReady: true },
}));
vi.mock('@/features/budget-tracker/setup/components/FlowsView', () => {
  const FlowsViewStub = ({ onReady }: any) => {
    // Report the view's search state to the page, like the real FlowsView.
    React.useEffect(() => {
      if (viewBehavior.reportReady) {
        onReady?.(viewSearchSpy, 'seed-query', 3);
      }
    }, [onReady]);
    return <div data-testid="flows-view" />;
  };
  return { default: FlowsViewStub };
});
vi.mock('@/features/budget-tracker/setup/components/AccountsView', () => ({
  default: () => <div data-testid="accounts-view" />,
}));
vi.mock('@/features/budget-tracker/setup/components/CategoriesView', () => ({
  default: () => <div data-testid="categories-view" />,
}));

vi.mock('@ionic/react', () => ({
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonSegment: ({ children, value, onIonChange }: any) => (
    <div data-testid="segment" data-value={value}>
      <button
        data-testid="go-accounts"
        onClick={() => onIonChange?.({ detail: { value: 'accounts' } })}
      />
      <button
        data-testid="go-categories"
        onClick={() => onIonChange?.({ detail: { value: 'categories' } })}
      />
      <button
        data-testid="go-flows"
        onClick={() => onIonChange?.({ detail: { value: 'flows' } })}
      />
      {children}
    </div>
  ),
  IonSegmentButton: ({ children, value }: any) => (
    <button data-testid={`segment-${value}`}>{children}</button>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
}));

import FlowsPage from './FlowsPage';
import AccountsPage from './AccountsPage';
import CategoriesPage from './CategoriesPage';

beforeEach(() => {
  vi.clearAllMocks();
  viewBehavior.reportReady = true;
});

describe('Setup pages carry no receipts card (owner, 2026-08-07)', () => {
  it.each([
    ['AccountsPage', AccountsPage],
    ['CategoriesPage', CategoriesPage],
    ['FlowsPage', FlowsPage],
  ])(
    '%s renders only its own view: the build/update card is gone from Setup',
    (_name, Page) => {
      const { container } = render(<Page />);
      // The card used to repeat on all three Setup segments, eating the top of
      // every page. The one entry point now lives in the Receipts toolbar.
      expect(container.textContent).not.toContain('Build from receipts');
      expect(container.textContent).not.toContain('Update from your receipts');
      expect(
        container.querySelector('[data-testid="setup-build-card"]'),
      ).toBeNull();
    },
  );
});

describe('Setup pages segment control', () => {
  it('FlowsPage renders the Flows view with the segment on "flows" labeled "Flows"', () => {
    render(<FlowsPage />);

    expect(screen.getByTestId('flows-view')).toBeTruthy();
    // The AppHeader receives the segment control; render it to inspect labels.
    const { additionalToolbar } = mockSetConfig.mock.calls.at(-1)![0];
    render(<>{additionalToolbar}</>);

    expect(screen.getByTestId('segment').dataset.value).toBe('flows');
    expect(screen.getByTestId('segment-flows').textContent).toBe('Flows');
    expect(screen.getByTestId('segment-accounts').textContent).toBe('Accounts');
    expect(screen.getByTestId('segment-categories').textContent).toBe(
      'Categories',
    );
  });

  it('AccountsPage labels the budget-parent segment "Flows" and navigates to it', () => {
    render(<AccountsPage />);
    expect(screen.getByTestId('accounts-view')).toBeTruthy();

    const { additionalToolbar } = mockSetConfig.mock.calls.at(-1)![0];
    render(<>{additionalToolbar}</>);
    expect(screen.getByTestId('segment-flows').textContent).toBe('Flows');

    fireEvent.click(screen.getByTestId('go-flows'));
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.stringContaining('/items'),
    );
  });

  it('CategoriesPage labels the budget-parent segment "Flows" and navigates to it', () => {
    render(<CategoriesPage />);
    expect(screen.getByTestId('categories-view')).toBeTruthy();

    const { additionalToolbar } = mockSetConfig.mock.calls.at(-1)![0];
    render(<>{additionalToolbar}</>);
    expect(screen.getByTestId('segment-flows').textContent).toBe('Flows');

    fireEvent.click(screen.getByTestId('go-flows'));
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.stringContaining('/items'),
    );
  });
});

describe('FlowsPage wiring', () => {
  it('forwards app-header searches to the view and navigates via the segment', () => {
    render(<FlowsPage />);

    const config = mockSetConfig.mock.calls.at(-1)![0];
    // The view reported its search state through onReady.
    expect(config.searchQuery).toBe('seed-query');
    expect(config.filteredCount).toBe(3);

    // Searches from the header reach the view's handler.
    config.onSearch('rent');
    expect(viewSearchSpy).toHaveBeenCalledWith('rent');

    // Segment taps navigate to the sibling setup pages.
    render(<>{config.additionalToolbar}</>);
    fireEvent.click(screen.getByTestId('go-accounts'));
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.stringContaining('/setup/accounts'),
    );
    fireEvent.click(screen.getByTestId('go-categories'));
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.stringContaining('/setup/categories'),
    );
  });
});

describe('FlowsPage before the view reports ready', () => {
  it('buffers header searches through the default handler without crashing', () => {
    viewBehavior.reportReady = false;
    render(<FlowsPage />);

    const config = mockSetConfig.mock.calls.at(-1)![0];
    config.onSearch('early');
    expect(viewSearchSpy).not.toHaveBeenCalled();
  });
});
