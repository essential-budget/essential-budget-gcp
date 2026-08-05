/**
 * One shopping-list item row (shopping-list + recipes plan, sections 7.1, 11;
 * cold-start doc section 5).
 *
 * Check off (the core interaction, optimistic + HTTP-authoritative via the
 * hook), swipe to delete, tap the body to edit (name, quantity, price, note,
 * and the budget-item mapping all live in the edit dialog). The price cell
 * reflects the estimate source honestly: your own price, an "about $X near you"
 * community estimate (with the geo level it came from), or a manual price; when
 * nothing is known yet it shows nothing, NEVER $0.00 (cold-start doc section 2).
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
  /** Human label for this item's assignee (resolved from the roster), if known.
   * Rendered after "For ", so the viewer's own items resolve to "you".
   */
  assigneeLabel?: string | null;
  /** Opens the assignee picker for this item (D12 model C: any editor assigns).
   * Omitted when assignment is not available (no budget context). */
  onAssign?: () => void;
  /** Per-unit price at the store this row belongs to on the chosen trip plan.
   * When set it replaces the personal/community estimate on the row. */
  planPrice?: number;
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
  planPrice?: number;
}> = ({ item, cur, planPrice }) => {
  // On a chosen trip the row shows what that store charges, so a row, its
  // section subtotal and the plan total are always the same arithmetic. The
  // section header already names the store, so the source note is redundant.
  if (planPrice !== undefined) {
    return (
      <div className="shopping-item-row__price">
        <span className="shopping-item-row__amount">
          {NumberUtils.formatCurrency(
            Math.round(planPrice * (item.qty ?? 1)),
            cur,
          )}
        </span>
      </div>
    );
  }

  // Unpriced: show nothing (a plain row). A price fills in on its own once a
  // receipt (or a manual price) covers this product - never a tap-out to scan.
  if (item.estSource === 'none' || item.lineTotal === undefined) {
    return null;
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
  assigneeLabel,
  onAssign,
  planPrice,
}) => {
  const qty = quantityText(item);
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
          {(qty || showAssign) && (
            <div className="shopping-item-row__meta">
              {qty && (
                <IonNote className="shopping-item-row__qty">{qty}</IonNote>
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
          <PriceCell item={item} cur={cur} planPrice={planPrice} />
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
