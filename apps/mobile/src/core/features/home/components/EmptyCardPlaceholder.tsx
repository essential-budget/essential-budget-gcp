import React from 'react';
import { IonText, IonButton } from '@ionic/react';
import './EmptyCardPlaceholder.scss';

interface EmptyCardPlaceholderProps {
  title: string;
  message: string;
  /** Optional CTA button label */
  actionLabel?: string;
  /** Optional CTA button click handler */
  onAction?: () => void;
}

const EmptyCardPlaceholder: React.FC<EmptyCardPlaceholderProps> = ({
  title,
  message,
  actionLabel,
  onAction,
}) => {
  return (
    <div className="empty-card-placeholder">
      <IonText color="medium">
        <h3>{title}</h3>
        <p>{message}</p>
      </IonText>
      {actionLabel && onAction && (
        <IonButton
          fill="solid"
          onClick={onAction}
          className="empty-card-action"
        >
          {actionLabel}
        </IonButton>
      )}
    </div>
  );
};

export default EmptyCardPlaceholder;
