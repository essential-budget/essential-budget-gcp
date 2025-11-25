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

  // Optionally remove current year from single period formats (not date ranges)
  const formatDateText = (text: string) => {
    // Check if this looks like a date range (contains a dash)
    const isDateRange = text.includes(' - ');

    // Check if this is a quarterly format (starts with Q)
    const isQuarterly = text.startsWith('Q');

    // Keep year for date ranges, single dates, and quarterly periods
    // Only remove current year for monthly formats like "Jan 2025"
    if (!isDateRange && !text.includes(',') && !isQuarterly) {
      const currentYear = new Date().getFullYear();
      // Remove year from formats like "Jan 2025" if current year
      const formattedText = text.replace(
        new RegExp(` ${currentYear}$`, 'g'),
        '',
      );
      return formattedText;
    }

    return text;
  };
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '0px',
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
        }}
      >
        {formatDateText(dateRangeText)}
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
