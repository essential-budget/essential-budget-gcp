/**
 * IconSetSelectField - Field for selecting an icon set during AI budget creation
 *
 * Uses IconSetPickerModal to allow selection from user's icon sets or community.
 * Icon set is stored in budget.icnSetId for runtime icon rendering when budget is opened.
 *
 * Icon set selection is required - auto-selects first available icon set on load.
 */

import React, { useState, useEffect, useRef } from 'react';
import { IonItem, IonInput, IonSpinner } from '@ionic/react';
import FieldLabel from '@/core/components/FieldLabel';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import { IconSetPickerModal } from '@/features/theming/components/IconSetPickerModal';

interface IconSetSelectFieldProps {
  value: string | null;
  onChange: (iconSetId: string) => void;
}

const IconSetSelectField: React.FC<IconSetSelectFieldProps> = ({
  value,
  onChange,
}) => {
  const [iconSetName, setIconSetName] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const iconSetApiRef = useRef(IconSetApiService.getInstance());

  // Load initial icon set name and auto-select first icon set if none selected
  useEffect(() => {
    const initialize = async () => {
      try {
        const iconSetApi = iconSetApiRef.current;

        // If we have a value, fetch its name
        if (value) {
          try {
            const response = await iconSetApi.get(value);
            setIconSetName(response.iconSet.nm);
          } catch {
            // Icon set not found, clear the value
            setIconSetName(null);
          }
        }

        // If no value selected, auto-select first available icon set
        if (!value) {
          // Try user's icon sets first
          const userResponse = await iconSetApi.list();
          if (userResponse.iconSets.length > 0) {
            onChange(userResponse.iconSets[0].id);
            setIconSetName(userResponse.iconSets[0].nm);
          } else {
            // Fall back to community icon sets
            const communityResponse = await iconSetApi.community({
              sortBy: 'popular',
              limit: 1,
            });
            if (communityResponse.iconSets.length > 0) {
              onChange(communityResponse.iconSets[0].id);
              setIconSetName(communityResponse.iconSets[0].nm);
            }
          }
        }
      } catch (error) {
        console.error('[IconSetSelectField] Failed to initialize:', error);
      } finally {
        setIsLoading(false);
      }
    };

    initialize();
  }, []);

  const handleSelect = (iconSetId: string | null, name: string | null) => {
    if (iconSetId) {
      onChange(iconSetId);
      setIconSetName(name);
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
          ) : (
            <IonInput
              value={iconSetName || 'Select an icon set...'}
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

      <IconSetPickerModal
        isOpen={isPickerOpen}
        selectedId={value}
        onSelect={handleSelect}
        onClose={() => setIsPickerOpen(false)}
      />
    </>
  );
};

export default IconSetSelectField;
