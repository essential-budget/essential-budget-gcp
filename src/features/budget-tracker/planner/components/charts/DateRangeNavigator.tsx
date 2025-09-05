import React from 'react';
import { IonButton, IonIcon } from '@ionic/react';
import { chevronBackOutline, chevronForwardOutline } from 'ionicons/icons';

interface DateRangeNavigatorProps {
  dateRangeText: string;
  onPrevious: () => void;
  onNext: () => void;
  canGoPrevious?: boolean;
  canGoNext?: boolean;
}

const DateRangeNavigator: React.FC<DateRangeNavigatorProps> = ({
  dateRangeText,
  onPrevious,
  onNext,
  canGoPrevious = true,
  canGoNext = true,
}) => {
  return (
    <div style={{ 
      display: 'flex', 
      alignItems: 'center', 
      gap: '8px',
      fontSize: '14px',
      color: 'var(--ion-color-medium)'
    }}>
      <IonButton
        fill="clear"
        size="small"
        onClick={onPrevious}
        disabled={!canGoPrevious}
        style={{ 
          '--padding-start': '4px',
          '--padding-end': '4px',
          minWidth: '32px',
          height: '32px'
        }}
      >
        <IonIcon icon={chevronBackOutline} />
      </IonButton>
      <span style={{ 
        minWidth: '180px', 
        textAlign: 'center',
        whiteSpace: 'nowrap'
      }}>
        {dateRangeText}
      </span>
      <IonButton
        fill="clear"
        size="small"
        onClick={onNext}
        disabled={!canGoNext}
        style={{ 
          '--padding-start': '4px',
          '--padding-end': '4px',
          minWidth: '32px',
          height: '32px'
        }}
      >
        <IonIcon icon={chevronForwardOutline} />
      </IonButton>
    </div>
  );
};

export default DateRangeNavigator;