/**
 * One recipe (shopping-list + recipes plan, sections 7.3, 11). Shows the header,
 * the ingredients priced in the viewer's own context with the honest
 * "cost to make" estimate (D8/D13), and the instructions. Editing opens the same
 * RecipeEditor pre-filled with the loaded ingredients; deleting returns to the
 * list.
 *
 * Like the list detail, it stays a plain, useful view on day one: unpriced
 * ingredients show no price and the cost bar stays hidden until something is
 * priced - never a fabricated $0.00, and never a prompt to another tab. Renders
 * from the reconciled `useRecipeDetail` store state (single source of truth; the
 * header is the live cache record, D6/D15).
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router';
import {
  IonButton,
  IonContent,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonPage,
  IonText,
} from '@ionic/react';
import {
  chevronBackOutline,
  createOutline,
  globeOutline,
  trashOutline,
} from 'ionicons/icons';
import { NumberUtils } from '@my-eb-app/shared';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { IconButton } from '@/core/components/IconButton';
import { useSetAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES } from '@/core/features/app/Routes';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import ConfirmDeleteDialog from '@/core/components/ConfirmDeleteDialog';
import type { EnrichedRecipeIngredient } from '@my-eb-app/shared/schemas/budget-tracker';
import { useRecipeDetail } from '@/features/recipes/hooks/useRecipeDetail';
import { usePublishing } from '@/features/publishing/hooks/usePublishing';
import PublishSheet from '@/features/publishing/components/PublishSheet';
import RecipeEditor from '../components/RecipeEditor';
import RecipeCostBar from '../components/RecipeCostBar';
import '../components/shopping.scss';

interface RouteParams {
  budgetId: string;
  recipeId: string;
}

/** Human label for which price source an estimate came from (D8 transparency). */
const COMMUNITY_LABEL: Record<string, string> = {
  P: 'nearby',
  C: 'your city',
  S: 'your state',
  N: 'national',
};

