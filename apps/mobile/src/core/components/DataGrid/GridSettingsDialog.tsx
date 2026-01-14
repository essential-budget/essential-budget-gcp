import React, { useRef, useState, ReactNode } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonListHeader,
  IonRadioGroup,
  IonRadio,
  IonReorderGroup,
  IonReorder,
  IonSegment,
  IonSegmentButton,
  ItemReorderEventDetail,
} from '@ionic/react';
import { EBCheckbox } from '@/core/components/EBCheckbox';
import { Icon } from '@/core/components/Icon';
import { swapHorizontalOutline, refreshOutline } from 'ionicons/icons';
import { GripHorizontal } from 'lucide-react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { GridSizingMode } from '@/core/services/ColumnStateService';
import './GridSettingsDialog.scss';

export interface ColumnVisibility {
  colId: string;
  headerName: string;
  visible: boolean;
}

export interface GridSettingsTab {
  id: string;
  label: string;
  content: ReactNode;
}

interface GridSettingsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  sizingMode: GridSizingMode;
  onSizingModeChange: (mode: GridSizingMode) => void;
  onReAutoSize: () => void;
  onResetToDefaults: () => void;
  columns: ColumnVisibility[];
  onColumnVisibilityChange: (colId: string, visible: boolean) => void;
  onColumnReorder: (fromIndex: number, toIndex: number) => void;
  /** Additional tabs to render after the Columns tab */
  additionalTabs?: GridSettingsTab[];
}

export const GridSettingsDialog: React.FC<GridSettingsDialogProps> = ({
  isOpen,
  onClose,
  sizingMode,
  onSizingModeChange,
  onReAutoSize,
  onResetToDefaults,
  columns,
  onColumnVisibilityChange,
  onColumnReorder,
  additionalTabs = [],
}) => {
  const [activeTab, setActiveTab] = useState('columns');
  const hasTabs = additionalTabs.length > 0;

  // Track when dragging to prevent click from toggling checkbox
  const isDragging = useRef(false);

  const handleDragEnd = () => {
    // Delay clearing the flag so the click handler can check it
    setTimeout(() => {
      isDragging.current = false;
    }, 100);
  };

  const handleDragStart = () => {
    isDragging.current = true;
    // Add global listener to catch mouseup anywhere
    const onGlobalUp = () => {
      handleDragEnd();
      document.removeEventListener('mouseup', onGlobalUp);
      document.removeEventListener('touchend', onGlobalUp);
    };
    document.addEventListener('mouseup', onGlobalUp);
    document.addEventListener('touchend', onGlobalUp);
  };

  const handleReorder = (event: CustomEvent<ItemReorderEventDetail>) => {
    const { from, to } = event.detail;
    onColumnReorder(from, to);
    event.detail.complete();
  };

  const columnsContent = (
    <IonList inset={true}>
      <IonListHeader>
        <IonLabel>Column Layout</IonLabel>
      </IonListHeader>

      <IonRadioGroup
        value={sizingMode}
        onIonChange={(e) =>
          onSizingModeChange(e.detail.value as GridSizingMode)
        }
      >
        <IonItem lines="full" button onClick={() => onSizingModeChange('flex')}>
          <IonRadio slot="start" value="flex" />
          <IonLabel>Flex Columns</IonLabel>
        </IonItem>
        <IonItem lines="full" button onClick={() => onSizingModeChange('autoSize')}>
          <IonRadio slot="start" value="autoSize" />
          <IonLabel>Fixed Width Columns</IonLabel>
        </IonItem>
      </IonRadioGroup>

      <IonItem
        button
        onClick={onReAutoSize}
        detail={false}
        lines="full"
        disabled={sizingMode !== 'autoSize'}
        style={{ '--padding-start': '56px' } as React.CSSProperties}
      >
        <Icon slot="start" ionIcon={swapHorizontalOutline} />
        <IonLabel>Auto-Size Columns</IonLabel>
      </IonItem>

      <IonListHeader>
        <IonLabel>Visible Columns</IonLabel>
      </IonListHeader>

      <IonReorderGroup disabled={false} onIonItemReorder={handleReorder}>
        {columns.map((col) => (
          <IonItem
            key={col.colId}
            lines="full"
            onClick={(e) => {
              // Don't toggle if we're dragging or just finished dragging
              if (isDragging.current) return;
              // Don't toggle if clicked on checkbox (it handles itself)
              if ((e.target as HTMLElement).closest('ion-checkbox')) return;
              // Don't toggle if clicked on or released over reorder handle
              if ((e.target as HTMLElement).closest('ion-reorder')) return;
              onColumnVisibilityChange(col.colId, !col.visible);
            }}
          >
            <IonReorder slot="start">
              <div
                onMouseDown={handleDragStart}
                onTouchStart={handleDragStart}
              >
                <GripHorizontal
                  className="grip-handle"
                  style={{ color: 'var(--ion-color-medium)' }}
                />
              </div>
            </IonReorder>
            <EBCheckbox
              slot="start"
              checked={col.visible}
              onIonChange={(e) => {
                onColumnVisibilityChange(col.colId, e.detail.checked);
              }}
            />
            <IonLabel>{col.headerName}</IonLabel>
          </IonItem>
        ))}
      </IonReorderGroup>

      <IonItem lines="none" />

      <IonItem
        button
        onClick={onResetToDefaults}
        detail={false}
        lines="none"
        className="ion-text-center"
      >
        <IonLabel color="primary">
          <Icon
            ionIcon={refreshOutline}
            style={{ verticalAlign: 'middle', marginRight: '8px' }}
          />
          Reset to Defaults
        </IonLabel>
      </IonItem>
    </IonList>
  );

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Grid Settings"
      className="grid-settings-dialog"
    >
      {hasTabs && (
        <IonSegment
          value={activeTab}
          onIonChange={(e) => setActiveTab(e.detail.value as string)}
          className="grid-settings-tabs"
        >
          <IonSegmentButton value="columns">
            <IonLabel>Columns</IonLabel>
          </IonSegmentButton>
          {additionalTabs.map((tab) => (
            <IonSegmentButton key={tab.id} value={tab.id}>
              <IonLabel>{tab.label}</IonLabel>
            </IonSegmentButton>
          ))}
        </IonSegment>
      )}

      {activeTab === 'columns' && columnsContent}
      {additionalTabs.map(
        (tab) => activeTab === tab.id && <div key={tab.id}>{tab.content}</div>,
      )}
    </StandardModalLayout>
  );
};
