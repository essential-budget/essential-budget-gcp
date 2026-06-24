/**
 * AssigneePickerSheet (plan 7.1b; D12 model C): claim for me, assign to any
 * member, or unassign. Selection acts immediately and closes; tapping the
 * current assignee is a no-op. The viewer's "Me" row appears even when the
 * roster is empty (a non-editor can still claim for self).
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { AssignableMember } from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children }: any) =>
    isOpen ? (
      <div>
        <div>{title}</div>
        {children}
      </div>
    ) : null,
}));

vi.mock('@ionic/react', () => ({
  IonList: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children, onClick }: any) => (
    <div role="button" onClick={onClick}>
      {children}
    </div>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonIcon: () => <span />,
  IonSpinner: () => <span>spinner</span>,
}));

import AssigneePickerSheet from './AssigneePickerSheet';

const ME = '11111111-1111-4111-8111-111111111111';
const SAM = '22222222-2222-4222-8222-222222222222';
const members: AssignableMember[] = [
  { pgUserId: ME, label: 'me@example.com' },
  { pgUserId: SAM, label: 'Sam' },
];

function renderSheet(
  over: Partial<React.ComponentProps<typeof AssigneePickerSheet>> = {},
) {
  const onAssign = vi.fn();
  const onClose = vi.fn();
  const props: React.ComponentProps<typeof AssigneePickerSheet> = {
    isOpen: true,
    onClose,
    itemName: 'milk',
    currentAssignee: undefined,
    currentUserId: ME,
    members,
    membersLoading: false,
    onAssign,
    ...over,
  };
  render(<AssigneePickerSheet {...props} />);
  return { onAssign, onClose };
}

describe('AssigneePickerSheet', () => {
  it('renders nothing when closed', () => {
    renderSheet({ isOpen: false });
    expect(screen.queryByText('Me')).toBeNull();
  });

  it('shows the item name in the title', () => {
    renderSheet();
    expect(screen.getByText("Who's getting milk?")).toBeTruthy();
  });

  it('claims for the current user (asgn = my pgUserId) and closes', () => {
    const { onAssign, onClose } = renderSheet();
    fireEvent.click(screen.getByText('Me'));
    expect(onAssign).toHaveBeenCalledWith(ME);
    expect(onClose).toHaveBeenCalled();
  });

  it('assigns to another member by their pgUserId', () => {
    const { onAssign } = renderSheet();
    fireEvent.click(screen.getByText('Sam'));
    expect(onAssign).toHaveBeenCalledWith(SAM);
  });

  it('does not list the viewer twice (Me row only, not their roster entry)', () => {
    renderSheet();
    // The viewer's own roster label is filtered out in favour of the "Me" row.
    expect(screen.queryByText('me@example.com')).toBeNull();
    expect(screen.getByText('Me')).toBeTruthy();
    expect(screen.getByText('Sam')).toBeTruthy();
  });

  it('offers Unassign only when something is assigned, sending null', () => {
    const { onAssign } = renderSheet({ currentAssignee: SAM });
    const unassign = screen.getByText('Unassign');
    fireEvent.click(unassign);
    expect(onAssign).toHaveBeenCalledWith(null);
  });

  it('hides Unassign when nothing is assigned', () => {
    renderSheet({ currentAssignee: undefined });
    expect(screen.queryByText('Unassign')).toBeNull();
  });

  it('tapping the current assignee is a no-op beyond closing', () => {
    const { onAssign, onClose } = renderSheet({ currentAssignee: SAM });
    fireEvent.click(screen.getByText('Sam'));
    expect(onAssign).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('shows a loading state for the roster (Me still available to claim)', () => {
    renderSheet({ members: [], membersLoading: true });
    expect(screen.getByText('Loading members...')).toBeTruthy();
    expect(screen.getByText('Me')).toBeTruthy();
    expect(screen.queryByText('Sam')).toBeNull();
  });

  it('lets a non-editor (empty roster) still claim for self', () => {
    const { onAssign } = renderSheet({ members: [], membersLoading: false });
    fireEvent.click(screen.getByText('Me'));
    expect(onAssign).toHaveBeenCalledWith(ME);
  });

  it('shows an empty hint when there is no roster and no viewer id', () => {
    renderSheet({ members: [], currentUserId: undefined });
    expect(screen.getByText('No one to assign yet.')).toBeTruthy();
  });
});
