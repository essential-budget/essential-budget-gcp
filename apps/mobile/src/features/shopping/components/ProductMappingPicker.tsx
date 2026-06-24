/**
 * Pick the budget Item a product maps to (product-budget-item-mapping plan,
 * Step 2; M1/M6/M8).
 *
 * A product can map to ANY Item (M6); items that track spending will post the
 * receipt's actual price toward their event at close-out (Step 3), while
 * non-tracking items map for the forecast only. Tapping an Item that differs
 * from the saved rule asks "just this time" vs "always" (M8) so a one-off never
 * corrupts the remembered mapping. First-time mapping (no rule yet) sets the
 * rule directly. Selection acts immediately, so there is no Save button.
 */

import React, { useMemo, useState } from 'react';
import {
  IonActionSheet,
  IonBadge,
  IonItem,
  IonItemDivider,
  IonItemGroup,
  IonLabel,
  IonList,
  IonNote,
  IonSearchbar,
  IonButton,
  IonIcon,
  IonSpinner,
} from '@ionic/react';
import { checkmarkOutline, sparklesOutline } from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { Item, Category } from '@my-eb-app/shared/types/budget-tracker';
import type { ProductMappingSuggestion } from '@my-eb-app/shared/schemas/budget-tracker';

export interface PickerProduct {
  prod: string;
  taxonomyVer: number;
  nm: string;
}

interface ProductMappingPickerProps {
  isOpen: boolean;
  onClose: () => void;
  product: PickerProduct | null;
  items: Item[];
  categories: Category[];
  /** The Item this product currently resolves to (rule or override), or null. */
  currentItemId: string | null;
  /** True when a saved rule exists (so changing it prompts just-this-time/always). */
  hasRule: boolean;
  onSetAlways: (itemId: string) => void;
  onSetJustThisTime: (itemId: string) => void;
  onUnmap: () => void;
  // --- AI placement (M4, Step 6) ---
  /** The AI's suggestion for this product once fetched (premium), else null. */
  aiSuggestion?: ProductMappingSuggestion | null;
  aiSuggestState?: 'idle' | 'loading' | 'ready';
  /** Whether the user is premium (drives "Suggest with AI" vs the upgrade teaser). */
  isPremium?: boolean;
  /** Premium: fetch a suggestion. Free: open the upgrade modal. */
  onSuggest?: () => void;
}

interface CatGroup {
  id: string;
  name: string;
  items: Item[];
}

