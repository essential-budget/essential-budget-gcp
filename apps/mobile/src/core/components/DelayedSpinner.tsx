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
      role="status"
      // The caption names the state in full-page mode; the label only speaks
      // for the inline spinner that renders no words.
      aria-label={inline ? 'Loading' : undefined}
      style={{
        position: 'absolute',
        left: '50%',
        top: '50%',
        transform: 'translate(-50%, -50%)',
        textAlign: 'center',
        ...style,
      }}
    >
      <IonSpinner
        name="lines-sharp-small"
        color="primary"
        style={{ transform: 'scale(2)' }}
      />
      {/* Full-page mode says what is happening; an unlabelled grey spinner
          as the whole page state read as a stalled page (audit P3). Inline
          spinners sit beside their own context and keep just the label for
          assistive tech. */}
      {!inline && (
        <div
          style={{
            marginTop: '1.5rem',
            fontSize: '0.875rem',
            color: 'var(--eb-theme-text-muted, var(--ion-color-medium))',
          }}
        >
          Loading...
        </div>
      )}
    </div>
  );

  // Inline mode: no IonContent wrapper (for use inside cards/containers)
  if (inline) {
    return spinner;
  }

  // Full-page mode: wrap in IonContent for proper centering
  return <IonContent className="ion-text-center">{spinner}</IonContent>;
};

export default DelayedSpinner;
