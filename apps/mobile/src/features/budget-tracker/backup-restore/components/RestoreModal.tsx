import React, { useState, useRef } from 'react';
import {
  IonButton,
  IonList,
  IonItem,
  IonLabel,
  IonIcon,
  IonInput,
  IonItemDivider,
  useIonToast,
  IonSpinner,
  IonNote,
  IonContent,
} from '@ionic/react';
import { documentOutline, cloudUploadOutline } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { db } from '@/core/config/firebase-config';
import {
  BackupRestoreService,
  ValidationResult,
} from '@/services/BackupRestoreService';
import { setToastHandler } from '@/utils/fileSaver';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { format } from 'date-fns';
import { DateUtils } from '@/core/utils/DateUtils';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import DatePicker from '@/core/components/DatePicker';

interface RestoreModalProps {
  isOpen: boolean;
  onDismiss: () => void;
  initialFile?: File;
  suggestedBudgetName?: string;
}

interface FileInfo {
  file: File;
  validation: ValidationResult;
}

export const RestoreModal: React.FC<RestoreModalProps> = ({
  isOpen,
  onDismiss,
  initialFile,
  suggestedBudgetName,
}) => {
  const { budgetTrackerService } = useApp();
  const [present] = useIonToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<'file' | 'details' | 'confirm'>('file');
  const [fileInfo, setFileInfo] = useState<FileInfo | null>(null);
  const [newBudgetName, setNewBudgetName] = useState('');
  const [scheduleStartDate, setScheduleStartDate] = useState(
    DateUtils.toDateAtNoonUTC(new Date()).toISOString(),
  );
  const [isLoading, setIsLoading] = useState(false);
  const [budgets, setBudgets] = useState<Budget[]>([]);

  const [userId, setUserId] = useState<string | null>(null);

  React.useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe((user) => {
      setUserId(user?.id || null);
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  const backupService = React.useMemo(() => {
    if (userId) {
      return new BackupRestoreService(db, userId);
    }
    return null;
  }, [userId]);

  React.useEffect(() => {
    setToastHandler((message: string, color?: string) => {
      present({
        message,
        duration: 3000,
        color: color || 'success',
        position: 'bottom',
      });
    });
  }, [present]);

  const [budgetsLoaded, setBudgetsLoaded] = useState(false);

  React.useEffect(() => {
    if (isOpen) {
      // Only reset if we're not already in a clean state (handles case where modal reopens)
      if (step !== 'file' || fileInfo !== null) {
        setStep('file');
        setFileInfo(null);
        setNewBudgetName('');
        setScheduleStartDate(
          DateUtils.toDateAtNoonUTC(new Date()).toISOString(),
        );
        setIsDragging(false);
        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
      }

      loadBudgets().then(() => setBudgetsLoaded(true));
    } else {
      setBudgetsLoaded(false);
    }
  }, [isOpen]);

  React.useEffect(() => {
    // Process initial file after budgets are loaded
    if (isOpen && initialFile && suggestedBudgetName && budgetsLoaded) {
      handleInitialFile();
    }
  }, [isOpen, initialFile, suggestedBudgetName, budgetsLoaded]);

  const handleInitialFile = async () => {
    if (!initialFile || !suggestedBudgetName || !backupService) return;

    try {
      const validation = await backupService.validateBackupFile(initialFile);

      if (!validation.valid) {
        present({
          message: `Invalid backup file: ${validation.errors?.join(', ') || 'Unknown error'}`,
          duration: 3000,
          color: 'danger',
          position: 'bottom',
        });
        return;
      }

      setFileInfo({ file: initialFile, validation });

      // Use the provided unique budget name
      setNewBudgetName(suggestedBudgetName);

      // Skip file selection step since we already have a file
      setStep('details');
    } catch (error: any) {
      present({
        message: `Failed to process backup file: ${error.message}`,
        duration: 3000,
        color: 'danger',
        position: 'bottom',
      });
    }
  };

  function generateUniqueBudgetName(
    baseName: string,
    existingBudgets: Budget[],
  ): string {
    let newName = baseName;
    let counter = 1;

    while (existingBudgets.some((b) => b.nm === newName)) {
      counter++;
      newName = `${baseName} (${counter})`;
    }

    return newName;
  }

  const loadBudgets = async () => {
    try {
      const budgetsData = await budgetTrackerService.getBudgets();
      setBudgets(budgetsData.filter((b) => b.x !== true));
    } catch (error) {
      console.error('Error loading budgets:', error);
    }
  };

  const handleRestore = async () => {
    if (!fileInfo || !backupService) return;

    setIsLoading(true);
    try {
      const result = await backupService.restoreBackup(fileInfo.file, {
        targetType: 'new',
        newBudgetName: newBudgetName,
        scheduleStartDate: DateUtils.toDateAtNoonUTC(
          new Date(scheduleStartDate),
        ),
      });

      if (result.success) {
        present({
          message: `Successfully restored ${result.itemCount} items`,
          duration: 3000,
          color: 'success',
          position: 'bottom',
        });

        // Close modal and navigate to the new budget
        handleClose();
        if (result.budgetId) {
          setTimeout(() => {
            budgetTrackerService.selectBudget(result.budgetId);
          }, 100);
        }
      } else {
        present({
          message: `Restore failed: ${result.errors?.join(', ') || 'Unknown error'}`,
          duration: 3000,
          color: 'danger',
          position: 'bottom',
        });
      }
    } catch (error: any) {
      present({
        message: `Failed to restore backup: ${error.message}`,
        duration: 3000,
        color: 'danger',
        position: 'bottom',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleClose = () => {
    // Don't reset state immediately to prevent UI flicker while closing
    onDismiss();

    // Reset state after modal animation completes
    setTimeout(() => {
      setStep('file');
      setFileInfo(null);
      setNewBudgetName('');
      setScheduleStartDate(new Date().toISOString());
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }, 300);
  };

  const [isDragging, setIsDragging] = useState(false);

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
        message: 'Please drop a JSON backup file',
        duration: 3000,
        color: 'warning',
        position: 'bottom',
      });
    }
  };

  const processFile = async (file: File) => {
    if (!backupService) return;

    setIsLoading(true);
    try {
      const validation = await backupService.validateBackupFile(file);

      if (!validation.valid) {
        present({
          message: `Invalid backup file: ${validation.errors?.join(', ') || 'Unknown error'}`,
          duration: 3000,
          color: 'danger',
          position: 'bottom',
        });
        return;
      }

      setFileInfo({ file, validation });

      // Set a default unique budget name based on the backup's budget name
      const backupBudgetName = validation.budget?.nm || 'Personal Budget';
      const uniqueName = generateUniqueBudgetName(backupBudgetName, budgets);
      setNewBudgetName(uniqueName);

      setStep('details');
    } catch (error: any) {
      present({
        message: `Failed to read backup file: ${error.message}`,
        duration: 3000,
        color: 'danger',
        position: 'bottom',
      });
    } finally {
      setIsLoading(false);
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
              <IonIcon
                icon={cloudUploadOutline}
                style={{
                  fontSize: '48px',
                  color: isDragging
                    ? 'var(--ion-color-primary)'
                    : 'var(--ion-color-medium)',
                  marginBottom: '16px',
                }}
              />
              <h3 style={{ margin: '8px 0', color: 'var(--ion-text-color)' }}>
                Drop your backup file here
              </h3>
              <p style={{ color: 'var(--ion-color-medium)', margin: '8px 0' }}>
                or click to browse
              </p>
              <IonNote style={{ fontSize: '14px' }}>
                Accepts .json backup files only
              </IonNote>
            </>
          ) : (
            <>
              <IonIcon
                icon={documentOutline}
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
                  setNewBudgetName('');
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
          accept="application/json,.json"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (file) {
              // Validate file type before processing
              if (
                file.type === 'application/json' ||
                file.name.endsWith('.json')
              ) {
                await processFile(file);
              } else {
                present({
                  message:
                    'Please select a JSON backup file. For CSV files, use the AI budget creation feature instead.',
                  duration: 3000,
                  color: 'warning',
                  position: 'bottom',
                });
                // Reset the file input
                if (fileInputRef.current) {
                  fileInputRef.current.value = '';
                }
              }
            }
          }}
          style={{ display: 'none' }}
        />
      </div>

      {fileInfo && (
        <IonList>
          <IonItemDivider>
            <IonLabel>File Information</IonLabel>
          </IonItemDivider>
          <IonItem>
            <IonLabel>Version</IonLabel>
            <IonLabel
              slot="end"
              style={{ textAlign: 'right', fontSize: '16px' }}
            >
              {fileInfo.validation.version}
            </IonLabel>
          </IonItem>
          <IonItem>
            <IonLabel>Items</IonLabel>
            <IonLabel
              slot="end"
              style={{ textAlign: 'right', fontSize: '16px' }}
            >
              {fileInfo.validation.itemCount}
            </IonLabel>
          </IonItem>
          <IonItem>
            <IonLabel>Accounts</IonLabel>
            <IonLabel
              slot="end"
              style={{ textAlign: 'right', fontSize: '16px' }}
            >
              {fileInfo.validation.accounts.length}
            </IonLabel>
          </IonItem>
          <IonItem>
            <IonLabel>Categories</IonLabel>
            <IonLabel
              slot="end"
              style={{ textAlign: 'right', fontSize: '16px' }}
            >
              {fileInfo.validation.categories.length}
            </IonLabel>
          </IonItem>
        </IonList>
      )}
    </>
  );

  const renderDetailsStep = () => (
    <>
      <IonList>
        <IonItem>
          <IonLabel position="stacked">Budget Name</IonLabel>
          <IonInput
            value={newBudgetName}
            onIonInput={(e) => setNewBudgetName(e.detail.value!)}
            placeholder="Enter budget name"
            required
          />
        </IonItem>

        <IonItem lines="none" button onClick={() => {}}>
          <IonLabel position="stacked" style={{ marginBottom: '4px' }}>
            Schedule Start Date
          </IonLabel>
          <div style={{ paddingTop: '8px' }}>
            <DatePicker
              value={scheduleStartDate}
              onChange={(value) =>
                setScheduleStartDate(
                  value || DateUtils.toDateAtNoonUTC(new Date()).toISOString(),
                )
              }
              placeholder="Select date"
              clearable={false}
            />
          </div>
        </IonItem>
        <IonItem lines="none">
          <IonNote style={{ marginTop: '5px' }}>
            All recurring items will be rescheduled starting from this date
          </IonNote>
        </IonItem>
      </IonList>
    </>
  );

  const renderConfirmStep = () => {
    if (!fileInfo) return null;

    return (
      <>
        <IonList>
          <IonItem>
            <IonLabel>Backup File</IonLabel>
            <IonLabel slot="end">{fileInfo.file.name}</IonLabel>
          </IonItem>
          <IonItem>
            <IonLabel>New Budget Name</IonLabel>
            <IonLabel
              slot="end"
              style={{
                textAlign: 'right',
                fontSize: '16px',
                fontWeight: 'bold',
              }}
            >
              {newBudgetName}
            </IonLabel>
          </IonItem>
          <IonItem>
            <IonLabel>Schedule Start</IonLabel>
            <IonLabel slot="end">
              {format(new Date(scheduleStartDate), 'MMM d, yyyy')}
            </IonLabel>
          </IonItem>
          <IonItem>
            <IonLabel>Items to Restore</IonLabel>
            <IonLabel slot="end">{fileInfo.validation.itemCount}</IonLabel>
          </IonItem>
          <IonItem>
            <IonLabel>Accounts</IonLabel>
            <IonLabel slot="end">
              {fileInfo.validation.accounts.length}
            </IonLabel>
          </IonItem>
          <IonItem>
            <IonLabel>Categories</IonLabel>
            <IonLabel slot="end">
              {fileInfo.validation.categories.length}
            </IonLabel>
          </IonItem>
        </IonList>

        <IonList>
          <IonItem lines="none">
            <IonLabel class="ion-text-wrap">
              <p>
                This will create a new budget with all the accounts, categories,
                and items from the backup. All recurring schedules will be
                adjusted to start from the selected date.
              </p>
            </IonLabel>
          </IonItem>
        </IonList>
      </>
    );
  };

  const handleContinue = () => {
    switch (step) {
      case 'file':
        setStep('details');
        break;
      case 'details':
        setStep('confirm');
        break;
      case 'confirm':
        handleRestore();
        break;
    }
  };

  const canContinue = () => {
    switch (step) {
      case 'file':
        return fileInfo !== null;
      case 'details':
        return newBudgetName.trim() !== '';
      case 'confirm':
        return true;
      default:
        return false;
    }
  };

  return (
    <StandardModalLayout
      title="Restore Backup"
      isOpen={isOpen}
      onClose={onDismiss}
      onSave={step === 'confirm' ? handleRestore : handleContinue}
      saveButtonText={step === 'confirm' ? 'Restore' : 'Continue'}
      cancelButtonText="Cancel"
      isSaving={isLoading}
      isValid={canContinue()}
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
