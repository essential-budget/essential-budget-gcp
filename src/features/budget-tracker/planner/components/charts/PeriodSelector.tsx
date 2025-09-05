import React, { useEffect } from 'react';
import { IonSelect, IonSelectOption } from '@ionic/react';

export type PeriodType = 'daily' | 'weekly' | 'payperiod' | 'monthly' | 'quarterly' | 'yearly';

interface PeriodSelectorProps {
  value: PeriodType;
  onChange: (value: PeriodType) => void;
  storageKey: string;
}

const PeriodSelector: React.FC<PeriodSelectorProps> = ({ value, onChange, storageKey }) => {
  // Load saved period preference
  useEffect(() => {
    const saved = localStorage.getItem(storageKey);
    if (saved && ['daily', 'weekly', 'payperiod', 'monthly', 'quarterly', 'yearly'].includes(saved)) {
      onChange(saved as PeriodType);
    }
  }, [storageKey]);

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
      <IonSelectOption value="daily">Daily</IonSelectOption>
      <IonSelectOption value="weekly">Weekly</IonSelectOption>
      <IonSelectOption value="payperiod">Pay Period</IonSelectOption>
      <IonSelectOption value="monthly">Monthly</IonSelectOption>
      <IonSelectOption value="quarterly">Quarterly</IonSelectOption>
      <IonSelectOption value="yearly">Yearly</IonSelectOption>
    </IonSelect>
  );
};

export default PeriodSelector;