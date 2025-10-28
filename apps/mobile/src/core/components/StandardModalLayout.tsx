import React from 'react';
import {
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonButton,
  IonContent,
  IonModal,
  IonIcon,
} from '@ionic/react';
import { close, checkmark } from 'ionicons/icons';

interface StandardModalLayoutProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  breakpoints?: number[];
  initialBreakpoint?: number;
  canDismiss?: ((data?: any, role?: string) => Promise<boolean>) | boolean;
  onSave?: () => void | Promise<void>;
  saveDisabled?: boolean;
}

export default function StandardModalLayout({
  isOpen,
  onClose,
  title,
  children,
  breakpoints = [0, 1],
  initialBreakpoint = 1,
  canDismiss = true,
  onSave,
  saveDisabled = false,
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
          <IonTitle>{title}</IonTitle>
          <IonButtons slot="end">
            {onSave && (
              <IonButton
                onClick={onSave}
                disabled={saveDisabled}
                aria-label="Save"
                title="Save"
              >
                <IonIcon slot="icon-only" icon={checkmark} />
              </IonButton>
            )}
            <IonButton
              onClick={async () => {
                const canClose =
                  typeof canDismiss === 'function'
                    ? await canDismiss()
                    : canDismiss;
                if (canClose) {
                  onClose();
                }
              }}
              aria-label="Close"
              title="Close"
            >
              <IonIcon slot="icon-only" icon={close} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent>{children}</IonContent>
    </IonModal>
  );
}
