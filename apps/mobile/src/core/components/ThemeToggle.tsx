import { IonButton, IonIcon } from '@ionic/react';
import { sunny, moon } from 'ionicons/icons';
import { useTheme } from '@/core/contexts/ThemeContext';

interface ThemeToggleProps {
  slot?: string;
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({ slot }) => {
  const { isDark, toggleTheme } = useTheme();

  return (
    <IonButton
      onClick={() => {
        toggleTheme();
      }}
      slot={slot}
      title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
    >
      <IonIcon slot="icon-only" icon={isDark ? sunny : moon} />
    </IonButton>
  );
};
