import React from 'react';
import { IonContent, IonText, IonButton } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';

interface ThemeDeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  theme: ThemeListItem;
}

const ThemeDeleteConfirmDialog: React.FC<ThemeDeleteConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  theme,
}) => {
  return (
    <StandardModalLayout isOpen={isOpen} onClose={onClose} title="Delete Theme">
      <IonContent>
        <div className="ion-padding">
          <IonText>
            <p style={{ marginBottom: '1rem' }}>
              Are you sure you want to permanently delete "{theme.nm}"?
            </p>
          </IonText>

          <IonText color="medium">
            <p>
              Budgets using this theme will revert to the default theme.
            </p>
          </IonText>

          <div className="modal-action-buttons">
            <IonButton
              className="responsive-button"
              color="danger"
              onClick={onConfirm}
            >
              Confirm Delete
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default ThemeDeleteConfirmDialog;
