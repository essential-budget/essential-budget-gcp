import React from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  IonSpinner,
} from '@ionic/react';
import { add, globeOutline } from 'ionicons/icons';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';

interface IconSetsToolbarProps {
  segment: 'my' | 'community';
  loading: boolean;
  selectedIconSet: IconSetListItem | null;
  onCreate: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onPublish: () => void;
}

const IconSetsToolbar: React.FC<IconSetsToolbarProps> = ({
  segment,
  loading,
  selectedIconSet,
  onCreate,
  onEdit,
  onDelete,
  onPublish,
}) => {
  const isPublished = selectedIconSet?.pub ?? false;

  return (
    <IonToolbar>
      <IonButtons slot="start">
        {loading && <IonSpinner name="crescent" />}
      </IonButtons>
      <IonButtons slot="end">
        {segment === 'my' && (
          <>
            <IonButton onClick={onCreate} title="New Icon Set">
              <IonIcon slot="icon-only" icon={add} />
            </IonButton>
            <IonButton
              onClick={onEdit}
              disabled={!selectedIconSet}
              title="Edit Icon Set"
            >
              <IonIcon
                className="lucide-icon"
                slot="icon-only"
                src="/assets/icons/pencil.svg"
              />
            </IonButton>
            <IonButton
              onClick={onDelete}
              disabled={!selectedIconSet}
              title="Delete Icon Set"
            >
              <IonIcon
                className="lucide-icon"
                slot="icon-only"
                src="/assets/icons/trash.svg"
              />
            </IonButton>
            <IonButton
              onClick={onPublish}
              disabled={!selectedIconSet}
              title={isPublished ? 'Unpublish Icon Set' : 'Publish Icon Set'}
            >
              <IonIcon
                slot="icon-only"
                icon={globeOutline}
                style={{ opacity: isPublished ? 1 : 0.5 }}
              />
            </IonButton>
          </>
        )}
      </IonButtons>
    </IonToolbar>
  );
};

export default IconSetsToolbar;
