import {
  IonLabel,
  IonItem,
  IonNote,
} from '@ionic/react';
import { EBCheckbox } from '@/core/components/EBCheckbox';

import './CheckboxSelector.scss';

interface CheckboxSelectorWithDescriptionProps {
  label: string;
  description?: string;
  checked: boolean;
  onToggle: (checked: boolean) => void;
  disabled?: boolean;
  lines?: 'full' | 'inset' | 'none';
  className?: string;
}

const CheckboxSelectorWithDescription: React.FC<CheckboxSelectorWithDescriptionProps> = ({
  label,
  description,
  checked,
  onToggle,
  disabled = false,
  lines = 'none',
  className = '',
}) => {
  return (
    <IonItem
      className={`checkbox-selector ${className} ${disabled ? 'checkbox-selector-disabled' : ''}`}
      lines={lines}
    >
      <IonLabel>
        <h3>{label}</h3>
        <IonNote color="medium">{description || '\u00A0'}</IonNote>
      </IonLabel>
      <EBCheckbox
        checked={checked}
        onIonChange={(e) => {
          onToggle(e.detail.checked);
        }}
        aria-label={label}
        disabled={disabled}
      />
    </IonItem>
  );
};

export default CheckboxSelectorWithDescription;