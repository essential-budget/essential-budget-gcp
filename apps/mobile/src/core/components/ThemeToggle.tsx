import { sunny, moon } from 'ionicons/icons';
import { useTheme } from '@/core/contexts/ThemeContext';
import { IconButton } from '@/core/components/IconButton';

export const ThemeToggle: React.FC = () => {
  const { isDark, toggleTheme } = useTheme();

  return (
    <IconButton
      ionIcon={isDark ? moon : sunny}
      onClick={toggleTheme}
      ariaLabel={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
    />
  );
};
