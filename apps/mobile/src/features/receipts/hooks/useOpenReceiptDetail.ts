import { useCallback } from 'react';
import { useNavigation } from '@/core/hooks/useNavigation';
import { receiptDetailPath } from '../utils/receiptRoutes';

/**
 * Open the canonical receipt detail PAGE (D7 / slice 5a) from inside a modal
 * host - the event/history receipt strip (`EventReceiptsStrip`) or the insights
 * drill-down (`ProductDetailModal`).
 *
 * The detail page is a full route, so navigating to it while an Ionic modal is
 * still presented would render the page BEHIND the modal overlay. The single
 * correct sequence is therefore "dismiss the host, THEN navigate". Every host
 * shares this one dismiss-then-navigate path instead of each repeating
 * `onClose(); navigate(receiptDetailPath(...))`, so the rule lives in exactly
 * one place and cannot drift between callers.
 *
 * `dismissHost` runs the host's own close and reports whether the dismissal
 * actually went through. A host with an unsaved-changes guard (e.g.
 * `ItemEventEditModal`, which passes `canDismiss` to `StandardModalLayout`)
 * returns `false` when the user chooses to keep editing; the hook then does NOT
 * navigate. This keeps the guard authoritative: navigating first would strand
 * the "Discard changes?" prompt over the already-changed receipts route and
 * desync the host's `isOpen` from the modal (the user could be left on the
 * receipts page with the modal still refusing to dismiss). A guard-less host
 * returns `void`/`true` and the navigation always proceeds.
 *
 * `targetEvent` (slice 8 / D5): when the host opens the receipt from inside an
 * event (the event-edit receipt strip), the event rides the navigation so the
 * detail page can pre-select it as the association target. Hosts with no event
 * context (insights, History) omit it.
 *
 * @param budgetId    the budget the receipt belongs to
 * @param dismissHost closes the host; resolve/return `false` to abort the
 *                    navigation when the host refused to dismiss
 * @returns a callback that takes the receipt id (and an optional target event)
 *          to open
 */
export function useOpenReceiptDetail(
  budgetId: string,
  dismissHost: () => boolean | void | Promise<boolean | void>,
): (
  receiptId: string,
  targetEvent?: { schId: string; pos: number },
) => Promise<void> {
  const { navigate } = useNavigation();
  return useCallback(
    async (receiptId: string, targetEvent?: { schId: string; pos: number }) => {
      const dismissed = await dismissHost();
      // Only an explicit `false` (the host's guard vetoed) aborts; a guard-less
      // host returns void and the navigation proceeds.
      if (dismissed === false) return;
      navigate(receiptDetailPath(budgetId, receiptId, targetEvent));
    },
    [budgetId, dismissHost, navigate],
  );
}
