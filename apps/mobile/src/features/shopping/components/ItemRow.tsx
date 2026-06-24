/**
 * One shopping-list item row (shopping-list + recipes plan, sections 7.1, 11;
 * cold-start doc section 5).
 *
 * Check off (the core interaction, optimistic + HTTP-authoritative via the
 * hook), swipe to delete, tap the body to edit. The price cell reflects the
 * estimate source honestly: your own price, an "about $X near you" community
 * estimate (with the geo level it came from), a manual price, or - when nothing
 * is known yet - a quiet "Scan to see your price" affordance, NEVER $0.00
 * (cold-start doc section 2).
 */

import React from 'react';
import {
  IonItem,
  IonItemOption,
  IonItemOptions,
  IonItemSliding,
  IonCheckbox,
  IonLabel,
  IonNote,
  IonButton,
} from '@ionic/react';
import { NumberUtils } from '@my-eb-app/shared';
import type {
  EnrichedShoppingListItem,
  CommunityGeoLevel,
} from '@my-eb-app/shared/schemas/budget-tracker';

interface ItemRowProps {
  item: EnrichedShoppingListItem;
  cur: string;
  onToggle: (checked: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
  /** Opens the scan flow from an unpriced row's affordance. */
  onScan?: () => void;
  /** The budget Item this product maps to (resolved rule or override), if any. */
  mapping?: { name: string; viaOverride: boolean } | null;
  /** Opens the budget-item picker for this product. Only shown for items that
   * carry a canonical key (the mapping is keyed by product, not by row). */
  onMap?: () => void;
  /** Human label for this item's assignee (resolved from the roster), if known.
   * When the item is assigned to the current viewer this is the literal "Mine".
   */
  assigneeLabel?: string | null;
  /** Opens the assignee picker for this item (D12 model C: any editor assigns).
   * Omitted when assignment is not available (no budget context). */
  onAssign?: () => void;
}

/** How a community estimate's geo level reads to the user (plan section 7.1). */
function communityLabel(level: CommunityGeoLevel | undefined): string {
  switch (level) {
    case 'P':
      return 'near you';
    case 'C':
      return 'in your area';
    case 'S':
      return 'in your state';
    case 'N':
      return 'nationally';
    default:
      return 'estimated';
  }
}

function quantityText(item: EnrichedShoppingListItem): string | null {
  const hasQty = (item.qty ?? 1) !== 1;
  if (!hasQty && !item.unit) return null;
  const qty = item.qty ?? 1;
  return item.unit ? `${qty} ${item.unit}` : `${qty}`;
}

const PriceCell: React.FC<{
  item: EnrichedShoppingListItem;
  cur: string;
  onScan?: () => void;
}> = ({ item, cur, onScan }) => {
  // Unpriced: the cold-start affordance, never a zero.
  if (item.estSource === 'none' || item.lineTotal === undefined) {
    return (
      <IonButton
        fill="clear"
        size="small"
        className="shopping-item-row__scan"
        onClick={(e) => {
          e.stopPropagation();
          onScan?.();
        }}
      >
        Scan to see your price
      </IonButton>
    );
  }

  const amount = NumberUtils.formatCurrency(item.lineTotal, cur);
  const isCommunity = item.estSource === 'community';
  const label =
    item.estSource === 'personal'
      ? 'your price'
      : item.estSource === 'manual'
        ? 'set price'
        : communityLabel(item.communityLevel);

  return (
    <div className="shopping-item-row__price">
      <span className="shopping-item-row__amount">
        {isCommunity ? `~${amount}` : amount}
      </span>
      {/* Above-your-norm flag (plan 7.2): your recent price is clearly above your
          typical for this product. Only set against personal history. */}
      {item.aboveNorm ? (
        <IonNote
          className="shopping-item-row__above-norm"
          title="Higher than your usual price"
        >
          above usual
        </IonNote>
      ) : (
        <IonNote className="shopping-item-row__source">{label}</IonNote>
      )}
    </div>
  );
};

const ItemRow: React.FC<ItemRowProps> = ({
  item,
  cur,
  onToggle,
  onEdit,
  onDelete,
  onScan,
  mapping,
  onMap,
  assigneeLabel,
  onAssign,
}) => {
  const qty = quantityText(item);
  const showMap = Boolean(item.prod) && onMap !== undefined;
  const showAssign = onAssign !== undefined;
  const assignText = item.asgn
    ? assigneeLabel
      ? `For ${assigneeLabel}`
      : 'Assigned'
    : 'Assign';

  return (
    <IonItemSliding>
      <IonItem
        button
        detail={false}
        lines="none"
        onClick={onEdit}
        className={
          item.chk
            ? 'shopping-item-row shopping-item-row--checked'
            : 'shopping-item-row'
        }
      >
        <IonCheckbox
          slot="start"
          checked={item.chk}
          aria-label={item.chk ? `Uncheck ${item.nm}` : `Check off ${item.nm}`}
          onIonChange={(e) => onToggle(e.detail.checked)}
          onClick={(e) => e.stopPropagation()}
        />
        <IonLabel className="shopping-item-row__label">
          <span className="shopping-item-row__name">{item.nm}</span>
          {(qty || showMap || showAssign) && (
            <div className="shopping-item-row__meta">
              {qty && (
                <IonNote className="shopping-item-row__qty">{qty}</IonNote>
              )}
              {showMap && (
                <button
                  type="button"
                  className="shopping-item-row__budget"
                  aria-label={
                    mapping
                      ? `Budget item: ${mapping.name}. Change`
                      : `Set budget item for ${item.nm}`
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    onMap?.();
                  }}
                >
                  {mapping
                    ? `Budget: ${mapping.name}${mapping.viaOverride ? ' (once)' : ''}`
                    : 'Set budget item'}
                </button>
              )}
              {showAssign && (
                <button
                  type="button"
                  className="shopping-item-row__assignee"
                  aria-label={
                    item.asgn
                      ? `Assigned to ${assigneeLabel ?? 'a member'}. Change for ${item.nm}`
                      : `Assign ${item.nm} to someone`
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    onAssign?.();
                  }}
                >
                  {assignText}
                </button>
              )}
            </div>
          )}
        </IonLabel>
        <div slot="end" className="shopping-item-row__end">
          <PriceCell item={item} cur={cur} onScan={onScan} />
        </div>
      </IonItem>
      <IonItemOptions side="end">
        <IonItemOption
          color="danger"
          onClick={onDelete}
          aria-label={`Delete ${item.nm}`}
        >
          Delete
        </IonItemOption>
      </IonItemOptions>
    </IonItemSliding>
  );
};

export default ItemRow;
