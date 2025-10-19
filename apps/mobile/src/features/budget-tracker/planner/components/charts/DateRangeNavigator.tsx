import React, { useState, useEffect, useMemo } from 'react';
import { IonButton, IonIcon } from '@ionic/react';
import { chevronBackOutline, chevronForwardOutline } from 'ionicons/icons';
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
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.innerWidth < 768,
  );

  const { fontSize } = useFontSize();
  const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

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
        color: 'var(--ion-color-medium)',
        // marginLeft: isMobile ? '8px' : '16px',
        flex: 1,
        width: `${Math.round(250 * fontSize)}px`,
        maxWidth: `${Math.round(250 * fontSize)}px`,
      }}
    >
      <IonButton
        fill="clear"
        size="small"
        onClick={onPrevious}
        disabled={!canGoPrevious}
        style={{
          '--padding-start': '0px',
          '--padding-end': '0px',
          minWidth: `${Math.round((isMobile ? 24 : 28) * fontSize)}px`,
          height: `${Math.round((isMobile ? 24 : 28) * fontSize)}px`,
          flexShrink: 0,
          margin: 0,
        }}
      >
        <IonIcon
          icon={chevronBackOutline}
          style={{ fontSize: `${isMobile ? scaledFontSizes.emptyStateSubtext : Math.round(20 * fontSize)}px` }}
        />
      </IonButton>
      <span
        style={{
          flex: '1 1 auto',
          minWidth: 0,
          textAlign: 'center',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          fontSize: `${isMobile ? scaledFontSizes.pieLabel : scaledFontSizes.legend}px`,
          padding: '0 2px',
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
          '--padding-start': '0px',
          '--padding-end': '0px',
          minWidth: `${Math.round((isMobile ? 24 : 28) * fontSize)}px`,
          height: `${Math.round((isMobile ? 24 : 28) * fontSize)}px`,
          flexShrink: 0,
          margin: 0,
        }}
      >
        <IonIcon
          icon={chevronForwardOutline}
          style={{ fontSize: `${isMobile ? scaledFontSizes.emptyStateSubtext : Math.round(20 * fontSize)}px` }}
        />
      </IonButton>
    </div>
  );
};

export default DateRangeNavigator;
