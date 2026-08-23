/**
 * Add to a list from a recipe or a past receipt (shopping-list + recipes plan,
 * Section 11; D16). ONE drop surface for BOTH sources, mirroring the drag-and-
 * drop primitive: the user picks one or more recipes OR one or more previously
 * scanned receipts, and on save they are merged-by-canonical into the open list
 * (recipes scaled by servings, receipts used as-is) by `add-recipes` /
 * `add-receipts`. The list detail then refetches and prices the merged items in
 * the viewer's context (D8).
 *
 * Why a sheet, not literal HTML5 drag: this is the touch-first equivalent of
 * "drag a recipe / receipt onto the list" - a single combine action that ends in
 * the same backend materialize primitive, reachable on phone and desktop.
 *
 * Async `onConfirm*` throws on failure so StandardModalLayout surfaces it and
 * keeps the sheet open (CLAUDE.md modal pattern); only product receipts (parsed
 * with line items) are offered, since a still-parsing receipt has nothing to add.
 */

import React, { useEffect, useState } from 'react';
import {
  IonItem,
  IonLabel,
  IonList,
  IonCheckbox,
  IonNote,
  IonSegment,
  IonSegmentButton,
  IonText,
} from '@ionic/react';
import { DateUtils, NumberUtils } from '@my-eb-app/shared';
import type { DateFormatType } from '@my-eb-app/shared';
import { useDateFormatPreference } from '@/core/contexts/DateFormatContext';
import type { Recipe, Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useRecipes } from '@/features/recipes/hooks/useRecipes';
import { useReceipts } from '@/features/receipts/hooks/useReceipts';

type Source = 'recipes' | 'receipts';

interface AddToListSheetProps {
  isOpen: boolean;
  onClose: () => void;
  budgetId: string;
  /** Materialize the chosen recipes (each scaled by servings = 1) onto the list.
   * Throws on failure (StandardModalLayout shows it). */
  onConfirmRecipes: (
    recipes: Array<{ recipeId: string; scale?: number }>,
  ) => Promise<unknown>;
  /** Materialize the chosen receipts' product lines onto the list. Throws on
   * failure. */
  onConfirmReceipts: (receiptIds: string[]) => Promise<unknown>;
}

/** A receipt is a usable drop source only once it has parsed product lines. */
function isReceiptSelectable(r: Receipt): boolean {
  return r.pst === 'C' && (r.lineCount ?? 0) > 0;
}

/** A short label for a receipt row: merchant + date + total. */
function receiptLabel(r: Receipt): string {
  return r.mer?.trim() || 'Receipt';
}

function receiptSubLabel(
  r: Receipt,
  dateFormat: DateFormatType,
): string | null {
  const parts: string[] = [];
  if (r.dt) parts.push(DateUtils.formatDate(new Date(r.dt), dateFormat));
  if (r.tot !== undefined)
    parts.push(NumberUtils.formatCurrency(r.tot, r.cur ?? 'USD'));
  return parts.length > 0 ? parts.join(' · ') : null;
}

