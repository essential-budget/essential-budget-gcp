/**
 * One aisle section: a divider header plus its item rows (shopping-list +
 * recipes plan, section 7.2). The "Checked off" group renders the same way, so
 * acquired items collapse to the bottom of the list.
 */

import React from 'react';
import { IonItemDivider, IonItemGroup, IonLabel } from '@ionic/react';
import type { EnrichedShoppingListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ItemGroup } from './groupItems';
import ItemRow from './ItemRow';

interface AisleSectionProps {
  group: ItemGroup;
  cur: string;
  onToggle: (item: EnrichedShoppingListItem, checked: boolean) => void;
  onEdit: (item: EnrichedShoppingListItem) => void;
  onDelete: (item: EnrichedShoppingListItem) => void;
  onScan?: () => void;
  /** Resolve a row's budget-item mapping for display (rule or override). */
  resolveMapping?: (
    item: EnrichedShoppingListItem,
  ) => { name: string; viaOverride: boolean } | null;
  /** Open the budget-item picker for a row's product. */
  onMap?: (item: EnrichedShoppingListItem) => void;
  /** Resolve a row's assignee label for display ("Mine" or a member's name). */
  resolveAssignee?: (item: EnrichedShoppingListItem) => string | null;
  /** Open the assignee picker for a row (D12 model C). */
  onAssign?: (item: EnrichedShoppingListItem) => void;
}

const AisleSection: React.FC<AisleSectionProps> = ({
  group,
  cur,
  onToggle,
  onEdit,
  onDelete,
  onScan,
  resolveMapping,
  onMap,
  resolveAssignee,
  onAssign,
}) => {
  return (
    <IonItemGroup className="shopping-aisle">
      <IonItemDivider sticky className="shopping-aisle__header">
        <IonLabel>{group.title}</IonLabel>
      </IonItemDivider>
      {group.items.map((item) => (
        <ItemRow
          key={item.id}
          item={item}
          cur={cur}
          onToggle={(checked) => onToggle(item, checked)}
          onEdit={() => onEdit(item)}
          onDelete={() => onDelete(item)}
          onScan={onScan}
          mapping={resolveMapping ? resolveMapping(item) : null}
          onMap={onMap ? () => onMap(item) : undefined}
          assigneeLabel={resolveAssignee ? resolveAssignee(item) : null}
          onAssign={onAssign ? () => onAssign(item) : undefined}
        />
      ))}
    </IonItemGroup>
  );
};

export default AisleSection;
