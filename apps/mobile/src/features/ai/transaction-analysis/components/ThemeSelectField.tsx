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
  onChange: (themeId: string) => void;
}

const ThemeSelectField: React.FC<ThemeSelectFieldProps> = ({
  value,
  onChange,
}) => {
  const [themeName, setThemeName] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const themeApiRef = useRef(ThemeApiService.getInstance());

  // Load initial theme name and auto-select first theme if none selected
  useEffect(() => {
    const initialize = async () => {
      try {
        const themeApi = themeApiRef.current;

        // If we have a value, fetch its name
        if (value) {
          try {
            const response = await themeApi.get(value);
            setThemeName(response.theme.nm);
          } catch {
            // Theme not found, clear the value
            setThemeName(null);
          }
        }

        // If no value selected, auto-select first available theme
        if (!value) {
          // Try user's themes first
          const userResponse = await themeApi.list();
          if (userResponse.themes.length > 0) {
            onChange(userResponse.themes[0].id);
            setThemeName(userResponse.themes[0].nm);
          } else {
            // Fall back to community themes
            const communityResponse = await themeApi.community({
              sortBy: 'popular',
              limit: 1,
            });
            if (communityResponse.themes.length > 0) {
              onChange(communityResponse.themes[0].id);
              setThemeName(communityResponse.themes[0].nm);
            }
          }
        }
      } catch (error) {
        console.error('[ThemeSelectField] Failed to initialize:', error);
      } finally {
        setIsLoading(false);
      }
    };

    initialize();
  }, []);

  const handleSelect = (themeId: string | null, name: string | null) => {
    if (themeId) {
      onChange(themeId);
      setThemeName(name);
    }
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
      <IonItem style={itemStyle}>
        <div style={{ width: '100%' }}>
          <FieldLabel
            label="Theme"
            required
            info="Select a theme to style this budget's colors and appearance."
            infoTriggerId="theme-select-info"
            stacked
          />
          {isLoading ? (
            <div style={{ padding: '10px 0' }}>
              <IonSpinner name="dots" style={{ width: '20px', height: '20px' }} />
            </div>
          ) : (
            <IonInput
              value={themeName || 'Select a theme...'}
              readonly
              onClick={() => setIsPickerOpen(true)}
              style={{
                cursor: 'pointer',
                '--background': 'var(--ion-color-step-50)',
                '--padding-start': '12px',
                '--padding-end': '12px',
                borderRadius: '8px',
              }}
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
