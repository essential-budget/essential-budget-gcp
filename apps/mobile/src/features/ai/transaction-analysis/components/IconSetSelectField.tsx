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
  onChange: (iconSetId: string | null) => void;
}

const IconSetSelectField: React.FC<IconSetSelectFieldProps> = ({
  value,
  onChange,
}) => {
  const [iconSetName, setIconSetName] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const iconSetApiRef = useRef(IconSetApiService.getInstance());

  // Load icon set name if a value is provided
  useEffect(() => {
    const initialize = async () => {
      try {
        if (value) {
          const iconSetApi = iconSetApiRef.current;
          try {
            const response = await iconSetApi.get(value);
            setIconSetName(response.iconSet.nm);
          } catch {
            // Icon set not found, clear the name
            setIconSetName(null);
          }
        }
      } catch (error) {
        console.error('[IconSetSelectField] Failed to initialize:', error);
      } finally {
        setIsLoading(false);
      }
    };

    initialize();
  }, [value]);

  const handleSelect = (iconSetId: string | null, name: string | null) => {
    onChange(iconSetId);
    setIconSetName(name);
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
          <FieldLabel label="Icon Set" stacked />
          {isLoading ? (
            <IonSpinner name="dots" style={{ width: '16px', height: '16px' }} />
          ) : (
            <IonInput
              className="no-underline"
              value={iconSetName || (value ? 'Custom' : 'Default')}
              readonly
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
