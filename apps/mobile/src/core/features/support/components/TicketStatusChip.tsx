import React from 'react';
import { IonChip } from '@ionic/react';
import type {
  SupportAuthorRole,
  TicketStatus,
} from '@my-eb-app/shared/schemas/support';
import { SUPPORT_STRINGS } from '../supportStrings';

/**
 * The status of one ticket, in the user's words (support modal A2, R9;
 * representation decision 4).
 *
 * `pending` is the only status whose word depends on what the caller knows:
 * it means "staff answered, we are waiting on you" ONLY when the newest
 * message is staff's, which is a fact the thread page has and the list page
 * does not (the list carries no messages). So the chip takes the newest
 * author as an optional input and falls back to "Open", rather than the list
 * inventing a fact it cannot see.
 */
const STATUS_COLOR: Record<TicketStatus, string> = {
  open: 'primary',
  pending: 'warning',
  solved: 'success',
  closed: 'medium',
};

/** The chip's word for a status, given the newest message's author if known. */
export function ticketStatusLabel(
  status: TicketStatus,
  lastAuthorRole?: SupportAuthorRole,
): string {
  const { status: words } = SUPPORT_STRINGS;
  if (status === 'pending') {
    return lastAuthorRole === 'staff' ? words.pending : words.open;
  }
  return words[status];
}

interface TicketStatusChipProps {
  status: TicketStatus;
  /** The newest message's author, where the caller knows it (the thread). */
  lastAuthorRole?: SupportAuthorRole;
}

const TicketStatusChip: React.FC<TicketStatusChipProps> = ({
  status,
  lastAuthorRole,
}) => (
  <IonChip
    className="support-status-chip"
    color={STATUS_COLOR[status]}
    outline
    data-testid="ticket-status"
    data-status={status}
  >
    {ticketStatusLabel(status, lastAuthorRole)}
  </IonChip>
);

export default TicketStatusChip;
