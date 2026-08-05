/**
 * PublishedView - the PUBLIC page for a shared list/recipe (the CONSUMER side of
 * publishing; plan sections 8, 10; D8). Anyone with the link opens this; it is the
 * landing page of the viral loop.
 *
 * It reads the price-free snapshot by slug from the UNAUTHENTICATED
 * `GET /api/published/:slug` (so a signed-out recipient can view it), and renders
 * the items + recipe metadata. The snapshot carries NO prices or stores by
 * construction (D8); the only number a viewer might see is the publisher's
 * explicit opt-in "rough total" (headlineTotal). The "Add to my budget" action
 * opens the ImportSheet, which clones it into a budget the viewer can edit and then
 * navigates to the new list/recipe (priced locally as they scan, D8).
 *
 * Mounted as a plain (non-private) Route in App.tsx, exactly like PublicBudgetView,
 * so the page itself loads without auth; importing requires signing in (we route to
 * login with a return URL). Render state machine: loading -> not-found -> loaded.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  IonButton,
  IonContent,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonPage,
  IonSpinner,
  IonText,
} from '@ionic/react';
import { addOutline, globeOutline, lockClosedOutline } from 'ionicons/icons';
import { useHistory, useParams } from 'react-router';
import { NumberUtils } from '@my-eb-app/shared';
import type { PublicSnapshotView } from '@my-eb-app/shared/schemas/budget-tracker';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { ROUTES } from '@/core/features/app/Routes';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useNavigation } from '@/core/hooks/useNavigation';
import { publishingApiService } from '../services/PublishingApiService';
import { usePublishing } from '../hooks/usePublishing';
import ImportSheet, {
  type ImportTargetBudget,
} from '../components/ImportSheet';
import { RecipeImageGallery } from '@/features/shopping/components/RecipeImageGallery';
import '../publishing.scss';

interface RouteParams {
  slug: string;
}

const PublishedView: React.FC = () => {
  const { slug } = useParams<RouteParams>();
  const history = useHistory();
  const { user } = useAuth();
  const { budgets } = useApp();
  const { navigate } = useNavigation();
  // The hook's budgetId is unused for import (we pass the chosen target
  // explicitly), so any value is fine here; pass the empty string.
  const { importSnapshot } = usePublishing('');

  const [view, setView] = useState<PublicSnapshotView | null>(null);
  const [status, setStatus] = useState<'loading' | 'notfound' | 'ready'>(
    'loading',
  );
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    void (async () => {
      try {
        const snapshot = await publishingApiService.getPublicSnapshot(slug);
        if (cancelled) return;
        if (!snapshot) {
          setStatus('notfound');
          return;
        }
        setView(snapshot);
        setStatus('ready');
      } catch {
        if (!cancelled) setStatus('notfound');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  // Budgets the viewer can import into: editable only (the backend requires
  // 'edit'); owner implies edit. Empty when signed out or with no editable budget.
  const editableBudgets: ImportTargetBudget[] = useMemo(
    () =>
      (budgets ?? [])
        .filter((b) => b.perm === 'owner' || b.perm === 'edit')
        .map((b) => ({ id: b.id, nm: b.nm })),
    [budgets],
  );

  const handleAdd = useCallback(() => {
    if (!user) {
      // Signed-out recipient: send them to login, returning to this page.
      history.push(
        `${ROUTES.LOGIN}?redirect=${encodeURIComponent(
          window.location.pathname,
        )}`,
      );
      return;
    }
    setImportOpen(true);
  }, [user, history]);

  const handleImport = useCallback(
    async (targetBudgetId: string) => {
      const result = await importSnapshot(targetBudgetId, slug);
      // Navigate to the freshly-imported entity in its budget.
      const route =
        result.kind === 'recipe'
          ? ROUTES.BUDGET_TRACKER_RECIPE_DETAIL.replace(
              ':budgetId',
              targetBudgetId,
            ).replace(':recipeId', result.id)
          : ROUTES.BUDGET_TRACKER_SHOPPING_LIST_DETAIL.replace(
              ':budgetId',
              targetBudgetId,
            ).replace(':listId', result.id);
      setImportOpen(false);
      navigate(route);
      return result;
    },
    [importSnapshot, slug, navigate],
  );

  if (status === 'loading') {
    return (
      <IonPage>
        <AppHeader />
        <IonContent>
          <div className="published-view__state">
            <IonSpinner />
            <p>Loading...</p>
          </div>
        </IonContent>
      </IonPage>
    );
  }

  if (status === 'notfound' || !view) {
    return (
      <IonPage>
        <AppHeader />
        <IonContent>
          <div className="published-view__state">
            <IonIcon
              icon={lockClosedOutline}
              className="published-view__icon"
            />
            <h2>Not available</h2>
            <IonText color="medium">
              <p>This link is no longer available or was never published.</p>
            </IonText>
          </div>
        </IonContent>
      </IonPage>
    );
  }

  const { snapshot } = view;
  const isRecipe = view.kind === 'recipe';

  return (
    <IonPage>
      <AppHeader />
      <IonContent className="published-view">
        <div className="published-view__container">
          <div className="published-view__badge">
            <IonIcon icon={globeOutline} aria-hidden="true" />
            <span>{isRecipe ? 'Shared recipe' : 'Shared list'}</span>
          </div>
          <h1 className="published-view__title">{view.title}</h1>

          {/* The publisher's photos, read-only (recipe photos plan, P.9c).
              The same deck the owner sees - arrows, dots, counter, fullscreen -
              with `canEdit` off, so there is no control a signed-out reader
              could press and no mutation to authenticate. A recipe with no
              photos renders nothing, exactly as before this slice. */}
          <RecipeImageGallery
            images={snapshot.images ?? []}
            imageUrl={(imageId, variant) =>
              publishingApiService.publicImageUrl(view.slug, imageId, variant)
            }
            canEdit={false}
          />

          {isRecipe &&
          (snapshot.servings ||
            snapshot.prepMinutes ||
            snapshot.cookMinutes) ? (
            <div className="published-view__meta">
              {snapshot.servings ? (
                <IonNote>Serves {snapshot.servings}</IonNote>
              ) : null}
              {snapshot.prepMinutes ? (
                <IonNote>Prep {snapshot.prepMinutes} min</IonNote>
              ) : null}
              {snapshot.cookMinutes ? (
                <IonNote>Cook {snapshot.cookMinutes} min</IonNote>
              ) : null}
            </div>
          ) : null}

          {snapshot.headlineTotal !== undefined ? (
            <IonNote className="published-view__headline">
              About {NumberUtils.formatCurrency(snapshot.headlineTotal, 'USD')}
            </IonNote>
          ) : null}

          <IonButton
            expand="block"
            className="published-view__add"
            onClick={handleAdd}
          >
            <IonIcon slot="start" icon={addOutline} />
            Add to my budget
          </IonButton>

          <h2 className="published-view__section">
            {isRecipe ? 'Ingredients' : 'Items'}
          </h2>
          {snapshot.items.length === 0 ? (
            <IonText color="medium" className="publish-sheet__hint">
              <p>No items.</p>
            </IonText>
          ) : (
            <IonList>
              {snapshot.items.map((item, idx) => (
                <IonItem key={`${item.nm}-${idx}`}>
                  <IonLabel>
                    {item.nm}
                    {item.brand ? (
                      <IonNote className="published-row__kind">
                        {' '}
                        {item.brand}
                      </IonNote>
                    ) : null}
                  </IonLabel>
                  {item.unit || item.qty !== 1 ? (
                    <IonNote slot="end">
                      {item.qty}
                      {item.unit ? ` ${item.unit}` : ''}
                    </IonNote>
                  ) : null}
                </IonItem>
              ))}
            </IonList>
          )}

          {isRecipe && snapshot.instructions ? (
            <>
              <h2 className="published-view__section">Instructions</h2>
              <IonText className="published-view__instructions">
                <p>{snapshot.instructions}</p>
              </IonText>
            </>
          ) : null}
        </div>

        <ImportSheet
          isOpen={importOpen}
          onClose={() => setImportOpen(false)}
          kind={view.kind}
          budgets={editableBudgets}
          onImport={handleImport}
        />
      </IonContent>
    </IonPage>
  );
};

export default PublishedView;
