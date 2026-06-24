/**
 * Assignable-members roster hook (shopping-list + recipes plan, 7.1b; D12 model
 * C: anyone-assigns-anyone).
 *
 * A read-only budget-scoped reference list for the list-item assignee picker:
 * the members an item can be assigned to, and a resolver that turns an item's
 * stored `asgn` pgUserId into a human label for display. It is NOT an entity the
 * stores hold (no price, never mutates a list), so it is a plain fetch via
 * `useApiRequest` - no optimistic op, no SSE entity. Assignment itself flows
 * through `useShoppingListDetail.assignItem` (the canonical tap-to-act item
 * mutation, like `setItemChecked`) via plain `request`, so a failure or version
 * conflict surfaces a toast (D12 guardrail 4); it deliberately does NOT borrow
 * `editItem`, whose `requestOrThrow` + `showErrorToast:false` swallows failures
 * outside a modal. This hook only supplies the roster + label resolution.
 *
 * The fetch is best-effort: a non-editor gets an empty roster from the backend
 * (atomic edit-gated RLS), and a transient failure leaves an empty roster
 * rather than blocking the list - the row still renders, just without a name.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AssignableMember } from '@my-eb-app/shared/schemas/budget-tracker';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { shoppingListApiService } from '../services/ShoppingListApiService';

export interface UseAssignableMembers {
  /** The budget members an item can be assigned to (empty if not an editor). */
  members: AssignableMember[];
  /** True until the first roster fetch settles. */
  isLoading: boolean;
  /** Human label for an assignee pgUserId, or undefined if not in the roster. */
  labelFor: (pgUserId: string | undefined) => string | undefined;
  /** Re-fetch the roster (e.g. after sharing changes). */
  reload: () => void;
}

export function useAssignableMembers(budgetId: string): UseAssignableMembers {
  const [members, setMembers] = useState<AssignableMember[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const { request } = useApiRequest();

  const load = useCallback(() => {
    setIsLoading(true);
    void request(() => shoppingListApiService.getAssignableMembers(budgetId), {
      context: 'load assignable members',
      showErrorToast: false, // best-effort: an empty roster is acceptable
      onSuccess: (roster) => setMembers(roster ?? []),
      onError: () => setMembers([]),
      onSettled: () => setIsLoading(false),
    });
  }, [budgetId, request]);

  useEffect(() => {
    load();
  }, [load]);

  const byId = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members) map.set(m.pgUserId, m.label);
    return map;
  }, [members]);

  const labelFor = useCallback(
    (pgUserId: string | undefined) =>
      pgUserId ? byId.get(pgUserId) : undefined,
    [byId],
  );

  return { members, isLoading, labelFor, reload: load };
}
