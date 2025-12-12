/**
 * IconSetSelectField - Dropdown for selecting an icon set during AI budget creation
 *
 * Loads user's icon sets and allows selection. Icon set is stored in budget.icnSetId
 * for runtime icon rendering when budget is opened.
 *
 * Icon set selection is required - auto-selects first available icon set on load.
 */

import React, { useState, useEffect } from 'react';
import { IonItem, IonSelect, IonSelectOption, IonSpinner } from '@ionic/react';
import FieldLabel from '@/core/components/FieldLabel';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';

interface IconSetSelectFieldProps {
  value: string | null;
  onChange: (iconSetId: string) => void;
}

const IconSetSelectField: React.FC<IconSetSelectFieldProps> = ({
  value,
  onChange,
}) => {
  const [iconSets, setIconSets] = useState<IconSetListItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const loadIconSets = async () => {
      try {
        const iconSetService = IconSetApiService.getInstance();
        const response = await iconSetService.list();
        const loadedIconSets = response.iconSets || [];
        setIconSets(loadedIconSets);

        // Auto-select first icon set if no value is set
        if (!value && loadedIconSets.length > 0) {
          onChange(loadedIconSets[0].id);
        }
      } catch (error) {
        console.error('[IconSetSelectField] Failed to load icon sets:', error);
      } finally {
        setIsLoading(false);
      }
    };

    loadIconSets();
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
          label="Icon Set"
          required
          info="Select an icon set for category and account icons."
          infoTriggerId="icon-set-select-info"
          stacked
        />
        {isLoading ? (
          <div style={{ padding: '10px 0' }}>
            <IonSpinner name="dots" style={{ width: '20px', height: '20px' }} />
          </div>
        ) : iconSets.length === 0 ? (
          <div
            style={{
              fontSize: '0.85em',
              color: 'var(--ion-color-danger)',
              marginTop: '4px',
            }}
          >
            No icon sets available. Create one in Settings → Icon Sets before creating a budget.
          </div>
        ) : (
          <IonSelect
            value={value}
            onIonChange={(e) => onChange(e.detail.value)}
            placeholder="Select an icon set"
            interface="popover"
            style={{ width: '100%', maxWidth: '100%' }}
          >
            {iconSets.map((iconSet) => (
              <IonSelectOption key={iconSet.id} value={iconSet.id}>
                {iconSet.nm}
              </IonSelectOption>
            ))}
          </IonSelect>
        )}
      </div>
    </IonItem>
  );
};

export default IconSetSelectField;
