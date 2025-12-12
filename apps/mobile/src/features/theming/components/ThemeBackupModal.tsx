/**
 * ThemeBackupModal - Modal to confirm and create a theme backup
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
import { ThemeBackupRestoreService } from '@/services/ThemeBackupRestoreService';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { setToastHandler } from '@/utils/fileSaver';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';

interface ThemeBackupModalProps {
  isOpen: boolean;
  onDismiss: () => void;
  theme: ThemeListItem | null;
}

export const ThemeBackupModal: React.FC<ThemeBackupModalProps> = ({
  isOpen,
  onDismiss,
  theme,
}) => {
  const [present] = useIonToast();
  const [isLoading, setIsLoading] = useState(false);

  const backupService = useMemo(() => new ThemeBackupRestoreService(), []);
  const themeApi = ThemeApiService.getInstance();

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

  const handleBackup = async () => {
    if (!theme) return;

    setIsLoading(true);
    try {
      // Fetch full theme data
      const response = await themeApi.get(theme.id);
      const fullTheme = response.theme;

      await backupService.createBackup(fullTheme);

      present({
        message: `Theme "${theme.nm}" backup created successfully`,
        duration: 3000,
        color: 'success',
        position: 'bottom',
      });

      // Close modal after successful backup
      setTimeout(() => {
        onDismiss();
      }, 1000);
    } catch (error: unknown) {
      console.error('Error creating theme backup:', error);
      const message = error instanceof Error ? error.message : 'Unknown error';
      present({
        message: `Failed to create backup: ${message}`,
        duration: 3000,
        color: 'danger',
        position: 'bottom',
      });
    } finally {
      setIsLoading(false);
    }
  };

  if (!theme) return null;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onDismiss}
      title="Backup Theme"
      onSave={handleBackup}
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
              <IonLabel>Theme Details</IonLabel>
            </IonItemDivider>

            <IonItem>
              <IonLabel>Name</IonLabel>
              <IonLabel slot="end" style={{ textAlign: 'right' }}>
                {theme.nm}
              </IonLabel>
            </IonItem>

            {theme.desc && (
              <IonItem>
                <IonLabel>Description</IonLabel>
                <IonLabel slot="end" style={{ textAlign: 'right' }}>
                  {theme.desc}
                </IonLabel>
              </IonItem>
            )}

            <IonItem>
              <IonLabel>AI Generated</IonLabel>
              <IonLabel slot="end" style={{ textAlign: 'right' }}>
                {theme.ai ? 'Yes' : 'No'}
              </IonLabel>
            </IonItem>

            <IonItem lines="none">
              <IonNote style={{ marginTop: '16px', marginBottom: '16px' }}>
                This will export your theme to a JSON file that you can use to
                restore it later or share with others.
              </IonNote>
            </IonItem>
          </IonList>
        )}
      </IonContent>
    </StandardModalLayout>
  );
};
