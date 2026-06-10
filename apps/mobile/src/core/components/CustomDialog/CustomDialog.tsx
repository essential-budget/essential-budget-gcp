import React from 'react';
import { IonButton } from '@ionic/react';
import {
  informationCircleOutline,
  warningOutline,
  alertCircleOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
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
        return informationCircleOutline;
      case 'warning':
        return warningOutline;
      case 'error':
        return alertCircleOutline;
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

  const titleContent = (
    <div className="dialog-title">
      {icon && (
        <Icon
          ionIcon={icon}
          className={`dialog-title__icon dialog-title__icon--${dialogType}`}
        />
      )}
      <span className="dialog-title__text">{title}</span>
    </div>
  );

  const footerContent = (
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
  );

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onDidDismiss}
      title={titleContent}
      className={getDialogClass()}
      hideSave={!showCloseButton}
      footer={footerContent}
    >
      <div className="dialog-body">{body}</div>
    </StandardModalLayout>
  );
};

export default CustomDialog;
