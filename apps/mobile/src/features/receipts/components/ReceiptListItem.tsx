/**
 * One receipt row (receipt plan 1, 7.4): merchant, date, total, thumbnail,
 * parse-state indicator, item-count chip ("12 items" / "Not itemized"),
 * attachment badge (attached / resolved / unattached).
 * Rendered from list data only - zero extra fetches per row except the
 * lazily loaded thumbnail object URL.
 */

import React, { useEffect, useState } from 'react';
import { IonBadge, IonItem, IonLabel, IonNote, IonSpinner } from '@ionic/react';
import { chevronForwardOutline } from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';
import { DateUtils } from '@my-eb-app/shared';
import { useDateFormatPreference } from '@/core/contexts/DateFormatContext';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';
import { formatCents } from '../utils/receiptMoney';
import '../receipts.scss';

export type ReceiptAttachmentState = 'resolved' | 'attached' | 'unattached';

/** Display precedence (plan section 6): histId, else (schId, pos), else
 * unattached. Mirrors the backend's receiptAttachmentState. */
export function attachmentState(receipt: Receipt): ReceiptAttachmentState {
  if (receipt.histId) return 'resolved';
  if (receipt.schId && receipt.pos !== undefined) return 'attached';
  return 'unattached';
}

interface ReceiptListItemProps {
  receipt: Receipt;
  onClick: () => void;
  /** Auto-filed receipts carry the marker until actually seen (7.1). */
  isNew?: boolean;
  /**
   * Name of the flow this receipt is linked to, when it is linked. The list
   * resolves it once for every row (see `useLinkedFlowNames`) rather than each
   * row subscribing to the flow store.
   */
  linkedTo?: string;
}

/**
 * What the badge says. `linkedTo` is the flow the receipt is attached to, which
 * the list resolves through `useLinkedFlowNames` (the payload carries only the
 * schedule id). It is optional on purpose: flows may not have hydrated yet, and
 * a receipt can outlive the flow it was linked to, so the bare wording is the
 * fallback rather than an error state.
 */
export function attachmentLabel(
  state: Exclude<ReceiptAttachmentState, 'unattached'>,
  linkedTo?: string,
): string {
  if (state === 'resolved') {
    return linkedTo ? `Resolved: ${linkedTo}` : 'Resolved';
  }
  return linkedTo ? `Linked to ${linkedTo}` : 'Linked';
}

const ReceiptListItem: React.FC<ReceiptListItemProps> = ({
  receipt,
  onClick,
  isNew = false,
  linkedTo,
}) => {
  const dateFormat = useDateFormatPreference();
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);

  useEffect(() => {
    if (receipt.pst !== 'C' || !receipt.thumb) return;
    let cancelled = false;
    void receiptApiService
      .getThumbnailUrl(receipt.bgt, receipt.id)
      .then((url) => {
        if (!cancelled) setThumbnailUrl(url);
      });
    return () => {
      cancelled = true;
    };
  }, [receipt.bgt, receipt.id, receipt.pst, receipt.thumb]);

  if (receipt.pst === 'P') {
    return (
      <IonItem lines="none" data-testid="receipt-processing-card">
        <IonSpinner slot="start" />
        <IonLabel>
          <h2>Reading receipt…</h2>
          <p>This usually takes a few seconds</p>
        </IonLabel>
        <span slot="end">
          <IconButton
            ionIcon={chevronForwardOutline}
            ariaLabel="Open receipt"
            onClick={onClick}
            className="eb-list-row-chevron"
          />
        </span>
      </IonItem>
    );
  }

  const state = attachmentState(receipt);
  return (
    <IonItem
      lines="none"
      data-testid="receipt-row"
      data-receipt-id={receipt.id}
    >
      {thumbnailUrl ? (
        <img
          slot="start"
          src={thumbnailUrl}
          alt=""
          className="receipt-row-thumbnail"
        />
      ) : (
        <div slot="start" className="receipt-row-thumbnail-placeholder" />
      )}
      <IonLabel className="ion-text-wrap">
        <h2>{receipt.mer ?? 'Unknown merchant'}</h2>
        <p>
          {receipt.dt
            ? DateUtils.formatDate(new Date(receipt.dt), dateFormat)
            : 'No date'}
          {' · '}
          {receipt.lineCount > 0
            ? `${receipt.lineCount} items`
            : 'Not itemized'}
        </p>
        {/* Status chips wrap on their own line under the meta, so they never
            crowd the amount off the row when several apply at once (a freshly
            re-scanned duplicate can show New + Possible duplicate + Not linked). */}
        <div className="receipt-row-badges">
          {isNew && (
            <IonBadge
              color="primary"
              className="receipt-badge"
              data-testid="badge-new"
            >
              New
            </IonBadge>
          )}
          {receipt.pst === 'F' && (
            <IonBadge
              color="danger"
              className="receipt-badge"
              data-testid="badge-failed"
            >
              Scan failed
            </IonBadge>
          )}
          {receipt.pst === 'C' && receipt.dupeOf && (
            <IonBadge
              color="warning"
              className="receipt-badge"
              data-testid="badge-duplicate"
            >
              Possible duplicate
            </IonBadge>
          )}
          {/* An unlinked receipt shows NO badge (owner, 2026-08-07). Linking is
              optional: plenty of people scan receipts only for the reports,
              shopping lists, and recipe costs, and stamping "Not linked" on
              every row read as a standing warning about something they never
              asked for. A badge now appears only when there IS a link, and it
              names what the receipt is linked to. */}
          {state !== 'unattached' && (
            <IonBadge
              color="success"
              className="receipt-badge"
              data-testid="badge-attachment"
            >
              {attachmentLabel(state, linkedTo)}
            </IonBadge>
          )}
        </div>
      </IonLabel>
      <IonNote slot="end" className="receipt-row-amount">
        {formatCents(receipt.tot, receipt.cur)}
      </IonNote>
      <span slot="end">
        <IconButton
          ionIcon={chevronForwardOutline}
          ariaLabel={`Open ${receipt.mer ?? 'receipt'}`}
          onClick={onClick}
          className="eb-list-row-chevron"
        />
      </span>
    </IonItem>
  );
};

export default ReceiptListItem;
