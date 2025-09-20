import React from 'react';
import {
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonButton,
  IonSpinner,
  IonContent,
  IonModal,
} from '@ionic/react';

interface StandardModalLayoutProps {
  isOpen: boolean;
  cancelButtonText?: string;
  saveButtonText?: string;
  saveButtonColor?: string;
  onClose: () => void;
  onSave?: () => void;
  title: string;
  isSaving?: boolean;
  isValid?: boolean;
  children: React.ReactNode;
  breakpoints?: number[];
  initialBreakpoint?: number;
  canDismiss?: ((data?: any, role?: string) => Promise<boolean>) | boolean;
}

export default function StandardModalLayout({
  isOpen,
  cancelButtonText = 'Cancel',
  saveButtonText = 'Save',
  saveButtonColor,
  onClose,
  onSave,
  title,
  isSaving = false,
  isValid = true,
  children,
  breakpoints = [0, 1],
  initialBreakpoint = 1,
  canDismiss = true,
}: StandardModalLayoutProps) {
  return (
    <IonModal
      isOpen={isOpen}
      onDidDismiss={onClose}
      canDismiss={canDismiss}
      breakpoints={breakpoints}
      initialBreakpoint={initialBreakpoint}
    >
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonButton
              onClick={async () => {
                // Check if modal can be dismissed before closing
                const canClose = typeof canDismiss === 'function'
                  ? await canDismiss()
                  : canDismiss;
                if (canClose) {
                  onClose();
                }
              }}
              style={{ minWidth: '80px', justifyContent: 'flex-start' }}
            >
              {cancelButtonText}
            </IonButton>
          </IonButtons>

          <IonTitle className="ion-text-center">{title}</IonTitle>

          <IonButtons slot="end">
            {onSave ? (
              <IonButton
                strong={true}
                onClick={onSave}
                disabled={isSaving || !isValid}
                color={saveButtonColor}
                style={{ minWidth: '80px', justifyContent: 'flex-end' }}
              >
                {isSaving ? <IonSpinner name="dots" /> : saveButtonText}
              </IonButton>
            ) : (
              <IonButton
                style={{ minWidth: '80px', visibility: 'hidden' }}
                disabled
              >
                {/* Invisible placeholder to balance layout */}
              </IonButton>
            )}
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent>{children}</IonContent>
    </IonModal>
  );
}
