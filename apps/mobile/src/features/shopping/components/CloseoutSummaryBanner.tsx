/**
 * Estimate-vs-actual banner (shopping-list + recipes plan, section 7.2, Phase 3;
 * cold-start doc section 6 step 4). After a scanned receipt auto-checks the
 * items it matched, this shows "you planned ~$X, the receipt comes to ~$Y" for
 * that close-out. Dismissible per (list, receipt) so it shows once per shop.
 */

import React, { useState } from 'react';
import { IonButton, IonIcon, IonNote } from '@ionic/react';
import { checkmarkCircleOutline, closeOutline } from 'ionicons/icons';
import { NumberUtils } from '@my-eb-app/shared';
import type { CloseoutSummary } from '@my-eb-app/shared/schemas/budget-tracker';

interface Props {
  listId: string;
  closeout: CloseoutSummary;
}

const storageKey = (listId: string, receiptId: string) =>
  `shopping.closeout.${listId}.${receiptId}`;

const CloseoutSummaryBanner: React.FC<Props> = ({ listId, closeout }) => {
  const key = storageKey(listId, closeout.receiptId);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(key) === 'true';
    } catch {
      return false;
    }
  });

  if (dismissed || closeout.matchedCount === 0) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(key, 'true');
    } catch {
      // Private mode: dismiss for this session only.
    }
    setDismissed(true);
  };

  const actual = NumberUtils.formatCurrency(closeout.actualTotal, closeout.cur);
  const planned = NumberUtils.formatCurrency(
    closeout.plannedTotal,
    closeout.cur,
  );
  const n = closeout.matchedCount;

  return (
    <div className="shopping-closeout-banner" role="status">
      <IonIcon
        icon={checkmarkCircleOutline}
        className="shopping-closeout-banner__icon"
        aria-hidden="true"
      />
      <div className="shopping-closeout-banner__text">
        <strong>
          Your receipt checked off {n} item{n === 1 ? '' : 's'}
        </strong>
        <IonNote>
          {closeout.plannedTotal > 0
            ? `You planned about ${planned}; the receipt comes to ${actual}.`
            : `The receipt comes to ${actual} for these items.`}
        </IonNote>
      </div>
      <IonButton
        fill="clear"
        size="small"
        onClick={dismiss}
        aria-label="Dismiss"
      >
        <IonIcon slot="icon-only" icon={closeOutline} />
      </IonButton>
    </div>
  );
};

export default CloseoutSummaryBanner;
