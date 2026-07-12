/**
 * HistoryViewModal parent-Flow tab copy (flow-terminology slice 2.2).
 *
 * The modal's second segment shows the CURRENT parent flow behind a history
 * row. These tests pin the Flow-named user copy: the "Flow" tab label, the
 * "Flow Name" field, the current-flow info note, and the "parent flow no
 * longer exists" empty state. The segment `value` stays 'item' (a saved
 * DOM/state contract); only the visible copy renamed.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import type { HistoryItem, Flow } from '@my-eb-app/shared/types/budget-tracker';

const { mockCanUndo, mockBudgetTrackerService } = vi.hoisted(() => {
  const mockCanUndo = vi.fn();
  return {
    mockCanUndo,
    // ONE stable reference: the modal's open/reset effect depends on
    // budgetTrackerService, so a fresh object per render would reset the
    // active tab back to 'history' after every click.
    mockBudgetTrackerService: {
      canUndoHistoryItem: mockCanUndo,
      getHistoryRepository: vi.fn(),
      undoHistoryItem: vi.fn(),
    },
  };
});

vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    currency: 'USD',
    budgetTrackerService: mockBudgetTrackerService,
  }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({
    isDark: false,
    palette: { inc: '#10b981', pal: ['#3b82f6', '#ef4444'] },
    backgroundColor: '#ffffff',
  }),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen }: any) =>
    isOpen ? <div>{children}</div> : null,
}));
vi.mock('@/features/receipts/components/EventReceiptsStrip', () => ({
  default: () => null,
}));
vi.mock('@/core/components/BudgetIcon', () => ({ BudgetIcon: () => <span /> }));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: { label: string }) => <div>{label}</div>,
}));
vi.mock('@/core/components/ProgressBar', () => ({ default: () => <div /> }));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('./HistoryUndoConfirmDialog', () => ({ default: () => null }));

vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonContent: Pass,
    IonList: Pass,
    IonItem: Pass,
    IonLabel: ({ children }: any) => <div>{children}</div>,
    IonText: ({ children }: any) => <span>{children}</span>,
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
    IonSpinner: () => <span />,
    // Wire segment buttons so clicking a tab drives onIonChange with the
    // button's value, like the real IonSegment.
    IonSegment: ({ children, onIonChange }: any) => (
      <div data-testid="segment">
        {React.Children.map(children, (child: any) =>
          React.cloneElement(child, {
            onSelect: (value: string) => onIonChange?.({ detail: { value } }),
          }),
        )}
      </div>
    ),
    IonSegmentButton: ({ children, value, onSelect }: any) => (
      <button
        data-testid={`segment-${value}`}
        onClick={() => onSelect?.(value)}
      >
        {children}
      </button>
    ),
  };
});

import HistoryViewModal from './HistoryViewModal';

function makeHistoryItem(): HistoryItem {
  return {
    id: 'h-1',
    bgtId: 'budget-9',
    schId: 'sch-9',
    pos: 1,
    nm: 'Groceries',
    amt: 5000,
    sts: 'R',
    dt: new Date('2026-04-01T12:00:00.000Z'),
    due: new Date('2026-04-01T12:00:00.000Z'),
    catId: 'cat-1',
    catTyp: 'E',
    upd: '2026-04-01T12:00:00.000Z',
  } as unknown as HistoryItem;
}

function makeParentFlow(): Flow {
  return {
    id: 'item-1',
    nm: 'Rent',
    act: 'a1',
    cat: 'c1',
    sch: [],
    account: { id: 'a1', nm: 'Checking' },
    category: { id: 'c1', nm: 'Housing', typ: 'E' },
  } as unknown as Flow;
}

async function renderModal(parentItem?: Flow) {
  render(
    <HistoryViewModal
      isOpen
      onClose={vi.fn()}
      historyItem={makeHistoryItem()}
      parentItem={parentItem}
      accounts={[]}
      categories={[]}
    />,
  );
  // The cached-item effect mounts the body (and the segment) on the next render.
  await screen.findByTestId('segment');
}

beforeEach(() => {
  mockCanUndo.mockReset().mockResolvedValue({ canUndo: true });
});

describe('HistoryViewModal parent-Flow tab', () => {
  it('labels the parent tab "Flow" and shows Flow-named details + info note', async () => {
    await renderModal(makeParentFlow());

    const tab = screen.getByTestId('segment-item');
    expect(tab.textContent).toContain('Flow');
    expect(tab.textContent).not.toContain('Item');

    fireEvent.click(tab);

    expect(await screen.findByText('Flow Name')).toBeInTheDocument();
    expect(screen.getByText('Rent')).toBeInTheDocument();
    expect(screen.queryByText('Item Name')).toBeNull();
    const note = document.querySelector('.info-note-bottom');
    expect(note?.textContent).toContain('This shows current flow information');
    expect(note?.textContent).toContain('the flow has been updated since then');
    expect(note?.textContent).not.toMatch(/\bitem\b/);
  });

  it('says "The parent flow no longer exists." when the flow was deleted', async () => {
    await renderModal(undefined);

    fireEvent.click(screen.getByTestId('segment-item'));

    expect(
      await screen.findByText('The parent flow no longer exists.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('The parent item no longer exists.')).toBeNull();
  });
});
