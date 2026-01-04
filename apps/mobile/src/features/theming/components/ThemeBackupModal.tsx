/**
 * ThemeBackupModal - Modal to confirm and create a theme backup
 */

import React, { useEffect, useMemo } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonNote,
  IonItemDivider,
  IonContent,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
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
  const { present } = useAppToast();

  const backupService = useMemo(() => new ThemeBackupRestoreService(), []);
  const themeApi = ThemeApiService.getInstance();

  useEffect(() => {
    setToastHandler((message: string, color?: string) => {
      present({
        message,
        duration: 3000,
        color: color || 'success',
      });
    });
  }, [present]);

  const handleBackup = async () => {
    if (!theme) return;

    // Fetch full theme data
    const response = await themeApi.get(theme.id);
    const fullTheme = response.theme;

    await backupService.createBackup(fullTheme);

    present({
      message: `Theme "${theme.nm}" backup created successfully`,
      duration: 3000,
      color: 'success',
    });

    // Close modal after successful backup
    onDismiss();
  };

  if (!theme) return null;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onDismiss}
      title="Backup Theme"
      onSave={handleBackup}
    >
      <IonContent>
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
      </IonContent>
    </StandardModalLayout>
  );
};
