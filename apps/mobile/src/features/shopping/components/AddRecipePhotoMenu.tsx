/**
 * Add-photo menu for a recipe (recipe photos plan, slice P.8c).
 *
 * The same shape as the receipt capture menu, on the same shared component:
 * a native-feeling drawer on phones, a dialog with a drag-and-drop zone on
 * desktop. Recipes have no PDF path and no multi-photo sweep, so the options
 * are just take, choose and upload.
 *
 * SEVERAL PHOTOS AT ONCE. A cook usually has more than one picture of a dish,
 * and a recipe holds up to ten, so the library and file paths accept a
 * multi-selection and the caller uploads them in order.
 */

import React from 'react';
import { Capacitor } from '@capacitor/core';
import { cameraOutline, imagesOutline } from 'ionicons/icons';
import CaptureMenu from '@/core/components/CaptureMenu';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useHasCamera } from '@/features/receipts/hooks/useHasCamera';
import { useReceiptFileDrop } from '@/features/receipts/hooks/useReceiptFileDrop';

interface AddRecipePhotoMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onTakePhoto: () => void;
  onChooseLibrary: () => void;
  onPickFiles: () => void;
  onDropFiles: (files: File[]) => void;
}

export default function AddRecipePhotoMenu({
  isOpen,
  onClose,
  onTakePhoto,
  onChooseLibrary,
  onPickFiles,
  onDropFiles,
}: AddRecipePhotoMenuProps) {
  const { isMobile } = useApp();
  const isNative = Capacitor.isNativePlatform();
  const hasCamera = useHasCamera();

  function handleDrop(files: File[]): void {
    onDropFiles(files);
    onClose();
  }

  const { isDragging, dragProps } = useReceiptFileDrop(handleDrop, isMobile);

  return (
    <CaptureMenu
      isOpen={isOpen}
      onClose={onClose}
      title="Add Photos"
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
          // Native only: on the web this opens the same picker as "Upload
          // Photos", so it would be a duplicate row.
          id: 'library',
          text: 'Choose from Library',
          icon: imagesOutline,
          available: isNative,
          onSelect: onChooseLibrary,
        },
        {
          id: 'upload',
          text: 'Upload Photos',
          icon: imagesOutline,
          onSelect: onPickFiles,
        },
      ]}
      dropzone={{
        title: 'Drag photos here',
        hint: 'or click to browse your files',
        onPickFiles,
        onDropFiles,
        isDragging,
        dragProps,
        testId: 'recipe-photo-dropzone',
      }}
    />
  );
}