const RecipeDetailPage: React.FC = () => {
  const { budgetId, recipeId } = useParams<RouteParams>();
  const { navigate, goBack } = useNavigation();
  const setConfig = useSetAppHeaderConfig();
  const { detail, isLoading, error, reload, saveRecipe, deleteRecipe } =
    useRecipeDetail(budgetId, recipeId);
  const { publishRecipe, sharePublished } = usePublishing(budgetId);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [publishing, setPublishing] = useState(false);

  useEffect(() => {
    setConfig({
      featureName: 'Recipes',
      contextName: detail?.recipe.title,
    });
    return () => setConfig({});
  }, [setConfig, detail?.recipe.title]);

  const goToRecipes = () =>
    navigate(ROUTES.BUDGET_TRACKER_RECIPES.replace(':budgetId', budgetId));

  const recipe = detail?.recipe;
  const ingredients = detail?.ingredients ?? [];
  const cost = detail?.cost;
  const hasIngredients = ingredients.length > 0;
  const cur = cost?.cur ?? 'USD';

  const priceCell = (ing: EnrichedRecipeIngredient) => {
    // Unpriced: show nothing (a plain ingredient row). The price fills in on its
    // own once a receipt covers this ingredient - never a tap-out to scan.
    if (ing.estSource === 'none' || ing.estUnitPrice === undefined) {
      return null;
    }
    const amount = NumberUtils.formatCurrency(
      ing.lineTotal ?? ing.estUnitPrice,
      cur,
    );
    const sourceNote =
      ing.estSource === 'community'
        ? `est. ${COMMUNITY_LABEL[ing.communityLevel ?? 'N'] ?? 'estimate'}`
        : ing.approx
          ? 'approx.'
          : null;
    return (
      <IonNote slot="end" className="shopping-price">
        {amount}
        {sourceNote && (
          <IonText color="medium" className="shopping-price__src">
            {' '}
            {sourceNote}
          </IonText>
        )}
      </IonNote>
    );
  };

  // Secondary toolbar actions, right-aligned via the shared EBToolbar/IconButton
  // like every other feature. Shown once the recipe has loaded.
  const toolbarActions = useMemo<EBToolbarItem[]>(
    () =>
      recipe
        ? [
            {
              id: 'edit',
              icon: createOutline,
              label: 'Edit recipe',
              testId: 'recipe-edit',
              onClick: () => setEditing(true),
            },
            {
              id: 'publish',
              // Globe = "make public", matching the publish icon used across the
              // publishing feature and the shopping list detail toolbar.
              icon: globeOutline,
              label: 'Publish recipe',
              testId: 'recipe-publish',
              onClick: () => setPublishing(true),
            },
            {
              id: 'delete',
              icon: trashOutline,
              label: 'Delete recipe',
              testId: 'recipe-delete',
              onClick: () => setConfirmDelete(true),
            },
          ]
        : [],
    [recipe],
  );

  return (
    <IonPage>
      <IonHeader className="ion-no-border">
        <EBToolbar
          testId="recipe-detail-toolbar"
          disableOverflow
          leftContent={
            <IconButton
              ionIcon={chevronBackOutline}
              ariaLabel="Back to recipes"
              onClick={goBack}
            />
          }
          rightItems={toolbarActions}
        />
      </IonHeader>
      <IonContent className="shopping-page">
        {isLoading && detail === null ? (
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
        ) : !recipe ? (
          <div className="shopping-empty">
            <IonText color="medium">
              <p>This recipe could not be found.</p>
            </IonText>
            <IonButton fill="outline" onClick={goToRecipes}>
              Back to recipes
            </IonButton>
          </div>
        ) : (
          <div className="recipe-detail">
            {(recipe.serv !== undefined ||
              recipe.prep !== undefined ||
              recipe.cook !== undefined) && (
              <IonText color="medium" className="recipe-meta">
                <p>
                  {[
                    recipe.serv !== undefined
                      ? `${recipe.serv} ${recipe.serv === 1 ? 'serving' : 'servings'}`
                      : null,
                    recipe.prep !== undefined
                      ? `${recipe.prep} min prep`
                      : null,
                    recipe.cook !== undefined
                      ? `${recipe.cook} min cook`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </IonText>
            )}

            {!hasIngredients ? (
              <div className="shopping-empty">
                <h2>No ingredients yet</h2>
                <IonText color="medium">
                  <p>
                    Tap edit to add ingredients. Scan receipts and each one
                    prices up so you see what this costs to make.
                  </p>
                </IonText>
                <IonButton onClick={() => setEditing(true)}>
                  Add ingredients
                </IonButton>
              </div>
            ) : (
              <section className="recipe-section">
                <h2 className="recipe-section__title">Ingredients</h2>
                <IonList className="shopping-detail__list">
                  {ingredients.map((ing) => (
                    <IonItem
                      key={ing.id}
                      className="recipe-ingredient"
                      lines="none"
                    >
                      <IonLabel>
                        {ing.nm}
                        {(ing.qty !== 1 || ing.unit) && (
                          <IonNote className="recipe-ingredient__qty">
                            {' '}
                            {ing.qty !== 1 ? ing.qty : ''}
                            {ing.unit ? ` ${ing.unit}` : ''}
                          </IonNote>
                        )}
                      </IonLabel>
                      {priceCell(ing)}
                    </IonItem>
                  ))}
                </IonList>
              </section>
            )}

            {recipe.instr && (
              <section className="recipe-section">
                <h2 className="recipe-section__title">Instructions</h2>
                <IonText>
                  <p className="recipe-section__body">{recipe.instr}</p>
                </IonText>
              </section>
            )}
          </div>
        )}
      </IonContent>

      <div className="shopping-detail__footer">
        {cost && <RecipeCostBar cost={cost} hasIngredients={hasIngredients} />}
      </div>

      <RecipeEditor
        isOpen={editing}
        onClose={() => setEditing(false)}
        recipe={recipe}
        ingredients={ingredients}
        onSave={(header, ings, ver) => saveRecipe(header, ings, ver)}
      />

      <PublishSheet
        isOpen={publishing}
        onClose={() => setPublishing(false)}
        kind="recipe"
        onPublish={(opts) => publishRecipe(recipeId, opts)}
        onShare={sharePublished}
      />

      <ConfirmDeleteDialog
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete recipe"
        confirmLabel="Delete recipe"
        onConfirm={async () => {
          await deleteRecipe();
          setConfirmDelete(false);
          goToRecipes();
        }}
      >
        <IonText>
          <p>
            Delete &quot;{recipe?.title ?? 'this recipe'}&quot;? This cannot be
            undone.
          </p>
        </IonText>
      </ConfirmDeleteDialog>
    </IonPage>
  );
};

export default RecipeDetailPage;
