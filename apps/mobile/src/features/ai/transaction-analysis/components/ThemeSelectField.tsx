/**
 * ThemeSelectField - Field for selecting a theme during AI budget creation
 *
 * Uses ThemePickerModal to allow selection from user's themes or community.
 * Theme is stored in budget.thmId for runtime application when budget is opened.
 *
 * Theme selection is required - auto-selects first available theme on load.
 */

import React, { useState, useEffect, useRef } from 'react';
import { IonItem, IonInput, IonSpinner } from '@ionic/react';
import FieldLabel from '@/core/components/FieldLabel';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { ThemePickerModal } from '@/features/theming/components/ThemePickerModal';

interface ThemeSelectFieldProps {
  value: string | null;
  onChange: (themeId: string | null) => void;
}

const ThemeSelectField: React.FC<ThemeSelectFieldProps> = ({
  value,
  onChange,
}) => {
  const [themeName, setThemeName] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const themeApiRef = useRef(ThemeApiService.getInstance());

  // Load theme name if a value is provided
  useEffect(() => {
    const initialize = async () => {
      try {
        if (value) {
          const themeApi = themeApiRef.current;
          try {
            const response = await themeApi.get(value);
            setThemeName(response.theme.nm);
          } catch {
            // Theme not found, clear the name
            setThemeName(null);
          }
        }
      } catch (error) {
        console.error('[ThemeSelectField] Failed to initialize:', error);
      } finally {
        setIsLoading(false);
      }
    };

    initialize();
  }, [value]);

  const handleSelect = (themeId: string | null, name: string | null) => {
    onChange(themeId);
    setThemeName(name);
  };

  const itemStyle = {
    display: 'flex',
    flexDirection: 'column',
    '--padding-start': '0',
    '--padding-end': '0',
    '--padding-bottom': '8px',
  };

  return (
    <>
      <IonItem
        button
        detail={true}
        style={itemStyle}
        onClick={() => setIsPickerOpen(true)}
        disabled={isLoading}
      >
        <div style={{ width: '100%' }}>
          <FieldLabel label="Theme" stacked />
          {isLoading ? (
            <IonSpinner name="dots" style={{ width: '16px', height: '16px' }} />
          ) : (
            <IonInput
              className="no-underline"
              value={themeName || (value ? 'Custom' : 'Default')}
              readonly
            />
          )}
        </div>
      </IonItem>

      <ThemePickerModal
        isOpen={isPickerOpen}
        selectedId={value}
        onSelect={handleSelect}
        onClose={() => setIsPickerOpen(false)}
      />
    </>
  );
};

export default ThemeSelectField;
