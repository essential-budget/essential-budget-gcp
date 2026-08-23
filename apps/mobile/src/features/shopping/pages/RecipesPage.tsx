/**
 * Recipes screen (shopping-list + recipes plan, sections 7.3, 11; reached from
 * the budget More screen, next to Shopping Lists). Lists the budget's recipes,
 * opens one, and manages them: create, rename, archive/restore, delete. An
 * Active/Archived segment filters the same fetched set; the shared app header's
 * search (the search icon, like PlannerPage) filters by title or ingredient over
 * the server's own-recipe search.
 *
 * It is the recipe analog of `ShoppingListsPage`: it renders from the reconciled
 * `useRecipes` store state (so optimistic create/delete/rename survive refetches,
 * D15) and reuses the same RecipeEditor for both create and edit. Archive /
 * restore reuse the same updateRecipe path as rename, so there is no bespoke
 * mutation code.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router';
import {
  IonButton,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonItemOption,
  IonItemOptions,
  IonItemSliding,
  IonLabel,
  IonList,
  IonNote,
  IonPage,
  IonSegment,
  IonSegmentButton,
  IonText,
} from '@ionic/react';
import {
  addOutline,
  cameraOutline,
  chevronForwardOutline,
  documentOutline,
  imagesOutline,
  linkOutline,
  restaurantOutline,
  scanOutline,
} from 'ionicons/icons';
import { EBToolbar } from '@/core/components/EBToolbar';
import { IconButton } from '@/core/components/IconButton';
import { useSetAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES } from '@/core/features/app/Routes';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useSubscriptionInfo } from '@/core/features/subscription/hooks/useSubscriptionInfo';
import { SubscribeToPremiumModal } from '@/core/features/subscription/components/SubscribeToPremiumModal';
import { isSubscriptionRequiredError } from '@/services/api/apiErrors';
import {
  useReceiptCapture,
  type PreparedReceipt,
} from '@/features/receipts/hooks/useReceiptCapture';
import type {
  Recipe,
  RecipeIngredientInput,
  UpdateRecipe,
} from '@my-eb-app/shared/schemas/budget-tracker';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import { useRecipes } from '@/features/recipes/hooks/useRecipes';
import { recipeApiService } from '@/features/recipes/services/RecipeApiService';
import RecipeEditor from '../components/RecipeEditor';
import ImportRecipeUrlSheet from '../components/ImportRecipeUrlSheet';
import '../components/shopping.scss';

/** The scan source the backend takes (`ScanRecipeSchema`): one base64 image OR
 * a small PDF. A captured receipt-style upload carries `images[]` + an optional
 * `pdfBase64`; for a single recipe scan we send the PDF when present (parsed as
 * a document) else the first image's base64. Returns null if nothing usable was
 * captured. */
function toScanSource(
  prepared: PreparedReceipt | undefined,
): { imageBase64?: string; pdfBase64?: string } | null {
  if (!prepared) return null;
  if (prepared.pdfBase64) return { pdfBase64: prepared.pdfBase64 };
  const first = prepared.images[0];
  return first ? { imageBase64: first.base64 } : null;
}

interface RouteParams {
  budgetId: string;
}

const bySort = (a: Recipe, b: Recipe) => a.sort - b.sort;

