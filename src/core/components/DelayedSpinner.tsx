import React, { useEffect, useState } from 'react';
import { IonContent, IonSpinner } from '@ionic/react';

interface DelayedSpinnerProps {
  delay?: number;
  style?: React.CSSProperties;
}

const DelayedSpinner: React.FC<DelayedSpinnerProps> = ({
  delay = 500,
  style,
}) => {
  const [showSpinner, setShowSpinner] = useState(false);

  useEffect(() => {
    if (delay === 0) {
      setShowSpinner(true);
      return;
    }

    const timer = setTimeout(() => {
      setShowSpinner(true);
    }, delay);

    return () => clearTimeout(timer);
  }, [delay]);

  if (!showSpinner) return null;

  return (
    <IonContent className="ion-text-center">
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          transform: 'translate(-50%, -50%)',
          ...style,
        }}
      >
        <IonSpinner
          name="lines-sharp-small"
          style={{ transform: 'scale(2)' }}
        />
      </div>
    </IonContent>
  );
};

export default DelayedSpinner;
