import React, { useEffect } from 'react';
import { IonSelect, IonSelectOption } from '@ionic/react';

export type PeriodType = 'daily' | 'weekly' | 'payperiod' | 'monthly' | 'quarterly' | 'yearly';

interface PeriodSelectorProps {
  value: PeriodType;
  onChange: (value: PeriodType) => void;
  storageKey: string;
  excludePeriods?: PeriodType[];
}

const PeriodSelector: React.FC<PeriodSelectorProps> = ({ value, onChange, storageKey, excludePeriods = [] }) => {
  // Load saved period preference only once when storageKey is first set
  const [hasLoaded, setHasLoaded] = React.useState(false);
  
  useEffect(() => {
    if (!hasLoaded) {
      const saved = localStorage.getItem(storageKey);
      if (saved && ['daily', 'weekly', 'payperiod', 'monthly', 'quarterly', 'yearly'].includes(saved)) {
        // Only call onChange if the saved value is different from current value
        if (saved !== value) {
          onChange(saved as PeriodType);
        }
      }
      setHasLoaded(true);
    }
  }, [hasLoaded, storageKey, value, onChange]);

  // Save period preference when changed
  const handleChange = (newValue: PeriodType) => {
    onChange(newValue);
    localStorage.setItem(storageKey, newValue);
  };

  return (
    <IonSelect 
      value={value}
      onIonChange={(e) => handleChange(e.detail.value)}
      interface="popover"
      style={{ 
        minWidth: '140px',
        '--padding-start': '8px',
        '--padding-end': '8px',
      }}
    >
      {!excludePeriods.includes('daily') && <IonSelectOption value="daily">Daily</IonSelectOption>}
      {!excludePeriods.includes('weekly') && <IonSelectOption value="weekly">Weekly</IonSelectOption>}
      {!excludePeriods.includes('payperiod') && <IonSelectOption value="payperiod">Pay Period</IonSelectOption>}
      {!excludePeriods.includes('monthly') && <IonSelectOption value="monthly">Monthly</IonSelectOption>}
      {!excludePeriods.includes('quarterly') && <IonSelectOption value="quarterly">Quarterly</IonSelectOption>}
      {!excludePeriods.includes('yearly') && <IonSelectOption value="yearly">Yearly</IonSelectOption>}
    </IonSelect>
  );
};

export default PeriodSelector;