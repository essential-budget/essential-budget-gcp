/**
 * Receipt capture menu, rendered to fit the platform.
 *
 * Phones (native or mobile web) keep the native-feeling IonActionSheet drawer.
 * Desktop gets a StandardModalLayout dialog with a drag-and-drop / click-to-
 * browse zone, so the menu never appears as a bottom drawer on a wide window and
 * matches the rest of the app's dialogs.
 *
 * The option set is platform-aware so each entry is meaningful where it shows:
 * - "Choose from Library" appears only on native, where it opens the OS photo
 *   gallery. On the web it would open the same file picker as "Upload File or
 *   PDF", so it is dropped there as a duplicate.
 * - "Take Photo" appears only when a camera is present, so a webcam-less desktop
 *   sees just the upload affordance.
 * - "Long Receipt" is a multi-photo phone flow, so it shows only on the phone
 *   drawer, never on the desktop upload dialog.
 */

import React from 'react';
import { IonActionSheet, IonItem, IonLabel, IonList } from '@ionic/react';
import { Capacitor } from '@capacitor/core';
import {
  cameraOutline,
  imagesOutline,
  documentOutline,
  cloudUploadOutline,
} from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useHasCamera } from '../hooks/useHasCamera';
import { useReceiptFileDrop } from '../hooks/useReceiptFileDrop';

interface ScanReceiptMenuProps {
  isOpen: boolean;
  onClose: () => void;
  /** Header text, e.g. "Scan Receipt" or with a low-allowance suffix. */
  title: string;
  onTakePhoto: () => void;
  onChooseLibrary: () => void;
  onPickFiles: () => void;
  onLongReceipt: () => void;
  /** Long-receipt sweep (prototype); present only when the web camera supports it. */
  onLongReceiptSweep?: () => void;
  /** Files dropped onto the desktop dialog's drop zone. */
  onDropFiles: (files: File[]) => void;
}

type ActionSheetButton = {
  text: string;
  icon?: string;
  role?: 'cancel';
  handler?: () => void;
};

export default function ScanReceiptMenu({
  isOpen,
  onClose,
  title,
  onTakePhoto,
  onChooseLibrary,
  onPickFiles,
  onLongReceipt,
  onLongReceiptSweep,
  onDropFiles,
}: ScanReceiptMenuProps) {
  const { isMobile } = useApp();
  const isNative = Capacitor.isNativePlatform();
  const hasCamera = useHasCamera();

  // Drop zone for the desktop dialog; inert (and unused) on the mobile drawer.
  const { isDragging, dragProps } = useReceiptFileDrop((files) => {
    onDropFiles(files);
    onClose();
  }, isMobile);

  if (isMobile) {
    const buttons: ActionSheetButton[] = [
      hasCamera && {
        text: 'Take Photo',
        icon: cameraOutline,
        handler: onTakePhoto,
      },
      isNative && {
        text: 'Choose from Library',
        icon: imagesOutline,
        handler: onChooseLibrary,
      },
      {
        text: 'Upload File or PDF',
        icon: documentOutline,
        handler: onPickFiles,
      },
      hasCamera && {
        text: 'Long Receipt (several photos)',
        icon: cameraOutline,
        handler: onLongReceipt,
      },
      hasCamera &&
        onLongReceiptSweep && {
          text: 'Long Receipt (sweep)',
          icon: cameraOutline,
          handler: onLongReceiptSweep,
        },
      { text: 'Cancel', role: 'cancel' as const },
    ].filter(Boolean) as ActionSheetButton[];

    return (
      <IonActionSheet
        isOpen={isOpen}
        onDidDismiss={onClose}
        header={title}
        buttons={buttons}
      />
    );
  }

  // Desktop: a real dialog instead of a bottom drawer. The drop zone is both the
  // drag target and the "Upload File or PDF" action (click to browse), so there
  // is no separate upload row to duplicate it.
  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      hideSave
      className="scan-receipt-dialog"
    >
      <div className="scan-receipt-dialog__body">
        <button
          type="button"
          data-testid="scan-upload-dropzone"
          className={`scan-receipt-dropzone${
            isDragging ? ' scan-receipt-dropzone--active' : ''
          }`}
          onClick={() => {
            onPickFiles();
            onClose();
          }}
          {...dragProps}
        >
          <Icon
            ionIcon={cloudUploadOutline}
            size="48px"
            color="var(--ion-color-medium)"
          />
          <span className="scan-receipt-dropzone__title">
            Drag a receipt or PDF here
          </span>
          <span className="scan-receipt-dropzone__hint">
            or click to browse your files
          </span>
        </button>

        {hasCamera && (
          <IonList className="scan-receipt-dialog__options" lines="none">
            <IonItem
              button
              detail={false}
              onClick={() => {
                onTakePhoto();
                onClose();
              }}
            >
              <Icon
                slot="start"
                ionIcon={cameraOutline}
                color="var(--ion-color-medium)"
              />
              <IonLabel>Take Photo</IonLabel>
            </IonItem>
          </IonList>
        )}
      </div>
    </StandardModalLayout>
  );
}
