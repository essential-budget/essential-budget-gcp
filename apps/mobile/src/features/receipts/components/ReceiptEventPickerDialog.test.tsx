/**
 * Unit tests: ReceiptEventPickerDialog (association plan, D3 / slice 5c). Covers
 * the "Show more" progressive disclosure (collapsed shows only the date-matched
 * default; expanding reveals every candidate), the no-default bucket opening
 * already expanded, the selected marker, immediate tap-to-select, and the empty
 * candidate state.
 */

import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children, hideSave }: any) =>
    isOpen ? (
      <div data-testid="modal" data-hide-save={String(!!hideSave)}>
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
}));

vi.mock('@ionic/react', () => ({
  IonList: ({ children, ...rest }: any) => (
    <div data-testid={rest['data-testid']}>{children}</div>
  ),
  IonItem: ({ children, button, onClick, ...rest }: any) => (
    <div
      role={button ? 'button' : undefined}
      onClick={onClick}
      data-testid={rest['data-testid']}
    >
      {children}
    </div>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children, ...rest }: any) => (
    <span className={rest.className}>{children}</span>
  ),
  IonIcon: ({ ...rest }: any) => (
    <i data-testid={rest['data-testid']} aria-label={rest['aria-label']} />
  ),
}));

import ReceiptEventPickerDialog from './ReceiptEventPickerDialog';

const june = {
  schId: 's-1',
  pos: 1,
  payOn: '2026-06-01',
  dueOn: '2026-06-01',
  label: 'June groceries',
};
const july = {
  schId: 's-1',
  pos: 2,
  payOn: '2026-07-01',
  dueOn: '2026-07-01',
  label: 'July groceries',
};
const may = {
  schId: 's-1',
  pos: 0,
  payOn: '2026-05-01',
  dueOn: '2026-05-01',
  label: 'May groceries',
};

const onSelect = vi.fn();
const onClose = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
});

function renderPicker(
  props: Partial<React.ComponentProps<typeof ReceiptEventPickerDialog>> = {},
) {
  return render(
    <ReceiptEventPickerDialog
      isOpen
      onClose={onClose}
      itemNm="Groceries"
      candidates={[may, june, july]}
      selected={june}
      defaultEvent={june}
      onSelect={onSelect}
      {...props}
    />,
  );
}

it('renders nothing when closed', () => {
  renderPicker({ isOpen: false });
  expect(screen.queryByTestId('modal')).toBeNull();
});

it('opens collapsed to the date-matched default, then Show more reveals every candidate', () => {
  renderPicker();
  // Collapsed: only the default June event is offered.
  expect(screen.getByTestId('event-option-s-1-1')).toBeTruthy();
  expect(screen.queryByTestId('event-option-s-1-0')).toBeNull();
  expect(screen.queryByTestId('event-option-s-1-2')).toBeNull();

  // The default carries the selected marker.
  expect(screen.getByTestId('event-selected-s-1-1')).toBeTruthy();

  // Show more widens to all candidates (past May + future July appear).
  fireEvent.click(screen.getByTestId('event-picker-show-more'));
  expect(screen.getByTestId('event-option-s-1-0')).toBeTruthy();
  expect(screen.getByTestId('event-option-s-1-2')).toBeTruthy();
  // Once expanded the Show more control is gone.
  expect(screen.queryByTestId('event-picker-show-more')).toBeNull();
});

it('selecting an event reports the choice and closes (no Save button)', () => {
  renderPicker();
  fireEvent.click(screen.getByTestId('event-picker-show-more'));
  fireEvent.click(screen.getByTestId('event-option-s-1-2'));
  expect(onSelect).toHaveBeenCalledWith('s-1', 2);
  // hideSave: the dialog is selection-only.
  expect(screen.getByTestId('modal').getAttribute('data-hide-save')).toBe(
    'true',
  );
});

it('opens already expanded when there is no date-matched default', () => {
  renderPicker({ defaultEvent: null, selected: null });
  // No "Show more" gate: every candidate is shown immediately.
  expect(screen.queryByTestId('event-picker-show-more')).toBeNull();
  expect(screen.getByTestId('event-option-s-1-0')).toBeTruthy();
  expect(screen.getByTestId('event-option-s-1-1')).toBeTruthy();
  expect(screen.getByTestId('event-option-s-1-2')).toBeTruthy();
  // Nothing is marked selected.
  expect(screen.queryByTestId('event-selected-s-1-1')).toBeNull();
});

it('shows an empty state when the Item has no open events', () => {
  renderPicker({ candidates: [], selected: null, defaultEvent: null });
  expect(screen.getByText('No open events to choose from.')).toBeTruthy();
  expect(screen.queryByTestId('event-picker-show-more')).toBeNull();
});
