/**
 * One shopping list (shopping-list + recipes plan, sections 7.1, 11). Items
 * grouped by aisle, a pinned add bar with autocomplete, and the live basket
 * bar. Day one stays a plain, useful list: unpriced rows show no price and the
 * basket bar stays hidden until something is priced - never a fabricated $0.00,
 * and never a prompt that jumps to another tab. Prices fill in on their own once
 * receipts (or a manual price) exist.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router';
import {
  IonButton,
  IonContent,
  IonHeader,
  IonList,
  IonPage,
  IonText,
} from '@ionic/react';
import {
  addOutline,
  chevronBackOutline,
  globeOutline,
  trashOutline,
} from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { IconButton } from '@/core/components/IconButton';
import ConfirmDeleteDialog from '@/core/components/ConfirmDeleteDialog';
import { ROUTES } from '@/core/features/app/Routes';
import { useSetAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { useNavigation } from '@/core/hooks/useNavigation';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import type {
  EnrichedShoppingListItem,
  ReplenishItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useShoppingListDetail } from '../hooks/useShoppingListDetail';
import { useProductMappings } from '../hooks/useProductMappings';
import { useAssignableMembers } from '../hooks/useAssignableMembers';
import { useTripPlan, basketSignature } from '../hooks/useTripPlan';
import { groupItemsByAisle, groupItemsByStore } from '../components/groupItems';
import AisleSection from '../components/AisleSection';
import AddItemBar from '../components/AddItemBar';
import TripPlanBar, { splitStoreCount } from '../components/TripPlanBar';
import BasketTotalBar, {
  type BasketPlanTotal,
} from '../components/BasketTotalBar';
import ItemEditModal from '../components/ItemEditModal';
import AssigneePickerSheet from '../components/AssigneePickerSheet';
import { useApp } from '@/core/features/app/contexts/AppContext';
import ListInsights from '../components/ListInsights';
import CloseoutSummaryBanner from '../components/CloseoutSummaryBanner';
import AddToListSheet from '../components/AddToListSheet';
import { usePublishing } from '@/features/publishing/hooks/usePublishing';
import PublishSheet from '@/features/publishing/components/PublishSheet';
import '../components/shopping.scss';

interface RouteParams {
  budgetId: string;
  listId: string;
}

const ShoppingListDetailPage: React.FC = () => {
  const { budgetId, listId } = useParams<RouteParams>();
  const { navigate, goBack } = useNavigation();
  const setConfig = useSetAppHeaderConfig();
  const {
    detail,
    isLoading,
    error,
    reload,
    addItem,
    setItemChecked,
    assignItem,
    editItem,
    deleteItem,
    deleteList,
    addRecipes,
    addReceipts,
  } = useShoppingListDetail(budgetId, listId);
  const { publishList, sharePublished } = usePublishing(budgetId);
  const { settings } = useApp();
  const currentUserId = settings?.id;
  // Roster + label resolution for the assignee picker (D12 model C). Empty for a
  // non-editor; claim-for-self still works from the viewer's own id.
  const {
    members: assignableMembers,
    isLoading: membersLoading,
    labelFor: assigneeLabelFor,
  } = useAssignableMembers(budgetId);
  const [editingItem, setEditingItem] =
    useState<EnrichedShoppingListItem | null>(null);
  const [assigningItem, setAssigningItem] =
    useState<EnrichedShoppingListItem | null>(null);
  const [showAddSource, setShowAddSource] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const mapping = useProductMappings(budgetId);

  const goToLists = () =>
    navigate(
      ROUTES.BUDGET_TRACKER_SHOPPING_LISTS.replace(':budgetId', budgetId),
    );

  // The budget Flow the currently-edited product maps to (resolved rule or
  // override), surfaced as the dropdown in the edit dialog. Null for products
  // without a canonical key (they cannot map).
  const editMappedFlowId = editingItem?.prod
    ? (mapping.resolve(editingItem.prod, editingItem.taxonomyVer)?.flow.id ??
      null)
    : null;
  // Map the edited product to a budget Flow (persisted "always" rule), or clear
  // it. Applied immediately on selection like the app's other tap-to-act
  // mappings; the budget forecast refetches off the resulting SSE.
  const setBudgetFlow = (flowId: string | null) => {
    if (!editingItem?.prod) return;
    const { prod, taxonomyVer } = editingItem;
    if (flowId) {
      void mapping.setAlways(prod, taxonomyVer, flowId);
    } else {
      const rule = mapping.ruleFor(prod, taxonomyVer);
      if (rule) void mapping.unmap(rule.id);
    }
  };

  // Assignee display: the row renders this as "For {label}", so the viewer's own
  // items resolve to "you" ("For you"), not "Mine" ("For Mine"). Otherwise the
  // member's label from the roster (undefined while the roster loads -> the row
  // shows a neutral "Assigned").
  const resolveAssignee = (item: EnrichedShoppingListItem): string | null => {
    if (!item.asgn) return null;
    if (item.asgn === currentUserId) return 'you';
    return assigneeLabelFor(item.asgn) ?? null;
  };

  // Assign / claim / unassign is a tap-to-act mutation (no modal), so it goes
  // through the hook's `assignItem` (the canonical tap-to-act path, like
  // check-off): HTTP-authoritative + version-stamped + awaitSSEConfirmation +
  // reconciled, and it surfaces its own error / version-conflict toast. `asgn`
  // = a member's pgUserId; null clears it. `assignItem` returns a result rather
  // than throwing, so there is no rejection to swallow.
  const handleAssign = (
    item: EnrichedShoppingListItem,
    pgUserId: string | null,
  ) => {
    void assignItem(item, pgUserId);
  };

  useEffect(() => {
    setConfig({
      featureName: 'Shopping Lists',
      contextName: detail?.list.nm,
    });
    return () => setConfig({});
  }, [setConfig, detail?.list.nm]);

  const items = detail?.items ?? [];
  const cur = detail?.basket.cur ?? 'USD';
  const hasItems = items.length > 0;
  // Refetch insights when items are added/removed (not on check-off).
  const itemSignature = items.map((i) => i.id).join('|');

  // The trip plan reprices whenever the unchecked basket or its quantities
  // change, since the server prices only what is still to be bought.
  const { comparison, plan, setPlan } = useTripPlan(
    budgetId,
    listId,
    basketSignature(items),
  );

  // The chosen trip decides the lens: aisle order for a single store (you walk
  // it aisle by aisle), store sections for a split trip.
  const groups =
    plan === 'split' && comparison
      ? groupItemsByStore(items, comparison.perItem)
      : groupItemsByAisle(items);

  // On a chosen trip, a row shows what the store it sits under charges, so the
  // rows, the section subtotals and the plan total are one arithmetic. A row
  // the one-stop store does not carry keeps the shopper's own estimate.
  const planPriceFor = (item: EnrichedShoppingListItem): number | undefined => {
    if (!plan || !comparison || !item.prod) return undefined;
    const line = comparison.perItem.find((p) => p.prod === item.prod);
    if (!line) return undefined;
    return plan === 'split' ? line.price : (line.onestopPrice ?? undefined);
  };

  // One number per basket: with a plan chosen the bar shows that plan's total.
  const planTotal: BasketPlanTotal | undefined =
    plan === 'onestop' && comparison?.cheapestStore
      ? {
          label: `At ${comparison.cheapestStore}`,
          total: comparison.cheapestStoreTotal,
          note:
            comparison.cheapestStoreCoverage < comparison.pricedCount
              ? `${comparison.cheapestStoreCoverage} of ${comparison.pricedCount} items`
              : undefined,
        }
      : plan === 'split' && comparison
        ? {
            label: `Buying at ${splitStoreCount(comparison)} stores`,
            total: comparison.splitTotal,
          }
        : undefined;

  const addReplenish = (r: ReplenishItem) =>
    void addItem({
      nm: r.nm,
      ...(r.prod && { prod: r.prod }),
      ...(r.unit && { unit: r.unit }),
    });

  // Secondary toolbar actions, right-aligned with the add "+" first, rendered by
  // the shared EBToolbar/IconButton like every other feature. Only shown once the
  // list has loaded (matches the page's own gating).
  const toolbarActions = useMemo<EBToolbarItem[]>(
    () =>
      detail
        ? [
            {
              id: 'add',
              icon: addOutline,
              label: 'Add from recipe or receipt',
              testId: 'shopping-add-source',
              onClick: () => setShowAddSource(true),
            },
            {
              id: 'publish',
              // Globe = "make public", matching the publish/published icon used
              // across the publishing feature (MyPublishedList, PublishedView).
              icon: globeOutline,
              label: 'Publish list',
              testId: 'shopping-publish',
              onClick: () => setPublishing(true),
            },
            {
              id: 'delete',
              icon: trashOutline,
              label: 'Delete list',
              testId: 'shopping-delete',
              onClick: () => setConfirmDelete(true),
            },
          ]
        : [],
    [detail],
  );

  return (
    <IonPage>
      <IonHeader className="ion-no-border">
        <EBToolbar
          testId="shopping-detail-toolbar"
          leftContent={
            <IconButton
              ionIcon={chevronBackOutline}
              ariaLabel="Back to lists"
              onClick={goBack}
            />
          }
          rightItems={toolbarActions}
        />
      </IonHeader>
      <IonContent className="shopping-page">
        {detail?.closeout && (
          <CloseoutSummaryBanner listId={listId} closeout={detail.closeout} />
        )}

        {detail && hasItems && comparison && (
          <TripPlanBar comparison={comparison} plan={plan} onChange={setPlan} />
        )}

        {detail && hasItems && (
          <ListInsights
            budgetId={budgetId}
            listId={listId}
            itemSignature={itemSignature}
            onAddReplenish={addReplenish}
          />
        )}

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
        ) : !hasItems ? (
          <div className="shopping-empty">
            <h2>This list is empty</h2>
            <IonText color="medium">
              <p>
                Add items below. Scan a receipt and your prices fill in and
                items check themselves off.
              </p>
            </IonText>
          </div>
        ) : (
          <IonList className="shopping-detail__list">
            {groups.map((group) => (
              <AisleSection
                key={group.key}
                group={group}
                cur={cur}
                onToggle={(item, checked) => void setItemChecked(item, checked)}
                onEdit={(item) => setEditingItem(item)}
                onDelete={(item) => void deleteItem(item)}
                resolveAssignee={resolveAssignee}
                onAssign={setAssigningItem}
                planPriceFor={planPriceFor}
              />
            ))}
          </IonList>
        )}
      </IonContent>

      <div className="shopping-detail__footer">
        {detail && (
          <BasketTotalBar
            basket={detail.basket}
            hasItems={hasItems}
            plan={planTotal}
          />
        )}
        <AddItemBar budgetId={budgetId} onAdd={addItem} />
      </div>

      <ItemEditModal
        isOpen={editingItem !== null}
        onClose={() => setEditingItem(null)}
        item={editingItem}
        onSave={editItem}
        budgetFlows={mapping.flows}
        mappedFlowId={editMappedFlowId}
        onSetBudgetFlow={setBudgetFlow}
      />

      <AssigneePickerSheet
        isOpen={assigningItem !== null}
        onClose={() => setAssigningItem(null)}
        itemName={assigningItem?.nm ?? null}
        currentAssignee={assigningItem?.asgn}
        currentUserId={currentUserId}
        members={assignableMembers}
        membersLoading={membersLoading}
        onAssign={(pgUserId) => {
          if (assigningItem) handleAssign(assigningItem, pgUserId);
        }}
      />

      <AddToListSheet
        isOpen={showAddSource}
        onClose={() => setShowAddSource(false)}
        budgetId={budgetId}
        onConfirmRecipes={addRecipes}
        onConfirmReceipts={addReceipts}
      />

      <PublishSheet
        isOpen={publishing}
        onClose={() => setPublishing(false)}
        kind="list"
        sourceId={listId}
        onPublish={(opts) => publishList(listId, opts)}
        onShare={sharePublished}
      />

      <ConfirmDeleteDialog
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete list"
        confirmLabel="Delete list"
        onConfirm={async () => {
          await deleteList();
          setConfirmDelete(false);
          goToLists();
        }}
      >
        <IonText>
          <p>
            Delete &quot;{detail?.list.nm ?? 'this list'}&quot;? This cannot be
            undone.
          </p>
        </IonText>
      </ConfirmDeleteDialog>
    </IonPage>
  );
};

export default ShoppingListDetailPage;
