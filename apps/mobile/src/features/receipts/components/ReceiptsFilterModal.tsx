/**
 * Receipts list filter + sort sheet (receipt plan 1, 7.4). Mirrors the History
 * tab's filter pattern: a draft built locally, applied on demand; the list then
 * fetches server-side (see useReceipts + ReceiptApiService.queryList). Sort:
 * date (default) / amount / merchant, direction-toggleable. Filters: linking
 * (attachment) state, merchant, Paid-from account, not-itemized, needs-review.
 */

import React, { useEffect, useState } from 'react';
import {
  IonButton,
  IonInput,
  IonItem,
  IonList,
  IonSelect,
  IonSelectOption,
  IonToggle,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import InfoPopover from '@/core/components/InfoPopover';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { Account } from '@my-eb-app/shared/types/budget-tracker';
import type { ReceiptListQuery } from '../services/ReceiptApiService';
import '../receipts.scss';

interface ReceiptsFilterModalProps {
  isOpen: boolean;
  onClose: () => void;
  query: ReceiptListQuery;
  onApply: (query: ReceiptListQuery) => void;
}

/** Direction label that reads naturally for the chosen sort field. */
function dirLabel(sort: ReceiptListQuery['sort'], dir: 'asc' | 'desc'): string {
  if (sort === 'amount')
    return dir === 'desc' ? 'Highest first' : 'Lowest first';
  if (sort === 'merchant') return dir === 'desc' ? 'Z to A' : 'A to Z';
  return dir === 'desc' ? 'Newest first' : 'Oldest first';
}

const ReceiptsFilterModal: React.FC<ReceiptsFilterModalProps> = ({
  isOpen,
  onClose,
  query,
  onApply,
}) => {
  const { budgetTrackerService } = useApp();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [draft, setDraft] = useState<ReceiptListQuery>(query);

  // Re-seed the draft whenever the sheet opens, so an edit the user backed out
  // of does not persist into the next open.
  useEffect(() => {
    if (isOpen) setDraft(query);
  }, [isOpen, query]);

  useEffect(() => {
    const sub = budgetTrackerService.accounts$.subscribe(
      (next: Account[] | null) => setAccounts(next ?? []),
    );
    return () => sub.unsubscribe();
  }, [budgetTrackerService]);

  const set = (patch: Partial<ReceiptListQuery>) =>
    setDraft((d) => ({ ...d, ...patch }));

  const sortedAccounts = [...accounts].sort(
    (a, b) => (a.sort ?? 0) - (b.sort ?? 0),
  );

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Filter and sort"
      hideSave
    >
      <IonList>
        <IonItem>
          <IonSelect
            label="Sort by"
            interface="popover"
            value={draft.sort ?? 'date'}
            onIonChange={(e) => set({ sort: e.detail.value })}
            data-testid="filter-sort"
          >
            <IonSelectOption value="date">Date</IonSelectOption>
            <IonSelectOption value="amount">Amount</IonSelectOption>
            <IonSelectOption value="merchant">Merchant</IonSelectOption>
          </IonSelect>
        </IonItem>
        <IonItem>
          <IonSelect
            label="Order"
            interface="popover"
            value={draft.dir ?? 'desc'}
            onIonChange={(e) => set({ dir: e.detail.value })}
            data-testid="filter-dir"
          >
            <IonSelectOption value="desc">
              {dirLabel(draft.sort, 'desc')}
            </IonSelectOption>
            <IonSelectOption value="asc">
              {dirLabel(draft.sort, 'asc')}
            </IonSelectOption>
          </IonSelect>
        </IonItem>
        <IonItem>
          <IonSelect
            label="Linking"
            interface="popover"
            value={draft.attachment ?? 'any'}
            onIonChange={(e) =>
              set({
                attachment:
                  e.detail.value === 'any' ? undefined : e.detail.value,
              })
            }
            data-testid="filter-attachment"
          >
            <IonSelectOption value="any">Any</IonSelectOption>
            <IonSelectOption value="attached">
              Linked to an event
            </IonSelectOption>
            <IonSelectOption value="resolved">Filed to history</IonSelectOption>
            <IonSelectOption value="unattached">Not linked</IonSelectOption>
          </IonSelect>
          <span slot="end">
            <InfoPopover
              content="Filters receipts by how each one is attached. Linked to an event means it is tied to a planned transaction. Filed to history means it is attached and posted to your history. Not linked means it has no attachment yet."
              iconSize={18}
            />
          </span>
        </IonItem>
        <IonItem>
          <IonInput
            label="Merchant"
            labelPlacement="fixed"
            placeholder="Any"
            value={draft.merchant ?? ''}
            onIonInput={(e) =>
              set({ merchant: e.detail.value?.trim() || undefined })
            }
            data-testid="filter-merchant"
          />
        </IonItem>
        <IonItem>
          <IonSelect
            label="Paid from"
            interface="popover"
            value={draft.account ?? 'any'}
            onIonChange={(e) =>
              set({
                account: e.detail.value === 'any' ? undefined : e.detail.value,
              })
            }
            data-testid="filter-account"
          >
            <IonSelectOption value="any">Any account</IonSelectOption>
            {sortedAccounts.map((a) => (
              <IonSelectOption key={a.id} value={a.id}>
                {a.nm}
              </IonSelectOption>
            ))}
          </IonSelect>
        </IonItem>
        <IonItem>
          <IonToggle
            checked={!!draft.notItemized}
            onIonChange={(e) =>
              set({ notItemized: e.detail.checked || undefined })
            }
            data-testid="filter-not-itemized"
          >
            Not itemized
          </IonToggle>
        </IonItem>
        <IonItem lines="none">
          <IonToggle
            checked={!!draft.review}
            onIonChange={(e) => set({ review: e.detail.checked || undefined })}
            data-testid="filter-needs-review"
          >
            Needs review
          </IonToggle>
        </IonItem>
      </IonList>

      <div className="receipts-filter-actions">
        <IonButton
          expand="block"
          onClick={() => {
            onApply(draft);
            onClose();
          }}
          data-testid="filter-apply"
        >
          Apply
        </IonButton>
        <IonButton
          expand="block"
          fill="clear"
          onClick={() => {
            onApply({});
            onClose();
          }}
          data-testid="filter-clear"
        >
          Clear all
        </IonButton>
      </div>
    </StandardModalLayout>
  );
};

export default ReceiptsFilterModal;
