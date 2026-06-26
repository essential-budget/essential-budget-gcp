/**
 * Import a recipe from a web link (shopping-list + recipes plan, sections 8.5,
 * 11; D10). The free, deterministic ingestion path: the user pastes a recipe
 * URL, the server reads the page's embedded schema.org/Recipe JSON-LD and parses
 * the ingredient lines (no AI), then creates the recipe in this budget. Photo /
 * screenshot / scanned-PDF import (a page with no machine-readable recipe) is the
 * separate premium AI scan (Phase 8); when the parse finds nothing the server
 * returns a clear "couldn't read this page" message we surface here.
 *
 * It mirrors `RecipeEditor`'s modal contract: one `StandardModalLayout`, an async
 * `onSave` that THROWS on failure so the layout shows the server's friendly error
 * (no recipe found, disallowed URL, rate limited) and keeps the sheet open
 * (CLAUDE.md modal pattern). The URL is validated client-side first (double
 * validation) with the SAME shared `ImportRecipeUrlSchema` the backend enforces,
 * so an obviously bad link is caught before a round trip.
 */

import React, { useEffect, useState } from 'react';
import { IonItem, IonInput, IonList, IonNote, IonText } from '@ionic/react';
import { ImportRecipeUrlSchema } from '@my-eb-app/shared/schemas/budget-tracker';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';

interface ImportRecipeUrlSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** Import the pasted URL. Throws on failure (StandardModalLayout shows it). */
  onImport: (url: string) => Promise<unknown>;
}

const ImportRecipeUrlSheet: React.FC<ImportRecipeUrlSheetProps> = ({
  isOpen,
  onClose,
  onImport,
}) => {
  const [url, setUrl] = useState('');

  // Reset the field each time the sheet opens.
  useEffect(() => {
    if (isOpen) setUrl('');
  }, [isOpen]);

  const trimmed = url.trim();
  const isValid = ImportRecipeUrlSchema.safeParse({ url: trimmed }).success;

  const handleSave = async () => {
    if (!isValid) return;
    await onImport(trimmed);
    onClose();
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Import from a link"
      onSave={handleSave}
      saveDisabled={!isValid}
    >
      <IonList inset={true}>
        <IonItem lines="none">
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Recipe URL"
              info="Paste a link to a recipe page on the web. We read the page's recipe data to import the ingredients automatically. This works on most popular recipe sites."
            />
            <IonInput
              className="no-underline"
              type="url"
              inputmode="url"
              autocapitalize="off"
              value={url}
              placeholder="https://example.com/recipe"
              aria-label="Recipe URL"
              onIonInput={(e) => setUrl(e.detail.value ?? '')}
            />
          </div>
        </IonItem>
      </IonList>
      <IonText color="medium" className="add-to-list__hint">
        <IonNote>
          Paste a link to a recipe page. We read the recipe and its ingredients,
          priced at your prices. If a page has no readable recipe, enter it by
          hand instead.
        </IonNote>
      </IonText>
    </StandardModalLayout>
  );
};

export default ImportRecipeUrlSheet;
