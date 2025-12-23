import React from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  IonSpinner,
  IonCheckbox,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import { add, cloudDownloadOutline, eyeOutline, reorderFourSharp } from 'ionicons/icons';
import type { IconRowData } from '../utils/icon-row-utils';
import type { ImagenQuality } from '@my-eb-app/shared/schemas/budget-tracker';

interface IconsToolbarProps {
  loading: boolean;
  selectedIcon: IconRowData | null;
  selectedCount: number;
  generatingBatch: boolean;
  quality: ImagenQuality;
  /** If true, disable all modifying actions (icon set is public/revoked/not owned) */
  readOnly?: boolean;
  onQualityChange: (quality: ImagenQuality) => void;
  onAdd: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onGenerateSelected: () => void;
  onSelectAll: () => void;
  onDeselectAll: () => void;
  onDownload: () => void;
  totalCount: number;
  /** Open grid settings dialog */
  onOpenGridSettings?: () => void;
}

const IconsToolbar: React.FC<IconsToolbarProps> = ({
  loading,
  selectedIcon,
  selectedCount,
  generatingBatch,
  quality,
  readOnly = false,
  onQualityChange,
  onAdd,
  onEdit,
  onDelete,
  onGenerateSelected,
  onSelectAll,
  onDeselectAll,
  onDownload,
  totalCount,
  onOpenGridSettings,
}) => {
  // For read-only icon sets (public/revoked/not owned), show minimal toolbar
  if (readOnly) {
    return (
      <IonToolbar>
        <IonButtons slot="start">
          <IonButton onClick={onOpenGridSettings} title="Grid Settings" aria-label="Grid Settings">
            <IonIcon
              slot="icon-only"
              icon={reorderFourSharp}
              style={{ transform: 'rotate(90deg)' }}
            />
          </IonButton>
          {loading && <IonSpinner name="crescent" />}
          <IonButton
            onClick={onDownload}
            title="Download Icon Set"
            aria-label="Download Icon Set"
          >
            <IonIcon slot="icon-only" icon={cloudDownloadOutline} />
          </IonButton>
          <IonButton
            onClick={onEdit}
            disabled={!selectedIcon}
            title="View Icon"
            aria-label="View Icon"
          >
            <IonIcon slot="icon-only" icon={eyeOutline} />
          </IonButton>
        </IonButtons>
      </IonToolbar>
    );
  }

  return (
    <IonToolbar>
      <IonButtons slot="start">
        <IonButton onClick={onOpenGridSettings} title="Grid Settings" aria-label="Grid Settings">
          <IonIcon
            slot="icon-only"
            icon={reorderFourSharp}
            style={{ transform: 'rotate(90deg)' }}
          />
        </IonButton>
        {loading && <IonSpinner name="crescent" />}
        {totalCount > 0 && (
          <IonCheckbox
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
      </IonButtons>
      <IonButtons slot="end">
        <IonButton onClick={onAdd} title="Add Icon">
          <IonIcon slot="icon-only" icon={add} />
        </IonButton>
        <IonButton
          onClick={onEdit}
          disabled={!selectedIcon}
          title="Edit Icon"
        >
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
          title={selectedCount === 1 ? 'Generate icon' : `Generate ${selectedCount} icons`}
        >
          {generatingBatch ? (
            <IonSpinner name="crescent" />
          ) : (
            <IonIcon className="lucide-icon" slot="icon-only" src="/ai-wand.svg" />
          )}
        </IonButton>
      </IonButtons>
    </IonToolbar>
  );
};

export default IconsToolbar;
