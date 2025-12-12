import React, { useMemo } from 'react';
import { IonButton, IonIcon } from '@ionic/react';
import { chevronBack, chevronForward } from 'ionicons/icons';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';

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
  const { fontSize } = useFontSize();
  const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        minWidth: '160px',
        fontSize: `${scaledFontSizes.legend}px`,
        color: 'var(--ion-text-color)',
      }}
    >
      <IonButton
        fill="clear"
        size="small"
        onClick={onPrevious}
        disabled={!canGoPrevious}
        style={{
          '--padding-start': '0',
          '--padding-end': '0',
          minHeight: '32px',
          height: '32px',
          width: '32px',
          minWidth: '32px',
        }}
      >
        <IonIcon slot="icon-only" icon={chevronBack} style={{ fontSize: '20px' }} />
      </IonButton>
      <span
        style={{
          whiteSpace: 'nowrap',
          fontSize: `${scaledFontSizes.legend}px`,
          padding: '0 4px',
          margin: 0,
          textAlign: 'center',
          flex: 1,
        }}
      >
        {dateRangeText}
      </span>
      <IonButton
        fill="clear"
        size="small"
        onClick={onNext}
        disabled={!canGoNext}
        style={{
          '--padding-start': '0',
          '--padding-end': '0',
          minHeight: '32px',
          height: '32px',
          width: '32px',
          minWidth: '32px',
        }}
      >
        <IonIcon slot="icon-only" icon={chevronForward} style={{ fontSize: '20px' }} />
      </IonButton>
    </div>
  );
};

export default DateRangeNavigator;
