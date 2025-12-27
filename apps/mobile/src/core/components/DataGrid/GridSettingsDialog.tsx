import React, { useRef } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonListHeader,
  IonRadioGroup,
  IonRadio,
  IonCheckbox,
  IonIcon,
  IonReorderGroup,
  IonReorder,
  IonToggle,
  ItemReorderEventDetail,
} from '@ionic/react';
import { swapHorizontalOutline, refreshOutline, pinOutline } from 'ionicons/icons';
import { GripHorizontal } from 'lucide-react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { GridSizingMode } from '@/core/services/ColumnStateService';
import './GridSettingsDialog.scss';

export interface ColumnVisibility {
  colId: string;
  headerName: string;
  visible: boolean;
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
  /** Whether this grid has an Actions column (show freeze toggle if true) */
  hasActionsColumn?: boolean;
  /** Whether the Actions column is frozen/pinned */
  freezeActionsColumn?: boolean;
  /** Called when freeze Actions column toggle changes */
  onFreezeActionsColumnChange?: (freeze: boolean) => void;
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
  hasActionsColumn,
  freezeActionsColumn,
  onFreezeActionsColumnChange,
}) => {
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

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Grid Settings"
      className="grid-settings-dialog"
    >
      <IonList>
        <IonRadioGroup
          value={sizingMode}
          onIonChange={(e) => onSizingModeChange(e.detail.value as GridSizingMode)}
        >
          <IonItem onClick={() => onSizingModeChange('flex')}>
            <IonRadio slot="start" value="flex" />
            <IonLabel>Flex Columns</IonLabel>
          </IonItem>
          <IonItem onClick={() => onSizingModeChange('autoSize')}>
            <IonRadio slot="start" value="autoSize" />
            <IonLabel>Fixed Width Columns</IonLabel>
          </IonItem>
        </IonRadioGroup>

        <IonItem button onClick={onReAutoSize} detail={false} lines="full">
          <IonIcon slot="start" icon={swapHorizontalOutline} />
          <IonLabel>Auto-Size Columns</IonLabel>
        </IonItem>

        {hasActionsColumn && (
          <IonItem
            lines="full"
            onClick={(e) => {
              // Don't toggle if clicked directly on the toggle (it handles itself)
              if ((e.target as HTMLElement).closest('ion-toggle')) return;
              onFreezeActionsColumnChange?.(!freezeActionsColumn);
            }}
          >
            <IonIcon slot="start" icon={pinOutline} />
            <IonLabel>Pin Actions Column</IonLabel>
            <IonToggle
              slot="end"
              checked={freezeActionsColumn ?? false}
              onIonChange={(e) => onFreezeActionsColumnChange?.(e.detail.checked)}
            />
          </IonItem>
        )}

        <IonListHeader>
          <IonLabel>Visible Columns</IonLabel>
        </IonListHeader>

        <IonReorderGroup disabled={false} onIonItemReorder={handleReorder}>
          {columns.map((col) => (
            <IonItem
              key={col.colId}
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
              <IonCheckbox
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
          <IonLabel color="danger">
            <IonIcon icon={refreshOutline} style={{ verticalAlign: 'middle', marginRight: '8px' }} />
            Reset to Defaults
          </IonLabel>
        </IonItem>
      </IonList>
    </StandardModalLayout>
  );
};
