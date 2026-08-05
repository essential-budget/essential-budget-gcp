/**
 * Create / edit a recipe (shopping-list + recipes plan, sections 6.2, 7.3, 11).
 * One modal for both: absent `recipe` means create, present means edit. It edits
 * the header (title, servings, prep/cook minutes, instructions) AND the
 * ingredient lines together; on save it hands BOTH to the caller, which updates
 * the header and replaces the ingredients wholesale, then refetches the re-priced
 * "cost to make" (the server canonicalizes each free-text line and prices it in
 * the viewer's context, D8/D13).
 *
 * Ingredient entry is deliberately simple free text (like the list's add bar):
 * type a line ("2 cups flour") and the SERVER parses the amount, the unit and
 * the product out of it with the same `parseIngredientLine` the URL import and
 * the AI scan use, then clamps the product to the canonical taxonomy. One
 * parser, one canonicalizer, no client-side fork. The line is sent as both `nm`
 * and `raw`, and the editor re-renders from `raw`, so what the user typed comes
 * back verbatim. Async `onSave` throws on failure so StandardModalLayout
 * surfaces it and keeps the modal open (CLAUDE.md modal pattern).
 */

import React, { useEffect, useState } from 'react';
import {
  IonButton,
  IonIcon,
  IonInput,
  IonItem,
  IonList,
  IonNote,
  IonReorder,
  IonReorderGroup,
  IonTextarea,
  type ItemReorderEventDetail,
} from '@ionic/react';
import { addOutline, closeOutline } from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import type {
  Recipe,
  RecipeDetail,
  RecipeIngredientInput,
  UpdateRecipe,
} from '@my-eb-app/shared/schemas/budget-tracker';

interface RecipeEditorProps {
  isOpen: boolean;
  onClose: () => void;
  /** The recipe being edited (header), or undefined to create a new one. */
  recipe?: Recipe;
  /** The loaded ingredients to pre-fill when editing (omit for create). */
  ingredients?: RecipeDetail['ingredients'];
  /**
   * Save handler. For create, `recipe` is undefined and the caller creates then
   * replaces ingredients; for edit it patches the header + replaces ingredients.
   * `ver` is the loaded recipe version for optimistic concurrency (undefined on
   * create). Throws on failure (StandardModalLayout shows it).
   */
  onSave: (
    header: UpdateRecipe & { title: string },
    ingredients: RecipeIngredientInput[],
    ver?: number,
  ) => Promise<unknown>;
}

/** A line as edited: the typed text plus a stable key for the reorder list. */
interface EditLine {
  key: string;
  text: string;
}

let lineSeq = 0;
const newLine = (text = ''): EditLine => ({ key: `line-${lineSeq++}`, text });

/** Render a stored ingredient back to an editable line (qty + unit + name). */
function ingredientToText(i: RecipeDetail['ingredients'][number]): string {
  if (i.raw && i.raw.trim()) return i.raw;
  const parts = [
    i.qty && i.qty !== 1 ? String(i.qty) : '',
    i.unit ?? '',
    i.nm,
  ].filter((p) => p && p.trim());
  return parts.join(' ');
}

