/**
 * ScheduleDeleteConfirmDialog copy: it must name only what the delete actually
 * costs. A schedule can reach this dialog on its History alone, with no
 * customizations and no transactions.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ScheduleChangeAnalysis } from '@my-eb-app/shared';

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ currency: 'USD' }),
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
vi.mock('@ionic/react', () => ({
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonText: ({ children, ...rest }: any) => <div {...rest}>{children}</div>,
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
}));

import ScheduleDeleteConfirmDialog from './ScheduleDeleteConfirmDialog';

function analysis(
  overrides: Partial<ScheduleChangeAnalysis> = {},
): ScheduleChangeAnalysis {
  return {
    requiresClearing: true,
    affectedChanges: [],
    transactionCount: 0,
    transactionTotal: 0,
    reason: 'Schedule deleted',
    ...overrides,
  } as ScheduleChangeAnalysis;
}

type DialogProps = React.ComponentProps<typeof ScheduleDeleteConfirmDialog>;

function renderDialog(props: Partial<DialogProps> = {}) {
  render(
    <ScheduleDeleteConfirmDialog
      isOpen
      onClose={vi.fn()}
      onConfirm={vi.fn()}
      analysis={analysis()}
      scheduleIndex={0}
      {...props}
    />,
  );
}

describe('ScheduleDeleteConfirmDialog', () => {
  it('names the schedule by its 1-based position', () => {
    renderDialog({ scheduleIndex: 1 });
    expect(
      screen.getByText(/Are you sure you want to delete Schedule #2\?/),
    ).toBeTruthy();
  });

  it('omits the delete list entirely when there is nothing to lose but History', () => {
    renderDialog({ historyEventCount: 3 });
    expect(screen.queryByText(/This will permanently delete/)).toBeNull();
    expect(screen.queryByText(/0 event customizations/)).toBeNull();
    expect(
      screen.getByText(
        /3 resolved or deleted events stay on your History, but can no longer be undone/,
      ),
    ).toBeTruthy();
  });

  it('uses the singular for a single History event', () => {
    renderDialog({ historyEventCount: 1 });
    expect(
      screen.getByText(
        /1 resolved or deleted event stays on your History, but can no longer be undone/,
      ),
    ).toBeTruthy();
  });

  it('lists customizations and transactions when the schedule carries them', () => {
    renderDialog({
      analysis: analysis({
        affectedChanges: [{ id: 'c1' }, { id: 'c2' }] as never,
        transactionCount: 3,
        transactionTotal: 12550,
      }),
    });
    expect(screen.getByText(/This will permanently delete/)).toBeTruthy();
    expect(screen.getByText(/2 event customizations/)).toBeTruthy();
    expect(screen.getByText(/3 transactions totaling/)).toBeTruthy();
    expect(screen.getByText(/\$125\.50/)).toBeTruthy();
  });

  it('says nothing about History when the schedule has none', () => {
    renderDialog({
      historyEventCount: 0,
      analysis: analysis({ affectedChanges: [{ id: 'c1' }] as never }),
    });
    expect(screen.queryByTestId('history-undo-warning')).toBeNull();
  });
});
