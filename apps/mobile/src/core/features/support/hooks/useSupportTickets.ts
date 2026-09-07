import type { SupportTicket } from '@my-eb-app/shared/schemas/support';
import { supportApiService } from '../services/SupportApiService';
import type { SupportApiError } from '../services/SupportApiError';
import { useSupportLoad, type SupportLoadStatus } from './useSupportLoad';

/**
 * The caller's tickets for the list page (support modal A2, R9 / S6): one
 * `GET /tickets` on mount, `reload` after a create (S11). Newest first as
 * the server orders them.
 */
export interface UseSupportTicketsResult {
  status: SupportLoadStatus;
  tickets: SupportTicket[];
  error: SupportApiError | null;
  reload: () => Promise<void>;
}

const NO_TICKETS: SupportTicket[] = [];

export function useSupportTickets(): UseSupportTicketsResult {
  const { status, data, error, reload } = useSupportLoad(
    () => supportApiService.listTickets(),
    'tickets',
  );
  return { status, tickets: data?.tickets ?? NO_TICKETS, error, reload };
}
