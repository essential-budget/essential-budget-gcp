/**
 * Capture menu, rendered to fit the platform.
 *
 * Extracted from `ScanReceiptMenu` (recipe photos plan, slice P.8c) so recipe
 * photos get the same shape rather than a second, drifting implementation. The
 * platform logic was never receipt-specific: phones keep the native-feeling
 * IonActionSheet drawer, desktop gets a StandardModalLayout dialog with a
 * drag-and-drop / click-to-browse zone so the menu never appears as a bottom
 * drawer on a wide window.
 *
 * `ScanReceiptMenu` is now a thin wrapper that supplies the receipt options, and
 * its own tests pass untouched, which is the acceptance for the extraction.
 *
 * Callers decide which options are meaningful for them; `available` lets an
 * option be declared and then hidden where it would be a duplicate or would
 * point at hardware that is not there.
 */

import React, { useEffect, useRef, useState } from 'react';
import { IonActionSheet, IonItem, IonLabel, IonList } from '@ionic/react';
import { cloudUploadOutline } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';

export interface CaptureMenuOption {
  id: string;
  text: string;
  icon: string;
  onSelect: () => void;
  /** Hidden when false. Defaults to shown. */
  available?: boolean;
  /** Also offered in the desktop dialog's option list. Options that only make
   *  sense on a phone (a multi-photo sweep, say) leave this false. */
  showOnDesktop?: boolean;
}

export interface CaptureMenuProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  options: CaptureMenuOption[];
  /** The desktop drop zone doubles as the browse action. */
  dropzone: {
    title: string;
    hint: string;
    onPickFiles: () => void;
    onDropFiles: (files: File[]) => void;
    isDragging: boolean;
    /** Optional: the hook returns undefined when the drop zone is disabled
     *  (the mobile drawer has no drop target). */
    dragProps?: React.HTMLAttributes<HTMLElement>;
    testId: string;
  };
  className?: string;
}

export default function CaptureMenu({
  isOpen,
  onClose,
  title,
  options,
  dropzone,
  className = 'scan-receipt-dialog',
}: CaptureMenuProps) {
  const { isMobile } = useApp();

  // The option list is frozen for as long as the menu is open. `available` can
  // flip after the menu is already on screen - useHasCamera resolves
  // enumerateDevices asynchronously, and that can land seconds later on a
  // loaded machine - and a row appearing at the top pushes every row below it
  // down, so a tap aimed at "Upload File or PDF" lands on "Take Photo" and
  // opens the camera instead. Closing and reopening picks up the newest set.
  const liveOptions = useRef(options);
  useEffect(() => {
    liveOptions.current = options;
  });
  const [openOptions, setOpenOptions] = useState<CaptureMenuOption[] | null>(
    null,
  );
  useEffect(() => {
    setOpenOptions(isOpen ? liveOptions.current : null);
  }, [isOpen]);

  const shown = (openOptions ?? options).filter((o) => o.available !== false);

  if (isMobile) {
    return (
      <IonActionSheet
        isOpen={isOpen}
        onDidDismiss={onClose}
        header={title}
        buttons={[
          ...shown.map((o) => ({
            text: o.text,
            icon: o.icon,
            handler: o.onSelect,
          })),
          { text: 'Cancel', role: 'cancel' as const },
        ]}
      />
    );
  }

  // Desktop: a real dialog instead of a bottom drawer. The drop zone is both the
  // drag target and the browse action (click to browse), so there is no separate
  // upload row duplicating it.
  const desktopOptions = shown.filter((o) => o.showOnDesktop);

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      hideSave
      className={className}
    >
      <div className={`${className}__body`}>
        <button
          type="button"
          data-testid={dropzone.testId}
          className={`scan-receipt-dropzone${
            dropzone.isDragging ? ' scan-receipt-dropzone--active' : ''
          }`}
          onClick={() => {
            dropzone.onPickFiles();
            onClose();
          }}
          {...dropzone.dragProps}
        >
          <Icon
            ionIcon={cloudUploadOutline}
            size="48px"
            color="var(--ion-color-medium)"
          />
          <span className="scan-receipt-dropzone__title">{dropzone.title}</span>
          <span className="scan-receipt-dropzone__hint">{dropzone.hint}</span>
        </button>

        {desktopOptions.length > 0 && (
          <IonList className={`${className}__options`} lines="none">
            {desktopOptions.map((o) => (
              <IonItem
                key={o.id}
                button
                detail={false}
                onClick={() => {
                  o.onSelect();
                  onClose();
                }}
              >
                <Icon
                  slot="start"
                  ionIcon={o.icon}
                  color="var(--ion-color-medium)"
                />
                <IonLabel>{o.text}</IonLabel>
              </IonItem>
            ))}
          </IonList>
        )}
      </div>
    </StandardModalLayout>
  );
}