const ProductMappingPicker: React.FC<ProductMappingPickerProps> = ({
  isOpen,
  onClose,
  product,
  items,
  categories,
  currentItemId,
  hasRule,
  onSetAlways,
  onSetJustThisTime,
  onUnmap,
  aiSuggestion,
  aiSuggestState = 'idle',
  isPremium,
  onSuggest,
}) => {
  const [query, setQuery] = useState('');
  const [pendingItemId, setPendingItemId] = useState<string | null>(null);
  const suggestedItem = aiSuggestion?.itemId
    ? items.find((i) => i.id === aiSuggestion.itemId)
    : undefined;

  const groups = useMemo<CatGroup[]>(() => {
    const catName = new Map(categories.map((c) => [c.id, c.nm]));
    const q = query.trim().toLowerCase();
    const byCat = new Map<string, Item[]>();
    for (const item of items) {
      if (q && !item.nm.toLowerCase().includes(q)) continue;
      const list = byCat.get(item.cat) ?? [];
      list.push(item);
      byCat.set(item.cat, list);
    }
    return [...byCat.entries()]
      .map(([id, list]) => ({
        id,
        name: catName.get(id) ?? 'Other',
        items: [...list].sort((a, b) => a.nm.localeCompare(b.nm)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [items, categories, query]);

  const handleClose = () => {
    setQuery('');
    setPendingItemId(null);
    onClose();
  };

  const handleTap = (itemId: string) => {
    if (itemId === currentItemId) {
      handleClose();
      return;
    }
    // Changing an existing rule asks just-this-time vs always (M8). A first
    // mapping (no rule yet) establishes the rule directly.
    if (hasRule) {
      setPendingItemId(itemId);
      return;
    }
    onSetAlways(itemId);
    handleClose();
  };

  const pendingItem = items.find((i) => i.id === pendingItemId);

  return (
    <>
      <StandardModalLayout
        isOpen={isOpen}
        onClose={handleClose}
        title={product ? `Budget item for ${product.nm}` : 'Budget item'}
        hideSave
      >
        <IonSearchbar
          value={query}
          placeholder="Find a budget item"
          onIonInput={(e) => setQuery(e.detail.value ?? '')}
          aria-label="Find a budget item"
        />

        {/* AI placement (M4): premium suggest-and-confirm, or a premium teaser.
            Only offered while the product is still unmapped. */}
        {onSuggest && currentItemId === null && (
          <div className="product-mapping-picker__ai">
            {aiSuggestState === 'loading' ? (
              <IonItem lines="none">
                <IonSpinner slot="start" name="dots" aria-hidden="true" />
                <IonLabel color="medium">Getting an AI suggestion...</IonLabel>
              </IonItem>
            ) : aiSuggestState === 'ready' && suggestedItem ? (
              <IonItem
                button
                detail={false}
                onClick={() => handleTap(suggestedItem.id)}
              >
                <IonIcon
                  slot="start"
                  icon={sparklesOutline}
                  color="primary"
                  aria-hidden="true"
                />
                <IonLabel>
                  <strong>AI suggests: {suggestedItem.nm}</strong>
                  <p>Tap to use this budget item</p>
                </IonLabel>
              </IonItem>
            ) : aiSuggestState === 'ready' ? (
              <IonItem lines="none">
                <IonIcon
                  slot="start"
                  icon={sparklesOutline}
                  color="medium"
                  aria-hidden="true"
                />
                <IonLabel color="medium">
                  No confident AI match. Pick one below.
                </IonLabel>
              </IonItem>
            ) : (
              <IonItem button detail={false} onClick={onSuggest}>
                <IonIcon
                  slot="start"
                  icon={sparklesOutline}
                  color={isPremium ? 'primary' : 'medium'}
                  aria-hidden="true"
                />
                <IonLabel color={isPremium ? undefined : 'medium'}>
                  {isPremium ? 'Suggest with AI' : 'Suggest with AI (Premium)'}
                </IonLabel>
              </IonItem>
            )}
          </div>
        )}

        {hasRule && (
          <div className="product-mapping-picker__unmap">
            <IonButton
              fill="clear"
              color="medium"
              onClick={() => {
                onUnmap();
                handleClose();
              }}
            >
              Remove mapping
            </IonButton>
          </div>
        )}

        {groups.length === 0 ? (
          <div className="shopping-empty">
            <IonNote>No budget items match.</IonNote>
          </div>
        ) : (
          <IonList>
            {groups.map((group) => (
              <IonItemGroup key={group.id}>
                <IonItemDivider sticky className="shopping-aisle__header">
                  <IonLabel>{group.name}</IonLabel>
                </IonItemDivider>
                {group.items.map((item) => (
                  <IonItem
                    key={item.id}
                    button
                    detail={false}
                    onClick={() => handleTap(item.id)}
                  >
                    {item.id === currentItemId && (
                      <IonIcon
                        slot="start"
                        icon={checkmarkOutline}
                        color="primary"
                        aria-hidden="true"
                      />
                    )}
                    <IonLabel>{item.nm}</IonLabel>
                    {item.trk ? (
                      <IonBadge slot="end" color="success">
                        tracks spending
                      </IonBadge>
                    ) : (
                      <IonNote slot="end">forecast only</IonNote>
                    )}
                  </IonItem>
                ))}
              </IonItemGroup>
            ))}
          </IonList>
        )}
      </StandardModalLayout>

      {/* Just-this-time vs always (M8), shown when re-pointing an existing rule. */}
      <IonActionSheet
        isOpen={pendingItemId !== null}
        header={
          product && pendingItem
            ? `Map ${product.nm} to ${pendingItem.nm}?`
            : 'Apply this mapping?'
        }
        onDidDismiss={() => setPendingItemId(null)}
        buttons={[
          {
            text: 'Always (remember this)',
            handler: () => {
              if (pendingItemId) onSetAlways(pendingItemId);
              handleClose();
            },
          },
          {
            text: 'Just this time',
            handler: () => {
              if (pendingItemId) onSetJustThisTime(pendingItemId);
              handleClose();
            },
          },
          { text: 'Cancel', role: 'cancel' },
        ]}
      />
    </>
  );
};

export default ProductMappingPicker;
