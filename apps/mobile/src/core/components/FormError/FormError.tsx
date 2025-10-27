import React from 'react';
import { IonNote } from '@ionic/react';
import './FormError.scss';

interface FormErrorProps {
  message: string;
  show?: boolean;
  className?: string;
}

const FormError: React.FC<FormErrorProps> = ({
  message,
  show = true,
  className = '',
}) => {
  if (!show || !message) {
    return null;
  }

  return <IonNote className={`form-error ${className}`}>{message}</IonNote>;
};

export default FormError;
