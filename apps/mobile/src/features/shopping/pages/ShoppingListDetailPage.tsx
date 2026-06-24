/**
 * One shopping list (shopping-list + recipes plan, sections 7.1, 11). Items
 * grouped by aisle, a pinned add bar with autocomplete, and the live basket
 * bar. Day one stays useful and advertises the payoff: unpriced rows show a
 * "Scan to see your price" affordance and the basket bar nudges a first scan,
 * never a fabricated $0.00 (cold-start doc sections 2, 5).
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router';
import { IonButton, IonContent, IonList, IonPage, IonText } from '@ionic/react';
import { addOutline, chevronBackOutline, shareOutline } from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { IconButton } from '@/core/components/IconButton';
import { useSetAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES } from '@/core/features/app/Routes';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import type {
  EnrichedShoppingListItem,
  ReplenishItem,
  ProductMappingSuggestion,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useShoppingListDetail } from '../hooks/useShoppingListDetail';
import { useProductMappings } from '../hooks/useProductMappings';
import { useAssignableMembers } from '../hooks/useAssignableMembers';
import { groupItemsByAisle } from '../components/groupItems';
import AisleSection from '../components/AisleSection';
import AddItemBar from '../components/AddItemBar';
import BasketTotalBar from '../components/BasketTotalBar';
import ItemEditModal from '../components/ItemEditModal';
import AssigneePickerSheet from '../components/AssigneePickerSheet';
import { useApp } from '@/core/features/app/contexts/AppContext';
import ProductMappingPicker, {
  type PickerProduct,
} from '../components/ProductMappingPicker';
import ListInsights from '../components/ListInsights';
import CloseoutSummaryBanner from '../components/CloseoutSummaryBanner';
import AddToListSheet from '../components/AddToListSheet';
import { usePublishing } from '@/features/publishing/hooks/usePublishing';
import PublishSheet from '@/features/publishing/components/PublishSheet';
import { productMappingApiService } from '../services/ProductMappingApiService';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { SubscribeToPremiumModal } from '@/core/features/subscription/components/SubscribeToPremiumModal';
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
  const [mappingProduct, setMappingProduct] = useState<PickerProduct | null>(
    null,
  );
  const mapping = useProductMappings(budgetId);
  // AI placement (M4, Step 6): the suggestion for the open picker + the upgrade
  // modal for free users. Premium status is session-stable.
  const isPremium = subscriptionService.isPremium();
  const [aiSuggestion, setAiSuggestion] =
    useState<ProductMappingSuggestion | null>(null);
  const [aiSuggestState, setAiSuggestState] = useState<
    'idle' | 'loading' | 'ready'
  >('idle');
  const [showUpgrade, setShowUpgrade] = useState(false);

  // Resolve a row's budget-item mapping (rule or override) for display. Only
  // items that carry a canonical key can map (the rule is keyed by product).
  const resolveMapping = (item: EnrichedShoppingListItem) => {
    if (!item.prod) return null;
    const r = mapping.resolve(item.prod, item.taxonomyVer);
    return r ? { name: r.item.nm, viaOverride: r.viaOverride } : null;
  };
  const openMapPicker = (item: EnrichedShoppingListItem) => {
    if (!item.prod) return;
    setAiSuggestion(null);
    setAiSuggestState('idle');
    setMappingProduct({
      prod: item.prod,
      taxonomyVer: item.taxonomyVer,
      nm: item.nm,
    });
  };

  // Assignee display: "Mine" for the viewer's own items, else the member's
  // label from the roster (undefined while the roster loads -> the row shows a
  // neutral "Assigned").
  const resolveAssignee = (item: EnrichedShoppingListItem): string | null => {
    if (!item.asgn) return null;
    if (item.asgn === currentUserId) return 'Mine';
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

  // M4: premium users fetch an AI suggestion for the open product; free users
  // get the upgrade modal. Suggest-only - the user confirms in the picker.
  const handleSuggest = async () => {
    if (!mappingProduct) return;
    if (!isPremium) {
      setShowUpgrade(true);
      return;
    }
    setAiSuggestState('loading');
    try {
      const [suggestion] = await productMappingApiService.suggestMappings(
        budgetId,
        [{ prod: mappingProduct.prod, nm: mappingProduct.nm }],
      );
      setAiSuggestion(suggestion ?? null);
      setAiSuggestState('ready');
    } catch (err) {
      setAiSuggestState('idle');
      // A lapsed-premium 403 or AI-budget limit: nudge to upgrade, else silent.
      if (err instanceof Error && /premium|subscription/i.test(err.message)) {
        setShowUpgrade(true);
      }
    }
  };

  const mappedItemId = mappingProduct
    ? (mapping.resolve(mappingProduct.prod, mappingProduct.taxonomyVer)?.item
        .id ?? null)
    : null;
  const mappingRule = mappingProduct
    ? mapping.ruleFor(mappingProduct.prod, mappingProduct.taxonomyVer)
    : undefined;

  useEffect(() => {
    setConfig({
      featureName: 'Shopping Lists',
      contextName: detail?.list.nm,
    });
    return () => setConfig({});
  }, [setConfig, detail?.list.nm]);

  const goToScan = () =>
    navigate(ROUTES.BUDGET_TRACKER_RECEIPTS.replace(':budgetId', budgetId));

  const items = detail?.items ?? [];
  const groups = groupItemsByAisle(items);
  const cur = detail?.basket.cur ?? 'USD';
  const hasItems = items.length > 0;
  // Refetch insights when items are added/removed (not on check-off).
  const itemSignature = items.map((i) => i.id).join('|');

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
              id: 'share',
              icon: shareOutline,
              label: 'Publish list',
              testId: 'shopping-publish',
              onClick: () => setPublishing(true),
            },
          ]
        : [],
    [detail],
  );

  return (
    <IonPage>
      <IonContent className="shopping-page">
        <EBToolbar
          testId="shopping-detail-toolbar"
          disableOverflow
          leftContent={
            <IconButton
              ionIcon={chevronBackOutline}
              ariaLabel="Back to lists"
              onClick={goBack}
            />
          }
          rightItems={toolbarActions}
        />

        {detail?.closeout && (
          <CloseoutSummaryBanner listId={listId} closeout={detail.closeout} />
        )}

        {detail && hasItems && (
          <ListInsights
            budgetId={budgetId}
            listId={listId}
            itemSignature={itemSignature}
            onAddReplenish={addReplenish}
            onScan={goToScan}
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
                onScan={goToScan}
                resolveMapping={resolveMapping}
                onMap={openMapPicker}
                resolveAssignee={resolveAssignee}
                onAssign={setAssigningItem}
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
            onScan={goToScan}
          />
        )}
        <AddItemBar budgetId={budgetId} onAdd={addItem} />
      </div>

      <ItemEditModal
        isOpen={editingItem !== null}
        onClose={() => setEditingItem(null)}
        item={editingItem}
        onSave={editItem}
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
        onPublish={(opts) => publishList(listId, opts)}
        onShare={sharePublished}
      />

      <ProductMappingPicker
        isOpen={mappingProduct !== null}
        onClose={() => {
          setMappingProduct(null);
          setAiSuggestion(null);
          setAiSuggestState('idle');
        }}
        product={mappingProduct}
        items={mapping.items}
        categories={mapping.categories}
        currentItemId={mappedItemId}
        hasRule={mappingRule !== undefined}
        aiSuggestion={aiSuggestion}
        aiSuggestState={aiSuggestState}
        isPremium={isPremium}
        onSuggest={() => void handleSuggest()}
        onSetAlways={(itemId) => {
          if (mappingProduct) {
            void mapping.setAlways(
              mappingProduct.prod,
              mappingProduct.taxonomyVer,
              itemId,
            );
          }
        }}
        onSetJustThisTime={(itemId) => {
          if (mappingProduct) {
            mapping.setJustThisTime(
              mappingProduct.prod,
              mappingProduct.taxonomyVer,
              itemId,
            );
          }
        }}
        onUnmap={() => {
          if (mappingRule) void mapping.unmap(mappingRule.id);
        }}
      />

      <SubscribeToPremiumModal
        isOpen={showUpgrade}
        onClose={() => setShowUpgrade(false)}
      />
    </IonPage>
  );
};

export default ShoppingListDetailPage;
