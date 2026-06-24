/**
 * Pick who is responsible for a shopping-list item (shopping-list + recipes
 * plan, 7.1b; D12 model C: anyone-assigns-anyone).
 *
 * Any editor can assign any item to any budget member, claim it for themselves,
 * or clear the assignment. Selection acts immediately (like
 * ProductMappingPicker), so there is no Save button. This sheet only reports the
 * choice via `onAssign`; the page drives it through
 * `useShoppingListDetail.assignItem` (the canonical tap-to-act path, like
 * `setItemChecked`) via plain `request`, so a failure or version conflict
 * surfaces a toast (D12 guardrail 4). It is NOT `editItem`, whose
 * `requestOrThrow` + `showErrorToast:false` would swallow a failure outside a
 * modal. assign sends a member's pgUserId, claim sends my own, clear sends null.
 * The roster comes from the edit-gated `assignable-members` endpoint; if the
 * viewer is a non-editor it is empty (claim-for-self still works).
 */

import React from 'react';
import {
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonSpinner,
} from '@ionic/react';
import { checkmarkOutline, personOutline } from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { AssignableMember } from '@my-eb-app/shared/schemas/budget-tracker';

interface AssigneePickerSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** The item's name, for the sheet title. */
  itemName: string | null;
  /** Who the item is currently assigned to (pgUserId), or undefined. */
  currentAssignee: string | undefined;
  /** The current viewer's pgUserId, so "me" reads as "Me". */
  currentUserId: string | undefined;
  /** Budget members to choose from (empty when the viewer is not an editor). */
  members: AssignableMember[];
  /** True until the roster has loaded. */
  membersLoading: boolean;
  /** Assign to a member's pgUserId, or null to clear. */
  onAssign: (pgUserId: string | null) => void;
}

const AssigneePickerSheet: React.FC<AssigneePickerSheetProps> = ({
  isOpen,
  onClose,
  itemName,
  currentAssignee,
  currentUserId,
  members,
  membersLoading,
  onAssign,
}) => {
  const choose = (pgUserId: string | null) => {
    // Tapping the current assignee is a no-op beyond closing.
    if (pgUserId !== (currentAssignee ?? null)) onAssign(pgUserId);
    onClose();
  };

  // "Me" is offered separately so claim-for-self works even with an empty
  // roster (a non-editor still claims). Avoid listing the viewer twice.
  const others = currentUserId
    ? members.filter((m) => m.pgUserId !== currentUserId)
    : members;
  const meIsAssigned = Boolean(
    currentUserId && currentAssignee === currentUserId,
  );

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={itemName ? `Who's getting ${itemName}?` : 'Assign item'}
      hideSave
    >
      <IonList>
        {currentUserId && (
          <IonItem
            button
            detail={false}
            lines="none"
            onClick={() => choose(currentUserId)}
          >
            {meIsAssigned && (
              <IonIcon
                slot="start"
                icon={checkmarkOutline}
                color="primary"
                aria-hidden="true"
              />
            )}
            <IonLabel>Me</IonLabel>
          </IonItem>
        )}

        {membersLoading ? (
          <IonItem lines="none">
            <IonSpinner slot="start" name="dots" aria-hidden="true" />
            <IonLabel color="medium">Loading members...</IonLabel>
          </IonItem>
        ) : (
          others.map((m) => (
            <IonItem
              key={m.pgUserId}
              button
              detail={false}
              lines="none"
              onClick={() => choose(m.pgUserId)}
            >
              {m.pgUserId === currentAssignee ? (
                <IonIcon
                  slot="start"
                  icon={checkmarkOutline}
                  color="primary"
                  aria-hidden="true"
                />
              ) : (
                <IonIcon
                  slot="start"
                  icon={personOutline}
                  color="medium"
                  aria-hidden="true"
                />
              )}
              <IonLabel>{m.label}</IonLabel>
            </IonItem>
          ))
        )}

        {currentAssignee && (
          <IonItem
            button
            detail={false}
            lines="none"
            onClick={() => choose(null)}
          >
            <IonLabel color="medium">Unassign</IonLabel>
          </IonItem>
        )}

        {!membersLoading && others.length === 0 && !currentUserId && (
          <IonItem lines="none">
            <IonNote>No one to assign yet.</IonNote>
          </IonItem>
        )}
      </IonList>
    </StandardModalLayout>
  );
};

export default AssigneePickerSheet;
