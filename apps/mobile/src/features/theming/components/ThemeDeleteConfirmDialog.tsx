import React, { useState } from 'react';
import { IonText, IonButton } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';

interface ThemeDeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  theme: ThemeListItem;
}

const ThemeDeleteConfirmDialog: React.FC<ThemeDeleteConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  theme,
}) => {
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await onConfirm();
      onClose();
    } catch {
      setIsDeleting(false);
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Delete Theme"
      isLoading={isDeleting}
      useReadableFonts
    >
      <div
        className="ion-padding"
        style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}
      >
        <IonText>
          <p style={{ margin: 0 }}>
            Are you sure you want to permanently delete "{theme.nm}"?
          </p>
        </IonText>

        <IonText color="medium">
          <p style={{ margin: 0 }}>
            Budgets using this theme will revert to the default theme.
          </p>
        </IonText>

        <div
          className="modal-delete-button-container"
          style={{ marginTop: '32px' }}
        >
          <IonButton
            fill="clear"
            color="danger"
            onClick={handleDelete}
            disabled={isDeleting}
          >
            <Icon slot="start" icon="Trash" color="var(--ion-color-danger)" />
            Delete Theme
          </IonButton>
        </div>
      </div>
    </StandardModalLayout>
  );
};

export default ThemeDeleteConfirmDialog;