const AddToListSheet: React.FC<AddToListSheetProps> = ({
  isOpen,
  onClose,
  budgetId,
  onConfirmRecipes,
  onConfirmReceipts,
}) => {
  const dateFormat = useDateFormatPreference();
  const [source, setSource] = useState<Source>('recipes');
  const [selectedRecipes, setSelectedRecipes] = useState<Set<string>>(
    new Set(),
  );
  const [selectedReceipts, setSelectedReceipts] = useState<Set<string>>(
    new Set(),
  );

  // Self-contained data: the recipes + receipts of this budget. Loaded lazily;
  // the hooks render from their reconciled stores so they stay live.
  const { recipes, isLoading: recipesLoading } = useRecipes(budgetId);
  const { receipts, isLoading: receiptsLoading } = useReceipts(budgetId);

  // Reset the selection each time the sheet opens.
  useEffect(() => {
    if (!isOpen) return;
    setSource('recipes');
    setSelectedRecipes(new Set());
    setSelectedReceipts(new Set());
  }, [isOpen]);

  const activeRecipes = (recipes ?? []).filter((r: Recipe) => !r.arch);
  const productReceipts = (receipts ?? []).filter(isReceiptSelectable);

  const toggle = (set: Set<string>, id: string): Set<string> => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  const count =
    source === 'recipes' ? selectedRecipes.size : selectedReceipts.size;

  const handleSave = async () => {
    if (source === 'recipes') {
      if (selectedRecipes.size === 0) return;
      await onConfirmRecipes(
        [...selectedRecipes].map((recipeId) => ({ recipeId })),
      );
    } else {
      if (selectedReceipts.size === 0) return;
      await onConfirmReceipts([...selectedReceipts]);
    }
    onClose();
  };

  const isLoading = source === 'recipes' ? recipesLoading : receiptsLoading;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Add to list"
      onSave={handleSave}
      saveDisabled={count === 0}
    >
      <IonSegment
        value={source}
        onIonChange={(e) => setSource((e.detail.value as Source) ?? 'recipes')}
        aria-label="Add from"
      >
        <IonSegmentButton value="recipes">
          <IonLabel>Recipes</IonLabel>
        </IonSegmentButton>
        <IonSegmentButton value="receipts">
          <IonLabel>Past receipts</IonLabel>
        </IonSegmentButton>
      </IonSegment>

      {source === 'recipes' ? (
        isLoading && activeRecipes.length === 0 ? (
          <IonText color="medium" className="add-to-list__hint">
            <p>Loading recipes...</p>
          </IonText>
        ) : activeRecipes.length === 0 ? (
          <IonText color="medium" className="add-to-list__hint">
            <p>
              No recipes yet. Create a recipe, then add its ingredients to a
              list in one tap.
            </p>
          </IonText>
        ) : (
          <IonList>
            {activeRecipes.map((r) => (
              <IonItem key={r.id} lines="none">
                <IonCheckbox
                  slot="start"
                  checked={selectedRecipes.has(r.id)}
                  aria-label={`Select ${r.title}`}
                  onIonChange={() =>
                    setSelectedRecipes((prev) => toggle(prev, r.id))
                  }
                />
                <IonLabel>
                  {r.title}
                  {r.ingredientCount > 0 && (
                    <IonNote className="add-to-list__sub">
                      {' '}
                      {r.ingredientCount}{' '}
                      {r.ingredientCount === 1 ? 'ingredient' : 'ingredients'}
                    </IonNote>
                  )}
                </IonLabel>
              </IonItem>
            ))}
          </IonList>
        )
      ) : isLoading && productReceipts.length === 0 ? (
        <IonText color="medium" className="add-to-list__hint">
          <p>Loading receipts...</p>
        </IonText>
      ) : productReceipts.length === 0 ? (
        <IonText color="medium" className="add-to-list__hint">
          <p>
            No scanned receipts yet. Scan a receipt and you can re-add what you
            bought in one tap.
          </p>
        </IonText>
      ) : (
        <IonList>
          {productReceipts.map((r) => {
            const sub = receiptSubLabel(r, dateFormat);
            return (
              <IonItem key={r.id} lines="none">
                <IonCheckbox
                  slot="start"
                  checked={selectedReceipts.has(r.id)}
                  aria-label={`Select ${receiptLabel(r)}`}
                  onIonChange={() =>
                    setSelectedReceipts((prev) => toggle(prev, r.id))
                  }
                />
                <IonLabel>
                  {receiptLabel(r)}
                  {sub && (
                    <IonNote className="add-to-list__sub"> {sub}</IonNote>
                  )}
                </IonLabel>
              </IonItem>
            );
          })}
        </IonList>
      )}
    </StandardModalLayout>
  );
};

export default AddToListSheet;
