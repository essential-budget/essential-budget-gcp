import {
  IonLabel,
  IonItem,
} from '@ionic/react';
import { EBCheckbox } from '@/core/components/EBCheckbox';

import './CheckboxSelector.scss';

interface CheckboxSelectorProps {
  label: string;
  checked: boolean;
  onToggle: (checked: boolean) => void;
  lines?: 'full' | 'inset' | 'none';
  className?: string;
}

const CheckboxSelector: React.FC<CheckboxSelectorProps> = ({
  label,
  checked,
  onToggle,
  lines = 'none',
  className = '',
}) => {
  return (
    <IonItem
      className={`checkbox-selector ${className}`}
      lines={lines}
    >
      <div className="checkbox-container">
        <IonLabel className="checkbox-label">{label}</IonLabel>
        <EBCheckbox
          checked={checked}
          onIonChange={(e) => {
            onToggle(e.detail.checked);
          }}
          aria-label={label}
        />
      </div>
    </IonItem>
  );
};

export default CheckboxSelector;