/**
 * TicketStatusChip (support modal A2, R9; representation decision 4).
 *
 * The one rule worth pinning: `pending` is the only status whose word
 * depends on WHO wrote last. "Waiting for you" is a claim about the user's
 * turn, so it may be shown only where the newest author is known (the thread
 * page); the list page, which loads no messages, must say "Open" instead of
 * guessing. Every other status is a straight word from the table.
 *
 * Since R016 the status is plain text (an IonNote), not a chip.
 */
import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TICKET_STATUSES } from '@my-eb-app/shared/schemas/support';
import TicketStatusChip, { ticketStatusLabel } from './TicketStatusChip';
import { SUPPORT_STRINGS } from '../supportStrings';

describe('ticketStatusLabel', () => {
  it('names open, solved and closed from the string table', () => {
    expect(ticketStatusLabel('open')).toBe(SUPPORT_STRINGS.status.open);
    expect(ticketStatusLabel('solved')).toBe(SUPPORT_STRINGS.status.solved);
    expect(ticketStatusLabel('closed')).toBe(SUPPORT_STRINGS.status.closed);
  });

  it('says "Waiting for you" for pending only when staff wrote last', () => {
    expect(ticketStatusLabel('pending', 'staff')).toBe(
      SUPPORT_STRINGS.status.pending,
    );
    expect(ticketStatusLabel('pending', 'user')).toBe(
      SUPPORT_STRINGS.status.open,
    );
    // The list page knows no author at all: it must not claim the user's turn.
    expect(ticketStatusLabel('pending')).toBe(SUPPORT_STRINGS.status.open);
  });

  it('has a non-empty word for every status the contract allows', () => {
    for (const status of TICKET_STATUSES) {
      expect(ticketStatusLabel(status).trim().length).toBeGreaterThan(0);
    }
  });
});

describe('TicketStatusChip', () => {
  it('renders the word and carries the raw status for styling and tests', () => {
    render(<TicketStatusChip status="solved" />);
    const chip = screen.getByTestId('ticket-status');
    expect(chip).toHaveTextContent(SUPPORT_STRINGS.status.solved);
    expect(chip).toHaveAttribute('data-status', 'solved');
  });

  it('passes the newest author through to the word', () => {
    render(<TicketStatusChip status="pending" lastAuthorRole="staff" />);
    expect(screen.getByTestId('ticket-status')).toHaveTextContent(
      SUPPORT_STRINGS.status.pending,
    );
  });

  it('is plain text, never a chip or a control (R016)', () => {
    // The outlined chip read as a button that did nothing. Every status now
    // renders as a note: no chip, nothing focusable, no per-status accent
    // colour (amber and green text are not contrast-checked); the words
    // alone tell the four states apart.
    const words = TICKET_STATUSES.map((status) => {
      const { container, unmount } = render(
        <TicketStatusChip status={status} lastAuthorRole="staff" />,
      );
      const element = screen.getByTestId('ticket-status');
      expect(element.tagName.toLowerCase()).toBe('ion-note');
      expect(element).not.toHaveAttribute('color');
      expect(container.querySelector('ion-chip')).toBeNull();
      expect(screen.queryByRole('button')).toBeNull();
      expect(element.closest('button, [role="button"], a')).toBeNull();
      const word = element.textContent;
      unmount();
      return word;
    });
    expect(new Set(words).size).toBe(TICKET_STATUSES.length);
  });

  it('takes an item slot when it sits in a list row', () => {
    render(<TicketStatusChip status="open" slot="end" />);
    expect(screen.getByTestId('ticket-status')).toHaveAttribute('slot', 'end');
  });
});
