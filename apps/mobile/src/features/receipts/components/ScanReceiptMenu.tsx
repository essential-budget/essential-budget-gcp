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

import { Capacitor } from '@capacitor/core';
import { cameraOutline, imagesOutline, documentOutline } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import CaptureMenu from '@/core/components/CaptureMenu';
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

  return (
    <CaptureMenu
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      className="scan-receipt-dialog"
      options={[
        {
          id: 'take-photo',
          text: 'Take Photo',
          icon: cameraOutline,
          available: hasCamera,
          showOnDesktop: true,
          onSelect: onTakePhoto,
        },
        {
          // Native only: on the web this opens the same file picker as
          // "Upload File or PDF", so it would be a duplicate row.
          id: 'library',
          text: 'Choose from Library',
          icon: imagesOutline,
          available: isNative,
          onSelect: onChooseLibrary,
        },
        {
          id: 'upload',
          text: 'Upload File or PDF',
          icon: documentOutline,
          onSelect: onPickFiles,
        },
        {
          // Multi-photo phone flows: the desktop dialog never offers them.
          id: 'long',
          text: 'Long Receipt (several photos)',
          icon: cameraOutline,
          available: hasCamera,
          onSelect: onLongReceipt,
        },
        {
          id: 'long-sweep',
          text: 'Long Receipt (sweep)',
          icon: cameraOutline,
          available: hasCamera && !!onLongReceiptSweep,
          onSelect: onLongReceiptSweep ?? (() => {}),
        },
      ]}
      dropzone={{
        title: 'Drag a receipt or PDF here',
        hint: 'or click to browse your files',
        onPickFiles,
        onDropFiles,
        isDragging,
        dragProps,
        testId: 'scan-upload-dropzone',
      }}
    />
  );
}
