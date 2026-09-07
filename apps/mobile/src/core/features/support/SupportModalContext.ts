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
 * caller OR when the `support` beta flag is not on for this user, so every
 * entry point hides its own affordance by asking for the API and getting
 * nothing (R8: each surface renders only with the flag on).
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

/** The beta flag both the client surfaces and `/api/support` are gated on. */
export const SUPPORT_BETA_FEATURE = 'support';

export const SupportModalContext = createContext<SupportModalApi | null>(null);

export function useSupportModal(): SupportModalApi | null {
  return useContext(SupportModalContext);
}
