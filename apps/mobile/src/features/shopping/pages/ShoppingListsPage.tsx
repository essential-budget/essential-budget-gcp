/**
 * Shopping lists screen (shopping-list + recipes plan, section 11; reached from
 * the budget More screen). Lists the budget's shopping lists, opens one, and
 * manages them: create, rename, archive/restore, reorder, delete. An
 * Active/Archived segment filters the same fetched set. Day one shows the
 * first-run explainer + an inviting empty state - the list is useful before any
 * receipt exists (cold-start doc).
 *
 * Rename reuses the create modal (ListNameModal); archive/restore and reorder
 * reuse the same updateList path as rename, so there is no bespoke mutation
 * code. Reorder persists a `sort` per list, which the D15 patch-op guard
 * protects across refetches (the rows render by `sort`).
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router';
import {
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
  IonButton,
  IonReorder,
  IonReorderGroup,
  IonSegment,
  IonSegmentButton,
  IonText,
  type ItemReorderEventDetail,
} from '@ionic/react';
import { addOutline, cartOutline, chevronForwardOutline } from 'ionicons/icons';
import { EBToolbar } from '@/core/components/EBToolbar';
import { IconButton } from '@/core/components/IconButton';
import { useSetAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES } from '@/core/features/app/Routes';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import type { ShoppingList } from '@my-eb-app/shared/schemas/budget-tracker';
import { useShoppingLists } from '../hooks/useShoppingLists';
import ShoppingFirstRunCard from '../components/ShoppingFirstRunCard';
import ListNameModal from '../components/ListNameModal';
import '../components/shopping.scss';

interface RouteParams {
  budgetId: string;
}

const bySort = (a: ShoppingList, b: ShoppingList) => a.sort - b.sort;

const ShoppingListsPage: React.FC = () => {
  const { budgetId } = useParams<RouteParams>();
  const { navigate } = useNavigation();
  const setConfig = useSetAppHeaderConfig();
  const {
    lists,
    isLoading,
    error,
    reload,
    createList,
    deleteList,
    renameList,
    archiveList,
    reorderLists,
  } = useShoppingLists(budgetId);

  const [segment, setSegment] = useState<'active' | 'archived'>('active');
  // null = closed; {} = create; { list } = rename.
  const [nameModal, setNameModal] = useState<{ list?: ShoppingList } | null>(
    null,
  );

  useEffect(() => {
    setConfig({ featureName: 'Shopping Lists' });
    return () => setConfig({});
  }, [setConfig]);

  const { active, archived } = useMemo(() => {
    const all = lists ?? [];
    return {
      active: all.filter((l) => !l.arch).sort(bySort),
      archived: all.filter((l) => l.arch).sort(bySort),
    };
  }, [lists]);

  const openList = (listId: string) =>
    navigate(
      ROUTES.BUDGET_TRACKER_SHOPPING_LIST_DETAIL.replace(
        ':budgetId',
        budgetId,
      ).replace(':listId', listId),
    );

  const handleReorder = (e: CustomEvent<ItemReorderEventDetail>) => {
    const reordered = [...active];
    const [moved] = reordered.splice(e.detail.from, 1);
    reordered.splice(e.detail.to, 0, moved);
    e.detail.complete(); // React re-renders by `sort`, which we patch to match
    void reorderLists(reordered);
  };

  const listRow = (list: ShoppingList, isActive: boolean) => (
    <IonItemSliding key={list.id}>
      {/* The row itself does not navigate; opening is the explicit chevron tap
          (an IconButton, matching the home card headers), so a tap on the row
          body never steals the swipe-to-manage / reorder gestures. */}
      <IonItem lines="none">
        {isActive && <IonReorder slot="start" />}
        <IonLabel>{list.nm}</IonLabel>
        <IonNote slot="end">
          {list.itemCount} {list.itemCount === 1 ? 'item' : 'items'}
        </IonNote>
        <span slot="end">
          <IconButton
            ionIcon={chevronForwardOutline}
            ariaLabel={`Open ${list.nm}`}
            onClick={() => openList(list.id)}
            className="eb-list-row-chevron"
          />
        </span>
      </IonItem>
      <IonItemOptions side="end">
        <IonItemOption
          color="medium"
          onClick={() => setNameModal({ list })}
          aria-label={`Rename ${list.nm}`}
        >
          Rename
        </IonItemOption>
        <IonItemOption
          color="warning"
          onClick={() => void archiveList(list.id, isActive, list.ver)}
          aria-label={isActive ? `Archive ${list.nm}` : `Restore ${list.nm}`}
        >
          {isActive ? 'Archive' : 'Restore'}
        </IonItemOption>
        <IonItemOption
          color="danger"
          onClick={() => void deleteList(list.id)}
          aria-label={`Delete ${list.nm}`}
        >
          Delete
        </IonItemOption>
      </IonItemOptions>
    </IonItemSliding>
  );

  const shown = segment === 'active' ? active : archived;

  return (
    <IonPage>
      <IonHeader className="ion-no-border">
        <EBToolbar
          testId="shopping-lists-toolbar"
          rightItems={[
            {
              id: 'create',
              icon: addOutline,
              label: 'New shopping list',
              testId: 'new-shopping-list',
              onClick: () => setNameModal({}),
            },
          ]}
        />
      </IonHeader>
      <IonContent className="shopping-page">
        {isLoading && lists === null ? (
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
            <ShoppingFirstRunCard />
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
              <div className="shopping-empty">
                {segment === 'archived' ? (
                  <IonText color="medium">
                    <p>No archived lists.</p>
                  </IonText>
                ) : (
                  <>
                    <IonIcon
                      icon={cartOutline}
                      className="shopping-empty__icon"
                    />
                    <h2>No shopping lists yet</h2>
                    <IonText color="medium">
                      <p>
                        Create a list to start planning. Scan receipts and your
                        prices, totals, and the cheapest store fill in over
                        time.
                      </p>
                    </IonText>
                    <IonButton onClick={() => setNameModal({})}>
                      Create your first list
                    </IonButton>
                  </>
                )}
              </div>
            ) : segment === 'active' ? (
              <IonList className="eb-lined-list">
                <IonReorderGroup
                  disabled={false}
                  onIonItemReorder={handleReorder}
                >
                  {active.map((list) => listRow(list, true))}
                </IonReorderGroup>
              </IonList>
            ) : (
              <IonList className="eb-lined-list">
                {archived.map((list) => listRow(list, false))}
              </IonList>
            )}
          </>
        )}
      </IonContent>

      <ListNameModal
        isOpen={nameModal !== null}
        onClose={() => setNameModal(null)}
        initialName={nameModal?.list?.nm}
        onSubmit={(name) =>
          nameModal?.list
            ? renameList(nameModal.list.id, name, nameModal.list.ver)
            : createList({ nm: name })
        }
      />
    </IonPage>
  );
};

export default ShoppingListsPage;
