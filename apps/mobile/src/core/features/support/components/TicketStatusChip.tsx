import React from 'react';
import { IonNote } from '@ionic/react';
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
 * does not (the list carries no messages). So the status takes the newest
 * author as an optional input and falls back to "Open", rather than the list
 * inventing a fact it cannot see.
 *
 * Plain text, not a chip (R016, bug batch L12). The outlined `IonChip` this
 * used to render looked like a button that did nothing, and its per-status
 * accent colors (warning amber, success green) are not contrast-checked as
 * text. It is now an `IonNote`: the app's secondary-text element, whose
 * `--ion-color-medium` every theme clears at AA on the page and item
 * surfaces (`generateIonicColorOverrides`). The four states are told apart
 * by their words. The file keeps its name so the representation decision's
 * one home does not move.
 */

/** The status word for a status, given the newest message's author if known. */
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
  /** The item slot, when the status sits inside an `IonItem` (the list row). */
  slot?: 'end';
}

const TicketStatusChip: React.FC<TicketStatusChipProps> = ({
  status,
  lastAuthorRole,
  slot,
}) => (
  <IonNote
    className="support-status"
    slot={slot}
    data-testid="ticket-status"
    data-status={status}
  >
    {ticketStatusLabel(status, lastAuthorRole)}
  </IonNote>
);

export default TicketStatusChip;
