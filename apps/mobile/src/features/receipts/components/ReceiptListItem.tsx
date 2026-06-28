/**
 * One receipt row (receipt plan 1, 7.4): merchant, date, total, thumbnail,
 * parse-state indicator, item-count chip ("12 items" / "Not itemized"),
 * attachment badge (attached / resolved / unattached), review badge.
 * Rendered from list data only - zero extra fetches per row except the
 * lazily loaded thumbnail object URL.
 */

import React, { useEffect, useState } from 'react';
import { IonBadge, IonItem, IonLabel, IonNote, IonSpinner } from '@ionic/react';
import { chevronForwardOutline } from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';
import { formatCents } from './ItemizeReceiptDialog';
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
}

const ATTACHMENT_LABEL: Record<ReceiptAttachmentState, string> = {
  resolved: 'Resolved',
  attached: 'Linked',
  unattached: 'Not linked',
};

const ReceiptListItem: React.FC<ReceiptListItemProps> = ({
  receipt,
  onClick,
  isNew = false,
}) => {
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
    <IonItem lines="none" data-testid="receipt-row">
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
          {receipt.dt ? new Date(receipt.dt).toLocaleDateString() : 'No date'}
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
          {receipt.pst === 'C' && receipt.review && !receipt.dupeOf && (
            <IonBadge
              color="warning"
              className="receipt-badge"
              data-testid="badge-review"
            >
              Review
            </IonBadge>
          )}
          {/* The default "Not linked" state carries no Ionic color so the muted
              outline (transparent --background) actually applies - a colored
              badge sets its background directly via :host(.ion-color) and would
              override it. Linked/Resolved keep the filled success color. */}
          <IonBadge
            color={state === 'unattached' ? undefined : 'success'}
            className={
              state === 'unattached'
                ? 'receipt-badge receipt-badge--muted'
                : 'receipt-badge'
            }
            data-testid="badge-attachment"
          >
            {ATTACHMENT_LABEL[state]}
          </IonBadge>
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
