import { useCallback } from 'react';
import type {
  CreateMessageResponse,
  TicketWithThread,
} from '@my-eb-app/shared/schemas/support';
import { supportApiService } from '../services/SupportApiService';
import type { SupportApiError } from '../services/SupportApiError';
import { useSupportLoad, type SupportLoadStatus } from './useSupportLoad';

/**
 * One thread for the thread page (support modal A2, R10 / S6): one
 * `GET /tickets/:id` on mount and whenever `ticketId` changes, `reload` on
 * demand. `applyReply` appends a reply's 201 body in place (S11: the
 * message, the attachments it bound, the ticket's status after it), so the
 * page never keeps a second copy of the thread to hand-sync. A 404 or a
 * 403 is the `error` (`isNotFound`, `isGateOff`), not a thrown value.
 */
export interface UseSupportTicketResult {
  status: SupportLoadStatus;
  thread: TicketWithThread | null;
  error: SupportApiError | null;
  reload: () => Promise<void>;
  applyReply: (reply: CreateMessageResponse) => void;
}

export function useSupportTicket(ticketId: string): UseSupportTicketResult {
  const { status, data, error, reload, replace } = useSupportLoad(
    () => supportApiService.getTicket(ticketId),
    ticketId,
  );

  const applyReply = useCallback(
    (reply: CreateMessageResponse) => {
      replace((current) => ({
        ticket: {
          ...current.ticket,
          status: reply.status,
          updatedAt: reply.message.createdAt,
        },
        messages: [...current.messages, reply.message],
        attachments: [...current.attachments, ...reply.attachments],
      }));
    },
    [replace],
  );

  return { status, thread: data, error, reload, applyReply };
}
