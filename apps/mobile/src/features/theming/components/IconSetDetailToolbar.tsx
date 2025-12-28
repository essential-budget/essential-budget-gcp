import React, { useState, useEffect } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  IonSpinner,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import { EBCheckbox } from '@/core/components/EBCheckbox';
import { add } from 'ionicons/icons';
import type { IconRowData } from '../utils/icon-row-utils';
import type { ImagenQuality } from '@my-eb-app/shared/schemas/budget-tracker';

interface IconsToolbarProps {
  loading: boolean;
  selectedIcon: IconRowData | null;
  selectedCount: number;
  generatingBatch: boolean;
  quality: ImagenQuality;
  onQualityChange: (quality: ImagenQuality) => void;
  onAdd: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onGenerateSelected: () => void;
  onSelectAll: () => void;
  onDeselectAll: () => void;
  totalCount: number;
}

const IconsToolbar: React.FC<IconsToolbarProps> = ({
  loading,
  selectedIcon,
  selectedCount,
  generatingBatch,
  quality,
  onQualityChange,
  onAdd,
  onEdit,
  onDelete,
  onGenerateSelected,
  onSelectAll,
  onDeselectAll,
  totalCount,
}) => {
  const [isSmallPhone, setIsSmallPhone] = useState(
    typeof window !== 'undefined' && window.innerWidth < 480,
  );

  useEffect(() => {
    const handleResize = () => {
      setIsSmallPhone(window.innerWidth < 480);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const startButtons = (
    <>
      {loading && <IonSpinner name="crescent" />}
      {totalCount > 0 && (
        <EBCheckbox
          checked={selectedCount === totalCount}
          indeterminate={selectedCount > 0 && selectedCount < totalCount}
          onIonChange={(e) => {
            if (e.detail.checked) {
              onSelectAll();
            } else {
              onDeselectAll();
            }
          }}
          style={{ marginLeft: '8px', marginRight: '4px' }}
        />
      )}
      {selectedCount > 0 && (
        <span style={{ fontSize: '0.85rem', marginRight: '8px' }}>
          {selectedCount}/{totalCount}
        </span>
      )}
      <IonSelect
        value={quality}
        onIonChange={(e) => onQualityChange(e.detail.value as ImagenQuality)}
        interface="alert"
        interfaceOptions={{
          header: 'AI Generation Quality',
        }}
        style={{ maxWidth: '110px', fontSize: '0.85rem', marginLeft: '16px' }}
        title="Generation quality"
      >
        <IonSelectOption value="fast">Fast</IonSelectOption>
        <IonSelectOption value="standard">Standard</IonSelectOption>
        <IonSelectOption value="high">High</IonSelectOption>
      </IonSelect>
    </>
  );

  const endButtons = (
    <>
      <IonButton onClick={onAdd} title="Add Icon">
        <IonIcon slot="icon-only" icon={add} />
      </IonButton>
      <IonButton onClick={onEdit} disabled={!selectedIcon} title="Edit Icon">
        <IonIcon
          className="lucide-icon"
          slot="icon-only"
          src="/assets/icons/pencil.svg"
        />
      </IonButton>
      <IonButton
        onClick={onDelete}
        disabled={!selectedIcon}
        title="Delete Icon"
      >
        <IonIcon
          className="lucide-icon"
          slot="icon-only"
          src="/assets/icons/trash.svg"
        />
      </IonButton>
      <IonButton
        onClick={onGenerateSelected}
        disabled={selectedCount === 0 || generatingBatch}
        title={
          selectedCount === 1
            ? 'Generate icon'
            : `Generate ${selectedCount} icons`
        }
      >
        {generatingBatch ? (
          <IonSpinner name="crescent" />
        ) : (
          <IonIcon
            className="lucide-icon"
            slot="icon-only"
            src="/ai-wand.svg"
          />
        )}
      </IonButton>
    </>
  );

  // Small phone: Two compact toolbar rows with centered icons
  if (isSmallPhone) {
    return (
      <>
        <IonToolbar className="compact-toolbar-row">
          <IonButtons>{startButtons}</IonButtons>
        </IonToolbar>
        <IonToolbar className="compact-toolbar-row">
          <IonButtons>{endButtons}</IonButtons>
        </IonToolbar>
      </>
    );
  }

  // Larger screens: Single toolbar
  return (
    <IonToolbar>
      <IonButtons slot="start">{startButtons}</IonButtons>
      <IonButtons slot="end">{endButtons}</IonButtons>
    </IonToolbar>
  );
};

export default IconsToolbar;
