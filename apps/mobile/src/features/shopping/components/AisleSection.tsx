/**
 * One list section: a divider header plus its item rows (shopping-list +
 * recipes plan, section 7.2). Serves every grouping: an aisle, a store on the
 * split trip plan (which carries a subtotal), and the "Checked off" group, so
 * acquired items collapse to the bottom of the list.
 */

import React from 'react';
import { IonItemDivider, IonItemGroup, IonLabel, IonNote } from '@ionic/react';
import { NumberUtils } from '@my-eb-app/shared';
import type { EnrichedShoppingListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ItemGroup } from './groupItems';
import ItemRow from './ItemRow';

interface AisleSectionProps {
  group: ItemGroup;
  cur: string;
  onToggle: (item: EnrichedShoppingListItem, checked: boolean) => void;
  onEdit: (item: EnrichedShoppingListItem) => void;
  onDelete: (item: EnrichedShoppingListItem) => void;
  /** Resolve a row's assignee label for display ("you" or a member's name). */
  resolveAssignee?: (item: EnrichedShoppingListItem) => string | null;
  /** Open the assignee picker for a row (D12 model C). */
  onAssign?: (item: EnrichedShoppingListItem) => void;
  /** The chosen trip plan's per-unit price for a row, when there is one. */
  planPriceFor?: (item: EnrichedShoppingListItem) => number | undefined;
}

const AisleSection: React.FC<AisleSectionProps> = ({
  group,
  cur,
  onToggle,
  onEdit,
  onDelete,
  resolveAssignee,
  onAssign,
  planPriceFor,
}) => {
  return (
    <IonItemGroup className="shopping-aisle">
      <IonItemDivider sticky className="shopping-aisle__header">
        <IonLabel>{group.title}</IonLabel>
        {group.subtotal !== undefined && (
          <IonNote slot="end" className="shopping-aisle__subtotal">
            {NumberUtils.formatCurrency(group.subtotal, cur)}
          </IonNote>
        )}
      </IonItemDivider>
      {group.items.map((item) => (
        <ItemRow
          key={item.id}
          item={item}
          cur={cur}
          onToggle={(checked) => onToggle(item, checked)}
          onEdit={() => onEdit(item)}
          onDelete={() => onDelete(item)}
          assigneeLabel={resolveAssignee ? resolveAssignee(item) : null}
          onAssign={onAssign ? () => onAssign(item) : undefined}
          planPrice={planPriceFor ? planPriceFor(item) : undefined}
        />
      ))}
    </IonItemGroup>
  );
};

export default AisleSection;
