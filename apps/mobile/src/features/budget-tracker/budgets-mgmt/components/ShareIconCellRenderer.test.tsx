/**
 * ShareIconCellRenderer popover timing: Ionic measures an IonPopover exactly
 * once, when it presents. The original code opened the popover immediately
 * (containing only a small spinner) and let the fetched share list replace it,
 * so for rows near the bottom of the viewport the grown content ran
 * off-screen. The popover must therefore present only AFTER the share data
 * (or an error) is in place, with a spinner shown at the trigger meanwhile.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

const { mockGetBudgetShares } = vi.hoisted(() => ({
  mockGetBudgetShares: vi.fn(),
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: { getBudgetShares: mockGetBudgetShares },
  }),
}));

vi.mock('@ionic/react', () => ({
  IonPopover: ({ isOpen, children }: any) =>
    isOpen ? <div data-testid="share-popover">{children}</div> : null,
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonSpinner: () => <span data-testid="trigger-spinner" />,
}));

vi.mock('@/core/components/Icon', () => ({
  Icon: ({ ionIcon }: any) => <span data-testid="icon" data-icon={ionIcon} />,
}));

vi.mock('@/core/components/ScalableBadge', () => ({
  ScalableBadge: ({ children }: any) => <span>{children}</span>,
}));

import ShareIconCellRenderer from './ShareIconCellRenderer';

function createSharedBudget(overrides: Record<string, unknown> = {}): Budget {
  return {
    id: 'budget-1',
    nm: 'Sample Budget',
    acc: ACCESS_TYPE.SHARED,
    perm: 'owner',
    shrCnt: 1,
    ...overrides,
  } as unknown as Budget;
}

function makeShare(overrides: Record<string, unknown> = {}) {
  return {
    id: 'share-1',
    permission: 'owner',
    shared_with_email: 'owner@example.com',
    created_at: '2026-08-01T12:00:00.000Z',
    ...overrides,
  };
}

/** Click the chevron (the only element wired to handleChevronClick) */
function clickChevron() {
  const chevron = document.querySelector('[style*="cursor"]') as HTMLElement;
  expect(chevron).toBeTruthy();
  fireEvent.click(chevron);
}

describe('ShareIconCellRenderer popover open timing', () => {
  beforeEach(() => {
    mockGetBudgetShares.mockReset();
  });

  it('presents the popover only after the share data has loaded', async () => {
    let resolveShares!: (v: unknown) => void;
    mockGetBudgetShares.mockReturnValue(
      new Promise((resolve) => {
        resolveShares = resolve;
      }),
    );
    render(<ShareIconCellRenderer data={createSharedBudget()} />);

    clickChevron();

    // While the fetch is pending: no popover, spinner at the trigger
    expect(screen.queryByTestId('share-popover')).toBeNull();
    await screen.findByTestId('trigger-spinner');

    resolveShares([makeShare()]);

    // Popover opens once with the final content already in place
    await screen.findByTestId('share-popover');
    expect(screen.getByText('Owners:')).toBeTruthy();
    expect(screen.getByText('owner@example.com')).toBeTruthy();
    expect(mockGetBudgetShares).toHaveBeenCalledTimes(1);
  });

  it('ignores clicks while a fetch is already in flight', async () => {
    let resolveShares!: (v: unknown) => void;
    mockGetBudgetShares.mockReturnValue(
      new Promise((resolve) => {
        resolveShares = resolve;
      }),
    );
    render(<ShareIconCellRenderer data={createSharedBudget()} />);

    clickChevron();
    await screen.findByTestId('trigger-spinner');
    clickChevron();
    clickChevron();

    resolveShares([makeShare()]);
    await screen.findByTestId('share-popover');
    expect(mockGetBudgetShares).toHaveBeenCalledTimes(1);
  });

  it('opens immediately without refetching when data is cached', async () => {
    mockGetBudgetShares.mockResolvedValue([makeShare()]);
    render(<ShareIconCellRenderer data={createSharedBudget()} />);

    clickChevron();
    await screen.findByTestId('share-popover');

    // Toggle closed, then open again
    clickChevron();
    await waitFor(() =>
      expect(screen.queryByTestId('share-popover')).toBeNull(),
    );
    clickChevron();
    await screen.findByTestId('share-popover');

    expect(mockGetBudgetShares).toHaveBeenCalledTimes(1);
  });

  it('presents the popover with the error message when the fetch fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGetBudgetShares.mockRejectedValue(new Error('network'));
    render(<ShareIconCellRenderer data={createSharedBudget()} />);

    clickChevron();

    await screen.findByTestId('share-popover');
    expect(screen.getByText('Failed to load sharing details')).toBeTruthy();
  });

  it('opens without fetching for non-owners when share visibility is disabled', async () => {
    render(
      <ShareIconCellRenderer
        data={createSharedBudget({ perm: 'view', shrVis: false })}
      />,
    );

    clickChevron();

    await screen.findByTestId('share-popover');
    expect(mockGetBudgetShares).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        'The budget owner has not enabled sharing details visibility.',
      ),
    ).toBeTruthy();
  });
});
