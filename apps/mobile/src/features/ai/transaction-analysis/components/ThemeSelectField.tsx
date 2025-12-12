/**
 * ThemeSelectField - Dropdown for selecting a theme during AI budget creation
 *
 * Loads user's themes and allows selection. Theme is stored in budget.thmId
 * for runtime application when budget is opened.
 *
 * Theme selection is required - auto-selects first available theme on load.
 */

import React, { useState, useEffect } from 'react';
import { IonItem, IonSelect, IonSelectOption, IonSpinner } from '@ionic/react';
import FieldLabel from '@/core/components/FieldLabel';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';

interface ThemeSelectFieldProps {
  value: string | null;
  onChange: (themeId: string) => void;
}

const ThemeSelectField: React.FC<ThemeSelectFieldProps> = ({
  value,
  onChange,
}) => {
  const [themes, setThemes] = useState<ThemeListItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const loadThemes = async () => {
      try {
        const themeService = ThemeApiService.getInstance();
        const response = await themeService.list();
        const loadedThemes = response.themes || [];
        setThemes(loadedThemes);

        // Auto-select first theme if no value is set
        if (!value && loadedThemes.length > 0) {
          onChange(loadedThemes[0].id);
        }
      } catch (error) {
        console.error('[ThemeSelectField] Failed to load themes:', error);
      } finally {
        setIsLoading(false);
      }
    };

    loadThemes();
  }, []);

  const itemStyle = {
    display: 'flex',
    flexDirection: 'column',
    '--padding-start': '0',
    '--padding-end': '0',
    '--padding-bottom': '8px',
  };

  return (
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
        ) : themes.length === 0 ? (
          <div
            style={{
              fontSize: '0.85em',
              color: 'var(--ion-color-danger)',
              marginTop: '4px',
            }}
          >
            No themes available. Create one in Settings → Themes before creating a budget.
          </div>
        ) : (
          <IonSelect
            value={value}
            onIonChange={(e) => onChange(e.detail.value)}
            placeholder="Select a theme"
            interface="popover"
            style={{ width: '100%', maxWidth: '100%' }}
          >
            {themes.map((theme) => (
              <IonSelectOption key={theme.id} value={theme.id}>
                {theme.nm}
              </IonSelectOption>
            ))}
          </IonSelect>
        )}
      </div>
    </IonItem>
  );
};

export default ThemeSelectField;
