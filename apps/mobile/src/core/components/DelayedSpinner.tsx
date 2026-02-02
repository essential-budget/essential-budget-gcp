import React, { useEffect, useState } from 'react';
import { IonContent, IonSpinner } from '@ionic/react';

interface DelayedSpinnerProps {
  delay?: number;
  style?: React.CSSProperties;
  /** Use inline mode (no IonContent wrapper) for spinners inside cards/containers */
  inline?: boolean;
}

const DelayedSpinner: React.FC<DelayedSpinnerProps> = ({
  delay = 500,
  style,
  inline = false,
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

  const spinner = (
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
  );

  // Inline mode: no IonContent wrapper (for use inside cards/containers)
  if (inline) {
    return spinner;
  }

  // Full-page mode: wrap in IonContent for proper centering
  return (
    <IonContent className="ion-text-center">
      {spinner}
    </IonContent>
  );
};

export default DelayedSpinner;
