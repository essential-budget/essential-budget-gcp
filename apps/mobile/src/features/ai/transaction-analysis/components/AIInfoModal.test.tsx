import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children }: any) =>
    isOpen ? (
      <div>
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
}));

vi.mock('@ionic/react', () => ({
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonText: ({ children }: any) => <div>{children}</div>,
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
}));

import { AIInfoModal } from './AIInfoModal';

describe('AIInfoModal', () => {
  it('renders title, message, and Close', () => {
    const onClose = vi.fn();
    render(
      <AIInfoModal
        isOpen
        title="No Matches Found"
        message="Nothing matched."
        onClose={onClose}
      />,
    );
    expect(screen.getByText('No Matches Found')).toBeTruthy();
    expect(screen.getByText('Nothing matched.')).toBeTruthy();
    fireEvent.click(screen.getByText('Close'));
    expect(onClose).toHaveBeenCalled();
  });

  it('already-processed note speaks budget flows, not budget items (slice 3.3)', () => {
    render(
      <AIInfoModal
        isOpen
        title="No New Transactions"
        message="There are no new matches to review."
        type="info"
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.getByText(/added to your budget flows\. There's nothing more/),
    ).toBeTruthy();
    expect(screen.queryByText(/budget items/i)).toBeNull();
  });

  it('renders the optional action button and fires onAction', () => {
    const onAction = vi.fn();
    render(
      <AIInfoModal
        isOpen
        title="No New Transactions"
        message="All processed."
        actionLabel="Match All Transactions"
        onAction={onAction}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText('Match All Transactions'));
    expect(onAction).toHaveBeenCalled();
  });
});
