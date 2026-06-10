import React, { useEffect, useState, useMemo } from 'react';
import { IonSelect, IonSelectOption } from '@ionic/react';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import { StorageUtils } from '@/core/utils/StorageUtils';

export type PeriodType =
  | 'daily'
  | 'weekly'
  | 'payperiod'
  | 'monthly'
  | 'quarterly'
  | 'yearly';

interface PeriodSelectorProps {
  value: PeriodType;
  onChange: (value: PeriodType) => void;
  storageKey: string;
  excludePeriods?: PeriodType[];
}

const PeriodSelector: React.FC<PeriodSelectorProps> = ({
  value,
  onChange,
  storageKey,
  excludePeriods = [],
}) => {
  // Load saved period preference only once when storageKey is first set
  const [hasLoaded, setHasLoaded] = React.useState(false);
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.innerWidth < 768,
  );

  const { fontSize } = useFontSize();
  const scaledFontSizes = useMemo(
    () => getScaledChartFonts(fontSize),
    [fontSize],
  );

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile((prev) => (prev === mobile ? prev : mobile));
    };
    // Debounce resize handler
    let rafId: number;
    const debouncedResize = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(handleResize);
    };
    window.addEventListener('resize', debouncedResize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', debouncedResize);
    };
  }, []);

  useEffect(() => {
    if (!hasLoaded) {
      const loadSavedPeriod = async () => {
        const saved = await StorageUtils.get(storageKey);
        if (
          saved &&
          [
            'daily',
            'weekly',
            'payperiod',
            'monthly',
            'quarterly',
            'yearly',
          ].includes(saved)
        ) {
          // Only call onChange if the saved value is different from current value
          if (saved !== value) {
            onChange(saved as PeriodType);
          }
        }
        setHasLoaded(true);
      };
      loadSavedPeriod();
    }
  }, [hasLoaded, storageKey, value, onChange]);

  // Save period preference when changed
  const handleChange = async (newValue: PeriodType) => {
    onChange(newValue);
    await StorageUtils.set(storageKey, newValue);
  };

  return (
    <IonSelect
      value={value}
      onIonChange={(e) => handleChange(e.detail.value)}
      interface="alert"
      interfaceOptions={{
        header: 'Time Period',
      }}
      style={{
        '--padding-start': '0',
        '--padding-end': '0',
        fontSize: `${isMobile ? scaledFontSizes.pieLabel : scaledFontSizes.legend}px`,
        '--border-style': 'none',
        '--highlight-height': '0px',
        '--ripple-color': 'transparent',
        '--padding-top': '4px',
        '--padding-bottom': '4px',
        marginLeft: isMobile ? '4px' : '12px',
        marginRight: isMobile ? '8px' : '12px',
        minWidth: '85px',
        overflow: 'hidden',
      }}
    >
      {!excludePeriods.includes('daily') && (
        <IonSelectOption value="daily">Daily</IonSelectOption>
      )}
      {!excludePeriods.includes('weekly') && (
        <IonSelectOption value="weekly">Weekly</IonSelectOption>
      )}
      {!excludePeriods.includes('payperiod') && (
        <IonSelectOption value="payperiod">Pay Period</IonSelectOption>
      )}
      {!excludePeriods.includes('monthly') && (
        <IonSelectOption value="monthly">Monthly</IonSelectOption>
      )}
      {!excludePeriods.includes('quarterly') && (
        <IonSelectOption value="quarterly">Quarterly</IonSelectOption>
      )}
      {!excludePeriods.includes('yearly') && (
        <IonSelectOption value="yearly">Yearly</IonSelectOption>
      )}
    </IonSelect>
  );
};

export default PeriodSelector;
