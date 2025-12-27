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
import { close, checkmark, arrowForward, arrowBack } from 'ionicons/icons';
import './StandardModalLayout.scss';

interface StandardModalLayoutProps {
  isOpen: boolean;
  onClose: () => void;
  title: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  breakpoints?: number[];
  initialBreakpoint?: number;
  canDismiss?: ((data?: any, role?: string) => Promise<boolean>) | boolean;
  onSave?: () => void | Promise<void>;
  saveDisabled?: boolean;
  hideSave?: boolean;
  onNext?: () => void | Promise<void>;
  nextDisabled?: boolean;
  onBack?: () => void | Promise<void>;
  highlightNext?: boolean;
  highlightSave?: boolean;
  /** Extra buttons to render before the standard header buttons */
  extraHeaderButtons?: React.ReactNode;
  /** Additional CSS class name for the modal */
  className?: string;
}

export default function StandardModalLayout({
  isOpen,
  onClose,
  title,
  children,
  footer,
  breakpoints = [0, 1],
  initialBreakpoint = 1,
  canDismiss = true,
  onSave,
  saveDisabled = false,
  hideSave = false,
  onNext,
  nextDisabled = false,
  onBack,
  highlightNext = false,
  highlightSave = false,
  extraHeaderButtons,
  className,
}: StandardModalLayoutProps) {
  return (
    <IonModal
      isOpen={isOpen}
      onDidDismiss={onClose}
      canDismiss={canDismiss}
      breakpoints={breakpoints}
      initialBreakpoint={initialBreakpoint}
      className={`standard-modal-layout ${className || ''}`}
    >
      <IonHeader>
        <IonToolbar>
          <IonTitle>{title}</IonTitle>
          <IonButtons slot="end">
            {extraHeaderButtons}
            {onBack && (
              <IonButton onClick={onBack} aria-label="Back" title="Back">
                <IonIcon slot="icon-only" icon={arrowBack} />
              </IonButton>
            )}
            {onNext && (
              <IonButton
                onClick={onNext}
                disabled={nextDisabled}
                aria-label="Next"
                title="Next"
                className={highlightNext ? 'highlight-pulse' : ''}
              >
                <IonIcon slot="icon-only" icon={arrowForward} />
              </IonButton>
            )}
            {onSave && !hideSave && (
              <IonButton
                onClick={onSave}
                disabled={saveDisabled}
                aria-label="Save"
                title="Save"
                className={highlightSave ? 'highlight-pulse' : ''}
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
      {footer}
    </IonModal>
  );
}
