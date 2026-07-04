/**
 * Post-scan product clarification dialog: the scan left some lines without a
 * confident taxonomy canonical (`other` or none). The user types clearer
 * names for those; every other product line can be renamed for display.
 * Auto-presented (once) when a freshly scanned receipt opens with unclear
 * lines; also opened manually from the receipt page's banner, which is
 * available for ANY receipt with product lines so a fully-recognized scan can
 * still be renamed (the dialog reads "Rename Products" with no Group 1 when
 * nothing is unclear).
 *
 * Edits are DRAFTS, exactly like the inline line-items editor: every keystroke reports
 * the full name map up via `onNamesChange` and the page toolbar's single Save
 * persists them with the rest of the receipt (changed unclear names get an AI
 * re-match there), so this dialog has no Save of its own and closing it keeps
 * the edits (the page toolbar's cancel-editing undo arrow discards them).
 *
 * Group 1 ("need a clearer name"): the unclear lines. Group 2 (optional):
 * every other product line, renamable for display only (their canonicals are
 * left alone). User-typed names never feed community pricing: the save marks
 * the receipt user-corrected, which excludes it from contribution entirely.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { IonInput, IonItem, IonList, IonNote } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import type { ReceiptLineItem } from '@my-eb-app/shared/schemas/budget-tracker';
import '../receipts.scss';

interface ClarifyProductsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  lines: ReceiptLineItem[];
  /** The host's in-progress name draft, re-seeded on reopen; null = none. */
  names: Record<string, string> | null;
  /** Fires the full lineId -> typed name map on every edit; the host holds it. */
  onNamesChange: (names: Record<string, string>) => void;
}

/** A line the scan could not confidently place on the taxonomy. */
export function isUnclearLine(l: ReceiptLineItem): boolean {
  return !l.disc && (!l.prod || l.prod === 'other');
}

const ClarifyProductsDialog: React.FC<ClarifyProductsDialogProps> = ({
  isOpen,
  onClose,
  lines,
  names,
  onNamesChange,
}) => {
  const [draft, setDraft] = useState<Record<string, string>>({});
  // Seed ONCE per open (the Itemize pattern): every edit reports up and flows
  // back down as the `names` prop, and a re-seed on that echo would reset the
  // inputs mid-typing.
  const seededRef = useRef(false);

  const unclear = useMemo(() => lines.filter(isUnclearLine), [lines]);
  const others = useMemo(
    () => lines.filter((l) => !l.disc && !!l.prod && l.prod !== 'other'),
    [lines],
  );

  useEffect(() => {
    if (!isOpen) {
      seededRef.current = false;
      return;
    }
    if (seededRef.current) return;
    seededRef.current = true;
    // Current display names, overlaid with the host's in-progress draft so a
    // reopen mid-session shows what the user already typed.
    const seeded: Record<string, string> = {};
    for (const l of [...unclear, ...others]) {
      seeded[l.id] = names?.[l.id] ?? l.nm ?? l.raw;
    }
    setDraft(seeded);
  }, [isOpen, unclear, others, names]);

  const updateName = (id: string, value: string) => {
    const next = { ...draft, [id]: value };
    setDraft(next);
    onNamesChange(next);
  };

  const renderRow = (l: ReceiptLineItem, group: 'clarify' | 'rename') => (
    <IonItem key={l.id} lines="none">
      <div className="receipt-clarify__row">
        <IonNote className="receipt-clarify__raw">{l.raw}</IonNote>
        <IonInput
          className="no-underline receipt-field__input"
          aria-label={`${group === 'clarify' ? 'Clarify' : 'Rename'} ${l.nm ?? l.raw}`}
          data-testid={`${group}-input-${l.id}`}
          value={draft[l.id] ?? ''}
          onIonInput={(e) => updateName(l.id, e.detail.value ?? '')}
        />
      </div>
    </IonItem>
  );

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={unclear.length > 0 ? 'Clarify Products' : 'Rename Products'}
    >
      <IonList>
        {unclear.length > 0 && (
          <>
            <div className="receipt-clarify__head">
              <FieldLabel
                label={`${unclear.length} ${unclear.length === 1 ? 'product needs' : 'products need'} a clearer name`}
                info="The scan couldn't confidently tell what these are. Type what the product actually is (for example 'shower curtain rings') and AI will match it to a known product for price tracking when you save."
              />
            </div>
            {unclear.map((l) => renderRow(l, 'clarify'))}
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
            {others.map((l) => renderRow(l, 'rename'))}
          </>
        )}
      </IonList>
    </StandardModalLayout>
  );
};

export default ClarifyProductsDialog;
