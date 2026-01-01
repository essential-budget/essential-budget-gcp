import React, { useMemo } from 'react';
import { IonSpinner, IonSelect, IonSelectOption } from '@ionic/react';
import { EBCheckbox } from '@/core/components/EBCheckbox';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { addOutline } from 'ionicons/icons';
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
  const leftContent = (
    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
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
        />
      )}
      {selectedCount > 0 && (
        <span style={{ fontSize: '0.85rem' }}>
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
        style={{ maxWidth: '110px', fontSize: '0.85rem' }}
        title="Generation quality"
      >
        <IonSelectOption value="fast">Fast</IonSelectOption>
        <IonSelectOption value="standard">Standard</IonSelectOption>
        <IonSelectOption value="high">High</IonSelectOption>
      </IonSelect>
    </div>
  );

  const rightItems = useMemo(
    (): EBToolbarItem[] => [
      {
        id: 'add',
        icon: addOutline,
        label: 'Add Icon',
        onClick: onAdd,
      },
      {
        id: 'edit',
        icon: '/assets/icons/pencil.svg',
        label: 'Edit Icon',
        onClick: onEdit,
        disabled: !selectedIcon,
      },
      {
        id: 'delete',
        icon: 'Trash',
        isLucideIcon: true,
        label: 'Delete Icon',
        onClick: onDelete,
        disabled: !selectedIcon,
      },
      {
        id: 'generate',
        icon: '/ai-wand.svg',
        label:
          selectedCount === 1
            ? 'Generate icon'
            : `Generate ${selectedCount} icons`,
        onClick: onGenerateSelected,
        disabled: selectedCount === 0 || generatingBatch,
      },
    ],
    [
      selectedIcon,
      selectedCount,
      generatingBatch,
      onAdd,
      onEdit,
      onDelete,
      onGenerateSelected,
    ],
  );

  // Use EBToolbar - overflow will happen automatically on small screens
  return <EBToolbar centerContent={leftContent} rightItems={rightItems} />;
};

export default IconsToolbar;
