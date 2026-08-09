/**
 * ReceiptBudgetSyncButton - the Receipts tab's sync action (v2 AI Sync
 * engine, slice S7; the single entry point to building and updating a
 * budget from receipts).
 *
 * The button is deliberately thin: the whole flow lives in the SHARED sync
 * controller (`useReceiptBudgetSync`, owned by the Receipts page and also
 * rendered by `ReceiptSyncPanel`), so the toolbar spinner, the page's sync
 * states, and the review dialog can never disagree. A tap:
 * - free member (D5): opens the upgrade paywall, reads nothing - the button
 *   IS the upsell surface. The server's SUBSCRIPTION_REQUIRED refusal
 *   re-routes here too, so a stale client's lapsed subscription converts
 *   instead of dead-ending.
 * - premium member: hands the tap to the controller, which reads the sync
 *   status fresh (no polling, no page-load request) and routes: a cached or
 *   caught-up proposal opens the review with no AI call (E8); new residue
 *   asks for the credits-cost confirmation first (D7); a running job shows
 *   its progress.
 *
 * Receipts-first budgets with edit permission only: a read-only member can
 * neither build nor update, and a classic budget's structure was not built
 * from receipts.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { syncOutline } from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';
import { FirstRunCallout } from '@/core/components/FirstRunCallout';
import { useSubscriptionInfo } from '@/core/features/subscription/hooks/useSubscriptionInfo';
import { SubscribeToPremiumModal } from '@/core/features/subscription/components/SubscribeToPremiumModal';
import { useSelectedBudget } from '@/features/budget-tracker/hooks/useSelectedBudget';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import type { ReceiptSyncController } from '../hooks/useReceiptBudgetSync';

/** The first-run hint, scoped per budget (see FirstRunCallout). */
const CALLOUT_KEY_PREFIX = 'receipts.syncCallout.';

const CALLOUT_MESSAGE =
  'Tap sync any time to build your budget from the receipts you have scanned, ' +
  'or to update it as your spending changes. You review every change first.';

interface ReceiptBudgetSyncButtonProps {
  budgetId: string;
  sync: ReceiptSyncController;
}

const ReceiptBudgetSyncButton: React.FC<ReceiptBudgetSyncButtonProps> = ({
  budgetId,
  sync,
}) => {
  const budget = useSelectedBudget();
  const { isReadOnly } = useBudgetPermission();
  const { isPremium } = useSubscriptionInfo();

  // The stale-different-budget guard (budget.id check) mirrors the tab bar: a
  // previously selected budget must never leak its mode across a switch.
  const enabled =
    !!budget &&
    budget.id === budgetId &&
    budget.receiptsFirst === true &&
    !isReadOnly;

  // The upgrade paywall (D5): opened by a free tap, or by the server's
  // SUBSCRIPTION_REQUIRED refusal when the client's premium state is stale.
  const [showUpgrade, setShowUpgrade] = useState(false);
  // Held in state (not a ref) so the callout re-renders once the button mounts.
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);

  // The controller's server-refusal signal converts here (the paywall lives
  // with the button, its only host on this page).
  useEffect(() => {
    if (sync.subscriptionRequired) {
      setShowUpgrade(true);
      sync.clearSubscriptionRequired();
    }
  }, [sync, sync.subscriptionRequired]);

  // Free tap = the conversion moment (D5): open the paywall, read nothing.
  // isPremium flips live through the subscription stream after an in-modal
  // upgrade, so the next tap syncs for real without a reload.
  const handleTap = useCallback(() => {
    if (!isPremium) {
      setShowUpgrade(true);
      return;
    }
    sync.start();
  }, [isPremium, sync]);

  if (!enabled) return null;

  return (
    <>
      {/* One element, never swapped out: while the flow is busy the icon
          itself spins, so the toolbar never shifts and the callout keeps its
          anchor. */}
      <IconButton
        ref={setAnchor}
        ionIcon={syncOutline}
        ariaLabel="Sync budget from receipts"
        title={
          sync.isBusy ? 'Syncing your receipts' : 'Sync budget from receipts'
        }
        testId="sync-budget"
        className={sync.isBusy ? 'receipts-sync-button is-busy' : undefined}
        disabled={sync.isBusy}
        onClick={handleTap}
      />

      <FirstRunCallout
        storageKey={`${CALLOUT_KEY_PREFIX}${budgetId}`}
        message={CALLOUT_MESSAGE}
        anchor={anchor}
        testId="sync-callout"
      />

      {/* The upsell surface (D5): the paywall lists Receipt-Based Budgeting
          among the premium benefits. Closing after an upgrade needs no
          refetch here - the next tap reads the status fresh anyway. */}
      <SubscribeToPremiumModal
        isOpen={showUpgrade}
        onClose={() => setShowUpgrade(false)}
      />
    </>
  );
};

export default ReceiptBudgetSyncButton;
