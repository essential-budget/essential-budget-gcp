import { createContext, useContext } from 'react';
import type {
  SupportCategory,
  TicketWithThread,
} from '@my-eb-app/shared/schemas/support';

/**
 * The one way to open the support modal (support modal A2, S1).
 *
 * Split from `SupportModalProvider.tsx` on purpose: an entry point (the
 * receipts page, a settings card) imports only this file, so reaching for
 * the modal never drags the modal's own dependency chain (the API client,
 * `fetchWithAuth`, Firebase) into the caller's module graph.
 *
 * `useSupportModal()` answers `null` when there is no provider above the
 * caller, so an entry point outside the tree hides its own affordance.
 */
export interface SupportModalOpenOptions {
  /** Preselect a category (the receipt-scan report opens on `bug`). */
  category?: SupportCategory;
  /** The route the message is about; the provider defaults it to the current one. */
  route?: string;
  /** Called with the created ticket after a successful send (S11). */
  onCreated?: (ticket: TicketWithThread) => void;
}

export interface SupportModalApi {
  open: (options?: SupportModalOpenOptions) => void;
}

export const SupportModalContext = createContext<SupportModalApi | null>(null);

export function useSupportModal(): SupportModalApi | null {
  return useContext(SupportModalContext);
}