/** Optional numeric field: '' clears it (null patch), a value sets it. */
function numField(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

const RecipeEditor: React.FC<RecipeEditorProps> = ({
  isOpen,
  onClose,
  recipe,
  ingredients,
  onSave,
}) => {
  const [title, setTitle] = useState('');
  const [servings, setServings] = useState('');
  const [prep, setPrep] = useState('');
  const [cook, setCook] = useState('');
  const [instructions, setInstructions] = useState('');
  const [lines, setLines] = useState<EditLine[]>([newLine()]);

  // Re-seed from the recipe each time the modal opens.
  useEffect(() => {
    if (!isOpen) return;
    setTitle(recipe?.title ?? '');
    setServings(recipe?.serv !== undefined ? String(recipe.serv) : '');
    setPrep(recipe?.prep !== undefined ? String(recipe.prep) : '');
    setCook(recipe?.cook !== undefined ? String(recipe.cook) : '');
    setInstructions(recipe?.instr ?? '');
    const seeded = (ingredients ?? []).map((i) => newLine(ingredientToText(i)));
    setLines(seeded.length > 0 ? seeded : [newLine()]);
  }, [isOpen, recipe, ingredients]);

  const setLineText = (key: string, text: string) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, text } : l)));
  const addLine = () => setLines((prev) => [...prev, newLine()]);
  const removeLine = (key: string) =>
    setLines((prev) => {
      const next = prev.filter((l) => l.key !== key);
      return next.length > 0 ? next : [newLine()];
    });
  const handleReorder = (e: CustomEvent<ItemReorderEventDetail>) =>
    setLines((prev) => {
      const next = [...prev];
      const [moved] = next.splice(e.detail.from, 1);
      next.splice(e.detail.to, 0, moved);
      e.detail.complete();
      return next;
    });

  const handleSave = async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;

    // The header: send the title, and null-or-value for the optional fields so a
    // cleared field is dropped server-side.
    const header: UpdateRecipe & { title: string } = {
      title: trimmedTitle,
      serv: numField(servings),
      prep: numField(prep),
      cook: numField(cook),
      instr: instructions.trim() === '' ? null : instructions.trim(),
    };

    // Ingredient lines -> entries the server canonicalizes (keep the raw text;
    // the backend parses qty/unit/name). Blank lines are dropped.
    const entries: RecipeIngredientInput[] = lines
      .map((l) => l.text.trim())
      .filter((t) => t.length > 0)
      .map((t) => ({ nm: t, raw: t }));

    await onSave(header, entries, recipe?.ver);
    onClose();
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={recipe ? 'Edit Recipe' : 'New Recipe'}
      onSave={handleSave}
      saveDisabled={title.trim().length === 0}
    >
      <IonList inset={true}>
        <IonItem lines="none">
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Title"
              info="The name of the recipe. It shows in your recipe list and on the shopping list when you add this recipe."
            />
            <IonInput
              className="no-underline"
              value={title}
              placeholder="Weeknight pasta"
              aria-label="Recipe title"
              onIonInput={(e) => setTitle(e.detail.value ?? '')}
            />
          </div>
        </IonItem>
        <IonItem lines="none">
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Servings"
              info="How many servings the recipe makes. The app divides the cost to make by this number to show a cost per serving."
            />
            <IonInput
              className="no-underline"
              type="number"
              inputmode="numeric"
              min="1"
              value={servings}
              aria-label="Servings"
              onIonInput={(e) => setServings(e.detail.value ?? '')}
            />
          </div>
        </IonItem>
        <IonItem lines="none">
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Prep minutes"
              info="Hands-on time to prepare the recipe, in minutes. Optional."
            />
            <IonInput
              className="no-underline"
              type="number"
              inputmode="numeric"
              min="0"
              value={prep}
              aria-label="Prep minutes"
              onIonInput={(e) => setPrep(e.detail.value ?? '')}
            />
          </div>
        </IonItem>
        <IonItem lines="none">
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Cook minutes"
              info="Time the recipe spends cooking, in minutes. Optional."
            />
            <IonInput
              className="no-underline"
              type="number"
              inputmode="numeric"
              min="0"
              value={cook}
              aria-label="Cook minutes"
              onIonInput={(e) => setCook(e.detail.value ?? '')}
            />
          </div>
        </IonItem>
      </IonList>

      <IonItem lines="none">
        <div style={{ width: '100%' }}>
          <FieldLabel
            label="Ingredients"
            info="List one ingredient per line, such as 2 cups flour. The app reads the amount, the unit and the product from the line, so it can price the portion the recipe uses against what you pay for that product."
          />
          <IonNote>One per line, e.g. &quot;2 cups flour&quot;</IonNote>
        </div>
      </IonItem>
      <IonList>
        <IonReorderGroup disabled={false} onIonItemReorder={handleReorder}>
          {lines.map((line, idx) => (
            <IonItem key={line.key} lines="none">
              {/* Drag handle on the left (start), so it reads as "grab here to
                  reorder" ahead of the line, with the remove control on the right. */}
              <IonReorder slot="start" />
              <IonInput
                className="no-underline"
                value={line.text}
                placeholder="2 cups flour"
                aria-label={`Ingredient ${idx + 1}`}
                onIonInput={(e) => setLineText(line.key, e.detail.value ?? '')}
              />
              <IonButton
                slot="end"
                fill="clear"
                color="medium"
                aria-label={`Remove ingredient ${idx + 1}`}
                onClick={() => removeLine(line.key)}
              >
                <IonIcon slot="icon-only" icon={closeOutline} />
              </IonButton>
            </IonItem>
          ))}
        </IonReorderGroup>
      </IonList>
      <IonButton fill="clear" onClick={addLine} aria-label="Add ingredient">
        <IonIcon slot="start" icon={addOutline} />
        Add ingredient
      </IonButton>

      <IonList inset={true}>
        <IonItem lines="none">
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Instructions"
              info="The cooking steps. They are saved with the recipe and shown when you open it. Optional."
            />
            <IonTextarea
              className="no-underline"
              autoGrow
              value={instructions}
              placeholder="Bring a pot of water to a boil..."
              aria-label="Instructions"
              onIonInput={(e) => setInstructions(e.detail.value ?? '')}
            />
          </div>
        </IonItem>
      </IonList>
    </StandardModalLayout>
  );
};

export default RecipeEditor;
