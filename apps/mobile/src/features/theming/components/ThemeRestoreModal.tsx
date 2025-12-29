/**
 * ThemeRestoreModal - Modal to restore a theme from a backup file
 */

import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  IonButton,
  IonList,
  IonItem,
  IonLabel,
  IonInput,
  IonItemDivider,
  IonSpinner,
  IonNote,
  IonContent,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { documentOutline, cloudUploadOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { ThemeBackupRestoreService, ThemeValidationResult } from '@/services/ThemeBackupRestoreService';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { setToastHandler } from '@/utils/fileSaver';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { ThemeBase, ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';

interface ThemeRestoreModalProps {
  isOpen: boolean;
  onDismiss: () => void;
  existingThemes: ThemeListItem[];
  onThemeRestored?: () => void;
}

interface FileInfo {
  file: File;
  validation: ThemeValidationResult;
}

export const ThemeRestoreModal: React.FC<ThemeRestoreModalProps> = ({
  isOpen,
  onDismiss,
  existingThemes,
  onThemeRestored,
}) => {
  const { present } = useAppToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<'file' | 'details' | 'confirm'>('file');
  const [fileInfo, setFileInfo] = useState<FileInfo | null>(null);
  const [newThemeName, setNewThemeName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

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

  useEffect(() => {
    if (isOpen) {
      // Reset state when modal opens
      setStep('file');
      setFileInfo(null);
      setNewThemeName('');
      setIsDragging(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }, [isOpen]);

  const generateUniqueThemeName = (baseName: string): string => {
    let newName = baseName;
    let counter = 1;

    while (existingThemes.some((t) => t.nm === newName)) {
      counter++;
      newName = `${baseName} (${counter})`;
    }

    return newName;
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const file = e.dataTransfer.files[0];
    if (
      file &&
      (file.type === 'application/json' || file.name.endsWith('.json'))
    ) {
      await processFile(file);
    } else {
      present({
        message: 'Please drop a JSON theme backup file',
        duration: 3000,
        color: 'warning',
      });
    }
  };

  const processFile = async (file: File) => {
    setIsLoading(true);
    try {
      const validation = await backupService.validateBackupFile(file);

      if (!validation.valid) {
        present({
          message: `Invalid backup file: ${validation.errors?.join(', ') || 'Unknown error'}`,
          duration: 3000,
          color: 'danger',
          });
        return;
      }

      setFileInfo({ file, validation });

      // Set a unique theme name based on the backup's theme name
      const backupThemeName = validation.theme?.nm || 'Restored Theme';
      const uniqueName = generateUniqueThemeName(backupThemeName);
      setNewThemeName(uniqueName);

      setStep('details');
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      present({
        message: `Failed to read backup file: ${message}`,
        duration: 3000,
        color: 'danger',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleRestore = async () => {
    if (!fileInfo?.validation.theme) return;

    setIsLoading(true);
    try {
      const themeData: ThemeBase = {
        ...fileInfo.validation.theme,
        nm: newThemeName,
        pub: false, // Always set to false on import
        likeCnt: 0,
      };

      await themeApi.create({
        nm: themeData.nm,
        desc: themeData.desc,
        stylePreset: themeData.stylePreset,
        data: themeData.data,
        ai: themeData.ai,
      });

      present({
        message: `Theme "${newThemeName}" restored successfully`,
        duration: 3000,
        color: 'success',
      });

      onThemeRestored?.();
      handleClose();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      present({
        message: `Failed to restore theme: ${message}`,
        duration: 3000,
        color: 'danger',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleClose = () => {
    onDismiss();

    // Reset state after modal animation completes
    setTimeout(() => {
      setStep('file');
      setFileInfo(null);
      setNewThemeName('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }, 300);
  };

  const handleNext = () => {
    if (step === 'file') setStep('details');
    else if (step === 'details') setStep('confirm');
  };

  const handleBack = () => {
    if (step === 'details') setStep('file');
    else if (step === 'confirm') setStep('details');
  };

  const canContinue = () => {
    switch (step) {
      case 'file':
        return fileInfo !== null;
      case 'details':
        return newThemeName.trim() !== '';
      case 'confirm':
        return true;
      default:
        return false;
    }
  };

  const renderFileStep = () => (
    <>
      <div className="drop-zone-container" style={{ padding: '20px' }}>
        <div
          className={`drop-zone ${isDragging ? 'dragging' : ''} ${fileInfo ? 'has-file' : ''}`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => !fileInfo && fileInputRef.current?.click()}
          style={{
            border: `2px dashed ${isDragging ? 'var(--ion-color-primary)' : 'var(--ion-color-medium)'}`,
            borderRadius: '8px',
            padding: '40px 20px',
            textAlign: 'center',
            cursor: fileInfo ? 'default' : 'pointer',
            background: isDragging
              ? 'var(--ion-color-primary-tint, rgba(56, 128, 255, 0.1))'
              : 'transparent',
            transition: 'all 0.3s ease',
          }}
        >
          {!fileInfo ? (
            <>
              <Icon
                ionIcon={cloudUploadOutline}
                style={{
                  fontSize: '48px',
                  color: isDragging
                    ? 'var(--ion-color-primary)'
                    : 'var(--ion-color-medium)',
                  marginBottom: '16px',
                }}
              />
              <h3 style={{ margin: '8px 0', color: 'var(--ion-text-color)' }}>
                Drop your theme backup here
              </h3>
              <p style={{ color: 'var(--ion-color-medium)', margin: '8px 0' }}>
                or click to browse
              </p>
              <IonNote style={{ fontSize: '14px' }}>
                Accepts .json theme backup files only
              </IonNote>
            </>
          ) : (
            <>
              <Icon
                ionIcon={documentOutline}
                style={{
                  fontSize: '48px',
                  color: 'var(--ion-color-success)',
                  marginBottom: '16px',
                }}
              />
              <h3 style={{ margin: '8px 0', color: 'var(--ion-text-color)' }}>
                {fileInfo.file.name}
              </h3>
              <IonButton
                fill="clear"
                size="small"
                onClick={(e) => {
                  e.stopPropagation();
                  setFileInfo(null);
                  setNewThemeName('');
                  if (fileInputRef.current) {
                    fileInputRef.current.value = '';
                  }
                }}
              >
                Remove file
              </IonButton>
            </>
          )}
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json,application/zip,.zip"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (file) {
              const MAX_FILE_SIZE = 20 * 1024; // 20KB
              if (file.size > MAX_FILE_SIZE) {
                present({
                  message: 'File is too large. Maximum size is 20KB.',
                  duration: 3000,
                  color: 'warning',
                });
                if (fileInputRef.current) {
                  fileInputRef.current.value = '';
                }
                return;
              }
              const isValidFile =
                file.type === 'application/json' ||
                file.type === 'application/zip' ||
                file.type === 'application/x-zip-compressed' ||
                file.name.endsWith('.json') ||
                file.name.endsWith('.zip');
              if (isValidFile) {
                await processFile(file);
              } else {
                present({
                  message: 'Please select a JSON or ZIP theme backup file',
                  duration: 3000,
                  color: 'warning',
                });
                if (fileInputRef.current) {
                  fileInputRef.current.value = '';
                }
              }
            }
          }}
          style={{ display: 'none' }}
        />
      </div>

      {fileInfo?.validation.theme && (
        <IonList>
          <IonItemDivider>
            <IonLabel>Theme Information</IonLabel>
          </IonItemDivider>
          <IonItem>
            <IonLabel>Name</IonLabel>
            <IonLabel slot="end" style={{ textAlign: 'right' }}>
              {fileInfo.validation.theme.nm}
            </IonLabel>
          </IonItem>
          {fileInfo.validation.theme.desc && (
            <IonItem>
              <IonLabel>Description</IonLabel>
              <IonLabel slot="end" style={{ textAlign: 'right' }}>
                {fileInfo.validation.theme.desc}
              </IonLabel>
            </IonItem>
          )}
          <IonItem>
            <IonLabel>AI Generated</IonLabel>
            <IonLabel slot="end" style={{ textAlign: 'right' }}>
              {fileInfo.validation.theme.ai ? 'Yes' : 'No'}
            </IonLabel>
          </IonItem>
        </IonList>
      )}
    </>
  );

  const renderDetailsStep = () => (
    <IonList>
      <IonItem>
        <IonLabel position="stacked">Theme Name</IonLabel>
        <IonInput
          value={newThemeName}
          onIonInput={(e) => setNewThemeName(e.detail.value || '')}
          placeholder="Enter theme name"
          required
        />
      </IonItem>
      <IonItem lines="none">
        <IonNote style={{ marginTop: '8px' }}>
          You can change the name of the theme before importing it.
        </IonNote>
      </IonItem>
    </IonList>
  );

  const renderConfirmStep = () => {
    if (!fileInfo?.validation.theme) return null;

    return (
      <>
        <IonList>
          <IonItem>
            <IonLabel>Backup File</IonLabel>
            <IonLabel slot="end">{fileInfo.file.name}</IonLabel>
          </IonItem>
          <IonItem>
            <IonLabel>New Theme Name</IonLabel>
            <IonLabel
              slot="end"
              style={{
                textAlign: 'right',
                fontSize: '16px',
                fontWeight: 'bold',
              }}
            >
              {newThemeName}
            </IonLabel>
          </IonItem>
          <IonItem>
            <IonLabel>AI Generated</IonLabel>
            <IonLabel slot="end">
              {fileInfo.validation.theme.ai ? 'Yes' : 'No'}
            </IonLabel>
          </IonItem>
        </IonList>

        <IonList>
          <IonItem lines="none">
            <IonLabel className="ion-text-wrap">
              <p>
                This will create a new theme with the colors, fonts, and
                settings from the backup file.
              </p>
            </IonLabel>
          </IonItem>
        </IonList>
      </>
    );
  };

  const showNextButton = step === 'file' || step === 'details';
  const showBackButton = step === 'details' || step === 'confirm';
  const showSaveButton = step === 'confirm';

  return (
    <StandardModalLayout
      title="Restore Theme"
      isOpen={isOpen}
      onClose={handleClose}
      onSave={showSaveButton ? handleRestore : undefined}
      saveDisabled={isLoading || !canContinue()}
      hideSave={!showSaveButton}
      onNext={showNextButton ? handleNext : undefined}
      nextDisabled={isLoading || !canContinue()}
      onBack={showBackButton ? handleBack : undefined}
    >
      <IonContent>
        {isLoading && step === 'file' ? (
          <div style={{ textAlign: 'center', padding: '20px' }}>
            <IonSpinner name="crescent" />
            <p>Validating backup file...</p>
          </div>
        ) : (
          <>
            {step === 'file' && renderFileStep()}
            {step === 'details' && renderDetailsStep()}
            {step === 'confirm' && renderConfirmStep()}
          </>
        )}
      </IonContent>
    </StandardModalLayout>
  );
};
