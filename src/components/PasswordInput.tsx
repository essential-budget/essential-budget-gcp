import { IonInput, IonButton, IonIcon } from '@ionic/react';
import { eye, eyeOff } from 'ionicons/icons';
import { useState } from 'react';
import { KeyboardEvent } from 'react';

interface PasswordInputProps {
  value: string;
  onInput: (value: string) => void;
  label?: string;
  showValidation?: boolean;
  maxLength?: number;
  onKeyDown?: (e: KeyboardEvent<HTMLIonInputElement>) => void;
}

const PasswordInput: React.FC<PasswordInputProps> = ({
  value,
  onInput,
  label,
  maxLength = 50,
  onKeyDown,
}) => {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <IonInput
      type={showPassword ? 'text' : 'password'}
      value={value}
      onIonInput={(e) => onInput(e.detail.value!)}
      onKeyDown={onKeyDown}
      clearInput={true}
      maxlength={maxLength}
      label={label}
      labelPlacement="stacked"
    >
      <IonButton
        slot="end"
        fill="clear"
        onClick={(e) => {
          e.stopPropagation();
          setShowPassword(!showPassword);
        }}
        style={{ position: 'absolute', right: '30px', padding: 0, zIndex: 1 }}
        className={value.length > 0 ? '' : 'ion-hide'}
      >
        <IonIcon slot="icon-only" icon={showPassword ? eyeOff : eye} />
      </IonButton>
    </IonInput>
  );
};

export default PasswordInput;
