import React from 'react';
import { IonText } from '@ionic/react';
import './EmptyCardPlaceholder.scss';

interface EmptyCardPlaceholderProps {
  title: string;
  message: string;
}

const EmptyCardPlaceholder: React.FC<EmptyCardPlaceholderProps> = ({
  title,
  message,
}) => {
  return (
    <div className="empty-card-placeholder">
      <IonText color="medium">
        <h3>{title}</h3>
        <p>{message}</p>
      </IonText>
    </div>
  );
};

export default EmptyCardPlaceholder;