const RecipesPage: React.FC = () => {
  const { budgetId } = useParams<RouteParams>();
  const { navigate } = useNavigation();
  const setConfig = useSetAppHeaderConfig();
  const {
    recipes,
    isLoading,
    error,
    reload,
    createRecipe,
    deleteRecipe,
    archiveRecipe,
    importRecipe,
    scanRecipe,
  } = useRecipes(budgetId);
  const { captureFromCamera, pickFromLibrary, pickFiles } = useReceiptCapture();
  const { presentApiError } = useAppToast();
  // Reactive premium gate from the canonical subscription hook (mirrors
  // ShoppingListDetailPage's AI gate).
  const { isPremium } = useSubscriptionInfo();

  const [segment, setSegment] = useState<'active' | 'archived'>('active');
  const [query, setQuery] = useState('');
  // Search runs server-side (title + ingredient FTS); null = not searching.
  const [searchHits, setSearchHits] = useState<Set<string> | null>(null);
  // The create modal (the FAB). Full editing with ingredients happens on the
  // detail page, which has the loaded ingredients; the row's Edit opens it.
  const [creating, setCreating] = useState(false);
  // The free URL-import sheet (paste a recipe link; server parses JSON-LD, D10).
  const [importing, setImporting] = useState(false);
  // The premium AI-scan capture sheet (camera / library / PDF) and the upgrade
  // paywall shown to free users (the conversion surface; section 8.5, D4).
  const [scanSheet, setScanSheet] = useState(false);
  const [showUpgrade, setShowUpgrade] = useState(false);
  // Block re-entry while a scan is uploading + parsing (one AI call at a time).
  const [scanning, setScanning] = useState(false);

  // Server search over the budget's own recipes (title + ingredient FTS). The
  // shared AppHeader debounces keystrokes before calling onSearch, so we fire on
  // each committed query; a `cancelled` flag drops stale responses so the latest
  // query always wins. Matched ids filter the rendered set, so optimistic edits
  // + archive state still apply on top of the cached headers.
  useEffect(() => {
    const q = query.trim();
    if (q === '') {
      setSearchHits(null);
      return;
    }
    let cancelled = false;
    void recipeApiService
      .searchRecipes(budgetId, q)
      .then((hits) => {
        if (!cancelled) setSearchHits(new Set(hits.map((r) => r.id)));
      })
      .catch(() => {
        if (!cancelled) setSearchHits(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [query, budgetId]);

  const { active, archived, matchCount } = useMemo(() => {
    const source = recipes ?? [];
    const all = searchHits
      ? source.filter((r) => searchHits.has(r.id))
      : source;
    return {
      active: all.filter((r) => !r.arch).sort(bySort),
      archived: all.filter((r) => r.arch).sort(bySort),
      matchCount: searchHits ? all.length : 0,
    };
  }, [recipes, searchHits]);

  // Publish search to the shared AppHeader: the search icon + bar live there (the
  // PlannerPage pattern), not in the page body. Only offer search once there are
  // recipes to search; `filteredCount` drives the header's result badge.
  const hasRecipes = (recipes?.length ?? 0) > 0;
  const handleSearch = useCallback((q: string) => setQuery(q), []);
  useEffect(() => {
    setConfig(
      hasRecipes
        ? {
            featureName: 'Recipes',
            onSearch: handleSearch,
            searchQuery: query,
            filteredCount: matchCount,
          }
        : { featureName: 'Recipes' },
    );
  }, [setConfig, hasRecipes, handleSearch, query, matchCount]);

  // Clear the header config on unmount. Kept separate so it does not fire on
  // every keystroke (which would briefly drop the search icon from the header).
  useEffect(() => {
    return () => setConfig({});
  }, [setConfig]);

  const openRecipe = (recipeId: string) =>
    navigate(
      ROUTES.BUDGET_TRACKER_RECIPE_DETAIL.replace(
        ':budgetId',
        budgetId,
      ).replace(':recipeId', recipeId),
    );

  // Create save: create the header then replace its ingredients in one flow.
  // (Editing an existing recipe is done on the detail page, which has the loaded
  // ingredients to pre-fill, so this list page only creates.)
  const handleCreate = async (
    header: UpdateRecipe & { title: string },
    ingredients: RecipeIngredientInput[],
  ) => {
    const created = await createRecipe({
      title: header.title,
      ...(header.serv !== null &&
        header.serv !== undefined && { serv: header.serv }),
      ...(header.prep !== null &&
        header.prep !== undefined && { prep: header.prep }),
      ...(header.cook !== null &&
        header.cook !== undefined && { cook: header.cook }),
      ...(header.instr !== null &&
        header.instr !== undefined &&
        header.instr !== '' && { instr: header.instr }),
    });
    if (ingredients.length > 0) {
      await recipeApiService.replaceIngredients(
        budgetId,
        created.id,
        ingredients,
      );
    }
  };

  // Premium AI scan (section 8.5, D4): the ONE paid ingestion path. Free users
  // tap into the upgrade paywall; premium users open the capture sheet. (The
  // server also enforces `requirePremium`, so a lapsed-premium 403 mid-scan
  // re-routes to the paywall below - the client gate is a fast pre-check.)
  const handleScanTap = () => {
    if (!isPremium) setShowUpgrade(true);
    else setScanSheet(true);
  };

  // Run one scan from the chosen capture source, then open the new recipe. The
  // hook throws on failure with its own toast suppressed, because only this page
  // can tell the two outcomes apart: a premium 403 (lapsed subscription) belongs
  // in the paywall, and EVERY other failure has to reach the user as a toast. A
  // silent branch here would mean an unreadable photo (422), the daily scan limit
  // and an exhausted AI budget (429) all look like the scan never happened.
  const runScan = async (
    capture: () => Promise<PreparedReceipt | null>,
  ): Promise<void> => {
    setScanning(true);
    try {
      const source = toScanSource((await capture()) ?? undefined);
      if (!source) return; // cancelled the picker / unreadable file
      const created = await scanRecipe(source);
      if (created?.id) openRecipe(created.id);
    } catch (err) {
      if (isSubscriptionRequiredError(err)) {
        setShowUpgrade(true);
      } else {
        presentApiError(err, 'scan recipe');
      }
    } finally {
      setScanning(false);
    }
  };

  // Capture sources -> a single PreparedReceipt (the first image, or a PDF).
  const scanFromCamera = () =>
    void runScan(async () => {
      const [image] = await captureFromCamera();
      return image ? { images: [image], src: 'camera' } : null;
    });
  const scanFromLibrary = () =>
    void runScan(async () => (await pickFromLibrary())[0] ?? null);
  const scanFromFile = () =>
    void runScan(async () => (await pickFiles())[0] ?? null);

  const recipeRow = (recipe: Recipe, isActive: boolean) => (
    <IonItemSliding key={recipe.id}>
      {/* The row body does not navigate; opening is the explicit chevron tap (an
          IconButton, matching the home card headers), so it never steals the
          swipe-to-manage gesture. */}
      <IonItem lines="none">
        <IonLabel>{recipe.title}</IonLabel>
        <IonNote slot="end">
          {recipe.ingredientCount}{' '}
          {recipe.ingredientCount === 1 ? 'ingredient' : 'ingredients'}
        </IonNote>
        <span slot="end">
          <IconButton
            ionIcon={chevronForwardOutline}
            ariaLabel={`Open ${recipe.title}`}
            onClick={() => openRecipe(recipe.id)}
            className="eb-list-row-chevron"
          />
        </span>
      </IonItem>
      <IonItemOptions side="end">
        <IonItemOption
          color="medium"
          onClick={() => openRecipe(recipe.id)}
          aria-label={`Edit ${recipe.title}`}
        >
          Edit
        </IonItemOption>
        <IonItemOption
          color="warning"
          onClick={() => void archiveRecipe(recipe.id, isActive, recipe.ver)}
          aria-label={
            isActive ? `Archive ${recipe.title}` : `Restore ${recipe.title}`
          }
        >
          {isActive ? 'Archive' : 'Restore'}
        </IonItemOption>
        <IonItemOption
          color="danger"
          onClick={() => void deleteRecipe(recipe.id)}
          aria-label={`Delete ${recipe.title}`}
        >
          Delete
        </IonItemOption>
      </IonItemOptions>
    </IonItemSliding>
  );

  const shown = segment === 'active' ? active : archived;

  return (
    <IonPage>
      {/* Secondary toolbar: create "+" first, then import and scan, all
          right-aligned via the shared EBToolbar/IconButton (search lives in
          the app header's search icon). Pinned in the header so it never
          scrolls with the recipe list. */}
      <IonHeader className="ion-no-border">
        <EBToolbar
          testId="recipes-toolbar"
          rightItems={[
            {
              id: 'create',
              icon: addOutline,
              label: 'New recipe',
              testId: 'new-recipe',
              onClick: () => setCreating(true),
            },
            {
              id: 'import',
              icon: linkOutline,
              label: 'Import from a link',
              testId: 'import-recipe',
              onClick: () => setImporting(true),
            },
            {
              id: 'scan',
              icon: scanOutline,
              label: 'Scan a recipe',
              testId: 'scan-recipe',
              disabled: scanning,
              onClick: handleScanTap,
            },
          ]}
        />
      </IonHeader>
      <IonContent className="shopping-page">
        {isLoading && recipes === null ? (
          <DelayedSpinner delay={0} />
        ) : error ? (
          <div className="shopping-empty">
            <IonText color="medium">
              <p>{error}</p>
            </IonText>
            <IonButton fill="outline" onClick={() => void reload()}>
              Try again
            </IonButton>
          </div>
        ) : (
          <>
            {archived.length > 0 && (
              <IonSegment
                value={segment}
                onIonChange={(e) =>
                  setSegment(
                    (e.detail.value as 'active' | 'archived') ?? 'active',
                  )
                }
              >
                <IonSegmentButton value="active">
                  <IonLabel>Active</IonLabel>
                </IonSegmentButton>
                <IonSegmentButton value="archived">
                  <IonLabel>Archived</IonLabel>
                </IonSegmentButton>
              </IonSegment>
            )}

            {shown.length === 0 ? (
              searchHits ? (
                <EmptyListMessage
                  inline
                  delay={0}
                  listName="Recipes"
                  title="No recipes match your search."
                  showToolbarTip={false}
                  testId="recipes-empty"
                />
              ) : segment === 'archived' ? (
                <EmptyListMessage
                  inline
                  delay={0}
                  listName="Recipes"
                  title="No archived recipes."
                  showToolbarTip={false}
                  testId="recipes-empty"
                />
              ) : (
                <EmptyListMessage
                  inline
                  delay={0}
                  listName="Recipes"
                  title="No recipes yet"
                  description="Save a meal as a recipe and see what it costs to make at your prices. Turn any recipe into a priced list in one tap."
                  showToolbarTip={false}
                  icon={restaurantOutline}
                  action={{
                    label: 'Create your first recipe',
                    onClick: () => setCreating(true),
                  }}
                  testId="recipes-empty"
                />
              )
            ) : (
              <IonList className="eb-lined-list">
                {shown.map((r) => recipeRow(r, !r.arch))}
              </IonList>
            )}
          </>
        )}
      </IonContent>

      <RecipeEditor
        isOpen={creating}
        onClose={() => setCreating(false)}
        onSave={handleCreate}
      />

      <ImportRecipeUrlSheet
        isOpen={importing}
        onClose={() => setImporting(false)}
        onImport={importRecipe}
      />

      {/* Premium AI scan capture (section 8.5): a photo, a screenshot, or a
          scanned PDF of a recipe with no machine-readable data. A standard
          dialog (not a native action sheet) so it matches the app's other
          pickers; each option closes the sheet and kicks off its capture within
          the same tap so the native picker still opens. Only reached by premium
          users (free taps open the paywall below). */}
      <StandardModalLayout
        isOpen={scanSheet}
        onClose={() => setScanSheet(false)}
        title="Scan a recipe"
        hideSave
      >
        <IonList inset>
          <IonItem
            button
            detail={false}
            data-testid="scan-source-camera"
            onClick={() => {
              setScanSheet(false);
              scanFromCamera();
            }}
          >
            <IonIcon slot="start" icon={cameraOutline} />
            <IonLabel>Take Photo</IonLabel>
          </IonItem>
          <IonItem
            button
            detail={false}
            data-testid="scan-source-library"
            onClick={() => {
              setScanSheet(false);
              scanFromLibrary();
            }}
          >
            <IonIcon slot="start" icon={imagesOutline} />
            <IonLabel>Choose from Library</IonLabel>
          </IonItem>
          <IonItem
            button
            detail={false}
            data-testid="scan-source-file"
            onClick={() => {
              setScanSheet(false);
              scanFromFile();
            }}
          >
            <IonIcon slot="start" icon={documentOutline} />
            <IonLabel>Upload File or PDF</IonLabel>
          </IonItem>
        </IonList>
      </StandardModalLayout>

      {/* Scan is the one premium piece of recipes (D4): free users get the
          upgrade paywall instead of the capture sheet (the conversion moment). */}
      <SubscribeToPremiumModal
        isOpen={showUpgrade}
        onClose={() => setShowUpgrade(false)}
      />
    </IonPage>
  );
};

export default RecipesPage;
