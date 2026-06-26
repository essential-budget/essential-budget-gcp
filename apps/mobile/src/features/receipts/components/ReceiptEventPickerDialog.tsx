/**
 * Receipt association event re-target picker (association plan, D3 / slice 5c).
 *
 * A narrow `StandardModalLayout` sub-dialog opened from a proposal card header:
 * it lets the user move that Item's bucket from its date-derived default event to
 * another of the Item's open events. Per D3 it keeps re-targeting out of the way -
 * it opens showing only the date-matched default with a "Show more" control that
 * reveals the rest of the Item's open events (past and future). When there is no
 * date-matched default (the bucket that blocks Confirm), it opens already expanded
 * so the user can pick straight away.
 *
 * The candidate events come from the server's proposal (`bucket.events`), which is
 * exactly the set the confirm commit accepts as a per-bucket override, so a pick
 * here never diverges from what the server validates. Selection is immediate (tap
 * an event -> the dialog reports the choice and closes); there is no Save button.
 */

import React, { useEffect, useState } from 'react';
import { IonIcon, IonItem, IonLabel, IonList, IonNote } from '@ionic/react';
import { checkmarkOutline } from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { ProposedEvent } from '@my-eb-app/shared/schemas/budget-tracker';
import '../receipts.scss';

interface ReceiptEventPickerDialogProps {
  isOpen: boolean;
  onClose: () => void;
  itemNm: string;
  /** The Item's open events (server-provided re-target candidates, sorted). */
  candidates: ProposedEvent[];
  /** The currently-targeted event (default or a prior override), or null. */
  selected: ProposedEvent | null;
  /** The date-derived default; shown alone until "Show more" (null when none). */
  defaultEvent: ProposedEvent | null;
  onSelect: (schId: string, pos: number) => void;
}

const isSame = (a: ProposedEvent | null, b: ProposedEvent): boolean =>
  !!a && a.schId === b.schId && a.pos === b.pos;

const ReceiptEventPickerDialog: React.FC<ReceiptEventPickerDialogProps> = ({
  isOpen,
  onClose,
  itemNm,
  candidates,
  selected,
  defaultEvent,
  onSelect,
}) => {
  // Open collapsed (just the date-matched default) when one exists; open expanded
  // when there is no default, so a blocked bucket is one tap from a choice.
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (isOpen) setExpanded(!defaultEvent);
  }, [isOpen, defaultEvent]);

  const visible = expanded
    ? candidates
    : candidates.filter((c) => isSame(defaultEvent, c));
  const hasMore = !expanded && candidates.length > visible.length;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      hideSave
      title={`Choose event for ${itemNm}`}
    >
      <IonList data-testid="event-picker-list">
        {visible.map((e) => (
          <IonItem
            key={`${e.schId}:${e.pos}`}
            button
            detail={false}
            onClick={() => onSelect(e.schId, e.pos)}
            data-testid={`event-option-${e.schId}-${e.pos}`}
          >
            <IonLabel>
              {e.label || e.dueOn}
              <IonNote className="receipt-event-picker__date">
                {e.dueOn}
              </IonNote>
            </IonLabel>
            {isSame(selected, e) && (
              <IonIcon
                slot="end"
                icon={checkmarkOutline}
                aria-label="Selected"
                data-testid={`event-selected-${e.schId}-${e.pos}`}
              />
            )}
          </IonItem>
        ))}
        {candidates.length === 0 && (
          <IonItem lines="none">
            <IonLabel>No open events to choose from.</IonLabel>
          </IonItem>
        )}
      </IonList>
      {hasMore && (
        <button
          type="button"
          className="receipt-event-picker__more"
          onClick={() => setExpanded(true)}
          data-testid="event-picker-show-more"
        >
          Show more events
        </button>
      )}
    </StandardModalLayout>
  );
};

export default ReceiptEventPickerDialog;
