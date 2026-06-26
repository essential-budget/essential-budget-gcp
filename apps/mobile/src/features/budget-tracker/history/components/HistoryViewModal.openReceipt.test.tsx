/**
 * HistoryViewModal -> receipt detail navigation (slice 5d-2).
 *
 * The attached-receipts strip on History detail raises an open intent rather
 * than opening a nested review modal. This host turns it into
 * dismiss-then-navigate to the full-page receipt detail (so the page never
 * renders behind the modal). This is the first test for this modal, so it also
 * exercises the cached-item render path that mounts the strip.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import type { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';

const { mockNavigate, mockCanUndo } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockCanUndo: vi.fn(),
}));

vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    currency: 'USD',
    budgetTrackerService: {
      canUndoHistoryItem: mockCanUndo,
      getHistoryRepository: vi.fn(),
      undoHistoryItem: vi.fn(),
    },
  }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({ isDark: false, palette: {}, backgroundColor: '#fff' }),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen }: any) =>
    isOpen ? <div>{children}</div> : null,
}));
vi.mock('@/features/receipts/components/EventReceiptsStrip', () => ({
  default: (props: any) => (
    <button
      data-testid="open-receipt"
      onClick={() => props.onOpenReceipt('rc-1')}
    >
      strip
    </button>
  ),
}));
vi.mock('@/core/components/BudgetIcon', () => ({ BudgetIcon: () => <span /> }));
vi.mock('@/core/components/FieldLabel', () => ({ default: () => <div /> }));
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
    IonSegment: Pass,
    IonSegmentButton: Pass,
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

beforeEach(() => {
  mockNavigate.mockReset();
  mockCanUndo.mockReset().mockResolvedValue({ canUndo: true });
});

describe('HistoryViewModal receipt-strip navigation', () => {
  it('dismisses the history modal then deep-links to the receipt detail page', async () => {
    const onClose = vi.fn();
    render(
      <HistoryViewModal
        isOpen
        onClose={onClose}
        historyItem={makeHistoryItem()}
        accounts={[]}
        categories={[]}
      />,
    );

    // The cached-item effect mounts the body (and the strip) on the next render.
    const open = await screen.findByTestId('open-receipt');
    fireEvent.click(open);

    // This host has no unsaved-changes guard, so the dismiss resolves
    // immediately; the navigation lands on the next microtask.
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith(
        '/tracker/budget/budget-9/receipts/rc-1',
      ),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
