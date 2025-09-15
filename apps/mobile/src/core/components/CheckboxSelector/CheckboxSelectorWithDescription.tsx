import {
  IonCheckbox,
  IonLabel,
  IonItem,
  IonNote,
} from '@ionic/react';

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
  // Handle click on the entire item to toggle the checkbox
  const handleItemClick = () => {
    if (!disabled) {
      onToggle(!checked);
    }
  };

  return (
    <IonItem
      className={`checkbox-selector ${className} ${disabled ? 'checkbox-selector-disabled' : ''}`}
      onClick={handleItemClick}
      button={!disabled}
      lines={lines}
    >
      <IonLabel>
        <h3>{label}</h3>
        <IonNote color="medium">{description || '\u00A0'}</IonNote>
      </IonLabel>
      <IonCheckbox
        checked={checked}
        onIonChange={(e) => {
          e.stopPropagation();
          onToggle(e.detail.checked);
        }}
        onClick={(e) => e.stopPropagation()}
        aria-label={label}
        disabled={disabled}
      />
    </IonItem>
  );
};

export default CheckboxSelectorWithDescription;