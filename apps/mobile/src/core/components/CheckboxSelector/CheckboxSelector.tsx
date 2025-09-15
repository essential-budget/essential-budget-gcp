import {
  IonCheckbox,
  IonLabel,
  IonItem,
} from '@ionic/react';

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
  // Handle click on the entire item to toggle the checkbox
  const handleItemClick = () => {
    onToggle(!checked);
  };

  return (
    <IonItem
      className={`checkbox-selector ${className}`}
      onClick={handleItemClick}
      button={true}
      lines={lines}
    >
      <div className="checkbox-container">
        <IonLabel className="checkbox-label">{label}</IonLabel>
        <IonCheckbox
          checked={checked}
          onIonChange={(e) => {
            e.stopPropagation();
            onToggle(e.detail.checked);
          }}
          onClick={(e) => e.stopPropagation()}
          aria-label={label}
        />
      </div>
    </IonItem>
  );
};

export default CheckboxSelector;