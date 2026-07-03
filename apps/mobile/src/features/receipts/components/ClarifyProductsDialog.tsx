/**
 * Post-scan product clarification dialog: the scan left some lines without a
 * confident taxonomy canonical (`other` or none). The user types clearer
 * names; Save persists every submitted name as its line's display name and
 * asks AI to re-match the UNCLEAR lines onto the taxonomy. Auto-presented
 * (once) when a freshly scanned receipt opens with unclear lines; also opened
 * manually from the receipt page's banner, which is available for ANY receipt
 * with product lines so a fully-recognized scan can still be renamed (the
 * dialog reads "Rename Products" with no Group 1 when nothing is unclear).
 *
 * Its own mutation, deliberately OUTSIDE the page's edit/draft session:
 * clarifying is part of finishing the scan, not editing the receipt.
 *
 * Group 1 ("need a clearer name"): the unclear lines - always submitted, so
 * even an untouched row gets a fresh AI attempt. Group 2 (optional): every
 * other product line, renamable for display only (their canonicals are left
 * alone; submitted only when actually changed). User-typed names never feed
 * community pricing: the save marks the receipt user-corrected, which
 * excludes it from contribution entirely.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { IonInput, IonItem, IonLabel, IonList, IonNote } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useAppToast } from '@/core/hooks/useAppToast';
import type {
  Receipt,
  ReceiptLineItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';
import '../receipts.scss';

interface ClarifyProductsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  budgetId: string;
  receipt: Receipt;
  lines: ReceiptLineItem[];
  /** Fires with the updated receipt after a successful save. */
  onSaved: (receipt: Receipt) => void;
}

/** A line the scan could not confidently place on the taxonomy. */
export function isUnclearLine(l: ReceiptLineItem): boolean {
  return !l.disc && (!l.prod || l.prod === 'other');
}

const ClarifyProductsDialog: React.FC<ClarifyProductsDialogProps> = ({
  isOpen,
  onClose,
  budgetId,
  receipt,
  lines,
  onSaved,
}) => {
  const { requestOrThrow } = useApiRequest();
  const { presentSuccess, presentInfo } = useAppToast();
  const [names, setNames] = useState<Record<string, string>>({});

  const unclear = useMemo(() => lines.filter(isUnclearLine), [lines]);
  const others = useMemo(
    () => lines.filter((l) => !l.disc && !!l.prod && l.prod !== 'other'),
    [lines],
  );

  // Seed the inputs once per open from the current display names.
  useEffect(() => {
    if (!isOpen) return;
    const seeded: Record<string, string> = {};
    for (const l of [...unclear, ...others]) {
      seeded[l.id] = l.nm ?? l.raw;
    }
    setNames(seeded);
    // Deliberately keyed on isOpen alone: seed only when the dialog opens
    // (line-prop churn while typing must never re-seed the inputs).
  }, [isOpen]);

  const handleSave = async () => {
    // Every unclear line is submitted (a retry on an untouched name is cheap
    // and can succeed - the clarify model sees only the text); renames only
    // when actually changed. Empty names fall back to the current one.
    const products: Array<{ id: string; nm: string }> = [];
    for (const l of unclear) {
      const nm = (names[l.id] ?? '').trim() || (l.nm ?? l.raw);
      products.push({ id: l.id, nm });
    }
    for (const l of others) {
      const nm = (names[l.id] ?? '').trim();
      if (nm && nm !== (l.nm ?? l.raw)) products.push({ id: l.id, nm });
    }
    if (products.length === 0) {
      onClose();
      return;
    }

    const { receipt: updated, results } = await requestOrThrow(
      (opts) =>
        receiptApiService.clarifyProducts(
          budgetId,
          receipt.id,
          products,
          receipt.ver,
          opts,
        ),
      {
        context: 'clarify products',
        awaitSSEConfirmation: true,
        showErrorToast: false,
      },
    );

    const matched = results.filter((r) => r.prod !== null).length;
    if (results.length === 0) {
      presentSuccess('Product names updated.');
    } else if (matched === results.length) {
      presentSuccess(
        `Matched ${matched} ${matched === 1 ? 'product' : 'products'}.`,
      );
    } else if (matched > 0) {
      presentSuccess(
        `Matched ${matched} of ${results.length}. The other names were saved - try different words.`,
      );
    } else {
      presentInfo(
        "Couldn't match these to known products yet. The names were saved - try different words.",
      );
    }
    onSaved(updated);
    onClose();
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={unclear.length > 0 ? 'Clarify Products' : 'Rename Products'}
      onSave={handleSave}
    >
      <IonList>
        {unclear.length > 0 && (
          <>
            <div className="receipt-clarify__head">
              <FieldLabel
                label={`${unclear.length} ${unclear.length === 1 ? 'product needs' : 'products need'} a clearer name`}
                info="The scan couldn't confidently tell what these are. Type what the product actually is (for example 'shower curtain rings') and AI will match it to a known product for price tracking."
              />
            </div>
            {unclear.map((l) => (
              <IonItem key={l.id} lines="none">
                <IonLabel>
                  <IonNote className="receipt-clarify__raw">{l.raw}</IonNote>
                  <IonInput
                    className="no-underline receipt-field__input"
                    aria-label={`Clarify ${l.nm ?? l.raw}`}
                    data-testid={`clarify-input-${l.id}`}
                    value={names[l.id] ?? ''}
                    onIonInput={(e) =>
                      setNames((prev) => ({
                        ...prev,
                        [l.id]: e.detail.value ?? '',
                      }))
                    }
                  />
                </IonLabel>
              </IonItem>
            ))}
          </>
        )}
        {others.length > 0 && (
          <>
            <div className="receipt-clarify__head">
              <FieldLabel
                label={
                  unclear.length > 0
                    ? 'Rename other products (optional)'
                    : 'Rename products (optional)'
                }
                info="These were recognized. You can still give any of them a friendlier display name; renaming never changes what product it is."
              />
            </div>
            {others.map((l) => (
              <IonItem key={l.id} lines="none">
                <IonLabel>
                  <IonNote className="receipt-clarify__raw">{l.raw}</IonNote>
                  <IonInput
                    className="no-underline receipt-field__input"
                    aria-label={`Rename ${l.nm ?? l.raw}`}
                    data-testid={`rename-input-${l.id}`}
                    value={names[l.id] ?? ''}
                    onIonInput={(e) =>
                      setNames((prev) => ({
                        ...prev,
                        [l.id]: e.detail.value ?? '',
                      }))
                    }
                  />
                </IonLabel>
              </IonItem>
            ))}
          </>
        )}
      </IonList>
    </StandardModalLayout>
  );
};

export default ClarifyProductsDialog;
