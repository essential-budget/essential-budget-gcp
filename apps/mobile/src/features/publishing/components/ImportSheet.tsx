/**
 * ImportSheet - clone a published list / import a published recipe into one of the
 * viewer's own budgets (the CONSUMER side of publishing; plan section 8, D8). The
 * other half of the viral loop: a recipient who opened a shared link adds the
 * content to their kitchen, where it prices up locally as they scan.
 *
 * One StandardModalLayout with a target-budget picker: the viewer chooses which of
 * their EDITABLE budgets to import into (the backend gates the write with
 * requireBudgetAccess('edit'), so a view-only budget is not offered). Save calls
 * `onImport(budgetId)` which THROWS on failure - the layout surfaces the error and
 * keeps the sheet open (CLAUDE.md modal rule), so there is no try/catch here. On
 * success the parent navigates to the freshly-created list/recipe.
 *
 * It is generic over lists and recipes: the parent passes `kind` (wording only)
 * and `onImport`; the sheet owns no entity knowledge. The budget list is passed in
 * (already filtered to editable budgets) so this component stays presentational and
 * unit-testable without the app context.
 */

import React, { useEffect, useState } from 'react';
import {
  IonItem,
  IonLabel,
  IonList,
  IonRadio,
  IonRadioGroup,
  IonText,
} from '@ionic/react';
import type { ImportResult } from '@my-eb-app/shared/schemas/budget-tracker';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import '../publishing.scss';

/** A budget the viewer can import into (minimal shape: id + display name). */
export interface ImportTargetBudget {
  id: string;
  nm: string;
}

interface ImportSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** 'list' or 'recipe' - wording only. */
  kind: 'list' | 'recipe';
  /** The viewer's budgets they may import into (editable only). */
  budgets: ImportTargetBudget[];
  /**
   * Import into the chosen budget. Throws on failure (the layout shows it and
   * keeps the sheet open). Returns the new entity so the parent can navigate.
   */
  onImport: (targetBudgetId: string) => Promise<ImportResult>;
}

const ImportSheet: React.FC<ImportSheetProps> = ({
  isOpen,
  onClose,
  kind,
  budgets,
  onImport,
}) => {
  const noun = kind === 'recipe' ? 'recipe' : 'list';

  // Default the selection to the first budget each time the sheet opens (and
  // whenever the available budgets change), so Save is immediately actionable.
  const [selectedBudgetId, setSelectedBudgetId] = useState<string | null>(null);
  useEffect(() => {
    if (isOpen) {
      setSelectedBudgetId(budgets[0]?.id ?? null);
    }
  }, [isOpen, budgets]);

  const handleSave = async () => {
    if (!selectedBudgetId) return;
    await onImport(selectedBudgetId);
    // The parent navigates to the new entity on success; closing is its job too.
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={kind === 'recipe' ? 'Add recipe' : 'Add list'}
      onSave={budgets.length > 0 ? handleSave : undefined}
      hideSave={budgets.length === 0}
    >
      {budgets.length === 0 ? (
        <IonText color="medium" className="publish-sheet__hint">
          <p>
            You need a budget you can edit to add this {noun}. Create one, then
            try again.
          </p>
        </IonText>
      ) : (
        <>
          <IonText color="medium" className="publish-sheet__hint">
            <p>
              Add this {noun} to one of your budgets. We copy the items only;
              the prices fill in from your own receipts.
            </p>
          </IonText>
          <IonRadioGroup
            value={selectedBudgetId}
            onIonChange={(e) => setSelectedBudgetId(e.detail.value)}
          >
            <IonList>
              {budgets.map((b) => (
                <IonItem key={b.id}>
                  <IonRadio value={b.id}>
                    <IonLabel>{b.nm}</IonLabel>
                  </IonRadio>
                </IonItem>
              ))}
            </IonList>
          </IonRadioGroup>
        </>
      )}
    </StandardModalLayout>
  );
};

export default ImportSheet;
