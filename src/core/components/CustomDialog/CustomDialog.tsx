import React from 'react';
import {
  IonModal,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonButton,
  IonIcon,
  IonButtons,
} from '@ionic/react';
import {
  informationCircle,
  warningOutline,
  alertCircle,
  close,
} from 'ionicons/icons';
import './CustomDialog.scss';

export interface DialogButton {
  text: string;
  role?: 'cancel' | 'destructive' | 'confirm';
  handler?: () => void | Promise<void>;
}

export type DialogType = 'none' | 'info' | 'warning' | 'error';

export interface CustomDialogProps {
  isOpen: boolean;
  onDidDismiss: () => void;
  title: string;
  body: React.ReactNode;
  buttons: DialogButton[];
  dialogType?: DialogType;
  showCloseButton?: boolean;
}

export const CustomDialog: React.FC<CustomDialogProps> = ({
  isOpen,
  onDidDismiss,
  title,
  body,
  buttons,
  dialogType = 'none',
  showCloseButton = true,
}) => {
  const getDialogIcon = () => {
    switch (dialogType) {
      case 'info':
        return informationCircle;
      case 'warning':
        return warningOutline;
      case 'error':
        return alertCircle;
      default:
        return null;
    }
  };

  const getDialogClass = () => {
    return `custom-dialog custom-dialog--${dialogType}`;
  };

  const handleButtonClick = async (button: DialogButton) => {
    if (button.handler) {
      await button.handler();
    }

    // Auto-dismiss for cancel role, or if no handler provided
    if (button.role === 'cancel' || !button.handler) {
      onDidDismiss();
    }
  };

  const icon = getDialogIcon();

  return (
    <IonModal
      isOpen={isOpen}
      onDidDismiss={onDidDismiss}
      className={getDialogClass()}
      backdropDismiss={true}
    >
      <div className="custom-dialog-container">
        <IonHeader>
          <IonToolbar>
            <IonTitle>
              <div className="dialog-title">
                {icon && (
                  <IonIcon
                    icon={icon}
                    className={`dialog-title__icon dialog-title__icon--${dialogType}`}
                  />
                )}
                <span className="dialog-title__text">{title}</span>
              </div>
            </IonTitle>
            {showCloseButton && (
              <IonButtons slot="end">
                <IonButton
                  fill="clear"
                  onClick={onDidDismiss}
                  className="dialog-close-button"
                >
                  <IonIcon icon={close} />
                </IonButton>
              </IonButtons>
            )}
          </IonToolbar>
        </IonHeader>

        <IonContent className="dialog-content">
          <div className="dialog-body">{body}</div>
        </IonContent>

        <div className="dialog-buttons">
          {buttons.map((button, index) => (
            <IonButton
              key={index}
              onClick={() => handleButtonClick(button)}
              fill={button.role === 'destructive' ? 'solid' : 'outline'}
              color={
                button.role === 'destructive'
                  ? 'danger'
                  : button.role === 'confirm'
                    ? 'primary'
                    : 'medium'
              }
              className={`dialog-button dialog-button--${button.role || 'default'}`}
            >
              {button.text}
            </IonButton>
          ))}
        </div>
      </div>
    </IonModal>
  );
};

export default CustomDialog;
