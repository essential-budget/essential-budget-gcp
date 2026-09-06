/**
 * TicketStatusChip (support modal A2, R9; representation decision 4).
 *
 * The one rule worth pinning: `pending` is the only status whose word
 * depends on WHO wrote last. "Waiting for you" is a claim about the user's
 * turn, so it may be shown only where the newest author is known (the thread
 * page); the list page, which loads no messages, must say "Open" instead of
 * guessing. Every other status is a straight word from the table.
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

  it('gives each status its own colour, so four states are told apart', () => {
    const colours = TICKET_STATUSES.map((status) => {
      const { unmount } = render(<TicketStatusChip status={status} />);
      const colour = screen.getByTestId('ticket-status').getAttribute('color');
      unmount();
      return colour;
    });
    expect(new Set(colours).size).toBe(TICKET_STATUSES.length);
  });
});
