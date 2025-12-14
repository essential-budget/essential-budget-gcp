/**
 * IconSetDownloadModal - Modal to confirm and download an icon set
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonNote,
  IonItemDivider,
  useIonToast,
  IonSpinner,
  IonContent,
} from '@ionic/react';
import { IconSetDownloadService } from '@/services/IconSetDownloadService';
import { setToastHandler } from '@/utils/fileSaver';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';

interface IconSetDownloadModalProps {
  isOpen: boolean;
  onDismiss: () => void;
  iconSet: IconSetListItem | null;
}

export const IconSetDownloadModal: React.FC<IconSetDownloadModalProps> = ({
  isOpen,
  onDismiss,
  iconSet,
}) => {
  const [present] = useIonToast();
  const [isLoading, setIsLoading] = useState(false);

  const downloadService = useMemo(() => new IconSetDownloadService(), []);

  useEffect(() => {
    setToastHandler((message: string, color?: string) => {
      present({
        message,
        duration: 3000,
        color: color || 'success',
        position: 'bottom',
      });
    });
  }, [present]);

  const handleDownload = async () => {
    if (!iconSet) return;

    setIsLoading(true);
    try {
      await downloadService.download(iconSet.id);

      present({
        message: `Icon set "${iconSet.nm}" downloaded successfully`,
        duration: 3000,
        color: 'success',
        position: 'bottom',
      });

      // Close modal after successful download
      setTimeout(() => {
        onDismiss();
      }, 1000);
    } catch (error: unknown) {
      console.error('Error downloading icon set:', error);
      const message = error instanceof Error ? error.message : 'Unknown error';
      present({
        message: `Failed to download: ${message}`,
        duration: 3000,
        color: 'danger',
        position: 'bottom',
      });
    } finally {
      setIsLoading(false);
    }
  };

  if (!iconSet) return null;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onDismiss}
      title="Download Icon Set"
      onSave={handleDownload}
      saveDisabled={isLoading}
    >
      <IonContent>
        {isLoading ? (
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              padding: '50px',
            }}
          >
            <IonSpinner />
          </div>
        ) : (
          <IonList>
            <IonItemDivider>
              <IonLabel>Icon Set Details</IonLabel>
            </IonItemDivider>

            <IonItem>
              <IonLabel>Name</IonLabel>
              <IonLabel slot="end" style={{ textAlign: 'right' }}>
                {iconSet.nm}
              </IonLabel>
            </IonItem>

            {iconSet.desc && (
              <IonItem>
                <IonLabel>Description</IonLabel>
                <IonLabel slot="end" style={{ textAlign: 'right' }}>
                  {iconSet.desc}
                </IonLabel>
              </IonItem>
            )}

            <IonItem>
              <IonLabel>Icons</IonLabel>
              <IonLabel slot="end" style={{ textAlign: 'right' }}>
                {iconSet.icnCnt}
              </IonLabel>
            </IonItem>

            <IonItem>
              <IonLabel>Line Thickness</IonLabel>
              <IonLabel slot="end" style={{ textAlign: 'right' }}>
                {iconSet.lineThk}
              </IonLabel>
            </IonItem>

            <IonItem lines="none">
              <IonNote style={{ marginTop: '16px', marginBottom: '16px' }}>
                This will export your icon set to a ZIP file containing a
                manifest and all SVG icons. You can use your icons however you'd like.
              </IonNote>
            </IonItem>
          </IonList>
        )}
      </IonContent>
    </StandardModalLayout>
  );
};
