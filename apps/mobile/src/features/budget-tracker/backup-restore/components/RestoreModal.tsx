import React, { useState, useRef } from 'react';
import {
  IonButton,
  IonButtons,
  IonList,
  IonItem,
  IonLabel,
  IonSelect,
  IonSelectOption,
  IonIcon,
  IonInput,
  IonDatetime,
  IonRadioGroup,
  IonRadio,
  IonItemDivider,
  useIonToast,
  IonSpinner,
  IonNote,
  IonChip,
} from '@ionic/react';
import { documentOutline } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { BackupRestoreService, ValidationResult, RestoreResult } from '@/services/BackupRestoreService';
import { setToastHandler } from '@/utils/fileSaver';
import type { Budget, Account, Category } from '@/features/budget-tracker/types';
import { format } from 'date-fns';
import StandardModalLayout from '@/core/components/StandardModalLayout';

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

export const RestoreModal: React.FC<RestoreModalProps> = ({ isOpen, onDismiss, initialFile, suggestedBudgetName }) => {
  const { budgetTrackerService, firestore } = useApp();
  const [present] = useIonToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  
  const [step, setStep] = useState<'file' | 'target' | 'mapping' | 'confirm' | 'complete'>('file');
  const [fileInfo, setFileInfo] = useState<FileInfo | null>(null);
  const [targetType, setTargetType] = useState<'new' | 'existing'>('new');
  const [newBudgetName, setNewBudgetName] = useState('');
  const [selectedBudgetId, setSelectedBudgetId] = useState('');
  const [scheduleStartDate, setScheduleStartDate] = useState(new Date().toISOString());
  const [accountMappings, setAccountMappings] = useState<Record<string, string>>({});
  const [categoryMappings, setCategoryMappings] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [restoreResult, setRestoreResult] = useState<RestoreResult | null>(null);

  const [userId, setUserId] = useState<string | null>(null);

  React.useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(user => {
      setUserId(user?.id || null);
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  const backupService = React.useMemo(() => {
    if (userId) {
      return new BackupRestoreService(firestore, userId);
    }
    return null;
  }, [firestore, userId]);

  React.useEffect(() => {
    setToastHandler((message: string, color?: string) => {
      present({
        message,
        duration: 3000,
        color: color || 'success',
        position: 'bottom'
      });
    });
  }, [present]);

  const [budgetsLoaded, setBudgetsLoaded] = useState(false);

  React.useEffect(() => {
    if (isOpen) {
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
  
  const generateUniqueBudgetName = (baseName: string, existingBudgets: Budget[]): string => {
    // Check if the base name already exists
    const nameExists = existingBudgets.some(b => b.nm === baseName);
    if (!nameExists) {
      return baseName;
    }
    
    // Find the next available number
    let counter = 2;
    while (existingBudgets.some(b => b.nm === `${baseName} ${counter}`)) {
      counter++;
    }
    
    return `${baseName} ${counter}`;
  };

  const handleInitialFile = async () => {
    if (!initialFile || !backupService) return;
    
    setIsLoading(true);
    try {
      const validation = await backupService.validateBackupFile(initialFile);
      
      if (!validation.valid) {
        present({
          message: `Invalid backup file: ${validation.errors?.join(', ') || 'Unknown error'}`,
          duration: 3000,
          color: 'danger',
          position: 'bottom'
        });
        return;
      }
      
      setFileInfo({ file: initialFile, validation });
      
      // Generate unique budget name if needed
      const uniqueName = generateUniqueBudgetName(
        suggestedBudgetName || 'Personal Budget',
        budgets
      );
      setNewBudgetName(uniqueName);
      
      setTargetType('new');
      setStep('target');
    } catch (error: any) {
      present({
        message: `Failed to read backup file: ${error.message}`,
        duration: 3000,
        color: 'danger',
        position: 'bottom'
      });
    } finally {
      setIsLoading(false);
    }
  };

  React.useEffect(() => {
    if (targetType === 'existing' && selectedBudgetId) {
      loadExistingData();
    }
  }, [targetType, selectedBudgetId]);

  const loadBudgets = async () => {
    try {
      const budgetsData = await budgetTrackerService.getBudgets();
      setBudgets(budgetsData.filter(b => !b.x));
    } catch (error) {
      console.error('Error loading budgets:', error);
    }
  };

  const loadExistingData = async () => {
    if (!selectedBudgetId) return;
    
    try {
      const [accountsData, categoriesData] = await Promise.all([
        budgetTrackerService.getAccounts(selectedBudgetId),
        budgetTrackerService.getCategories(selectedBudgetId)
      ]);
      setAccounts(accountsData);
      setCategories(categoriesData);
      
      if (fileInfo?.validation) {
        const newAccountMappings: Record<string, string> = {};
        fileInfo.validation.accounts.forEach(account => {
          const existing = accountsData.find(a => a.nm === account.nm);
          newAccountMappings[account.nm] = existing ? existing.id : 'new';
        });
        setAccountMappings(newAccountMappings);

        const newCategoryMappings: Record<string, string> = {};
        fileInfo.validation.categories.forEach(category => {
          const existing = categoriesData.find(c => c.nm === category.nm);
          newCategoryMappings[category.nm] = existing ? existing.id : 'new';
        });
        setCategoryMappings(newCategoryMappings);
      }
    } catch (error) {
      console.error('Error loading existing data:', error);
    }
  };

  const handleFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !backupService) return;
    
    setIsLoading(true);
    try {
      const validation = await backupService.validateBackupFile(file);
      
      if (!validation.valid) {
        present({
          message: `Invalid backup file: ${validation.errors?.join(', ') || 'Unknown error'}`,
          duration: 3000,
          color: 'danger',
          position: 'bottom'
        });
        return;
      }
      
      setFileInfo({ file, validation });
      
      // Set a default unique budget name based on the backup's budget name
      const backupBudgetName = validation.budget?.nm || 'Personal Budget';
      const uniqueName = generateUniqueBudgetName(backupBudgetName, budgets);
      setNewBudgetName(uniqueName);
      
      setStep('target');
    } catch (error: any) {
      present({
        message: `Failed to read backup file: ${error.message}`,
        duration: 3000,
        color: 'danger',
        position: 'bottom'
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleRestore = async () => {
    if (!fileInfo || !backupService) return;
    
    setIsLoading(true);
    try {
      const result = await backupService.restoreBackup(fileInfo.file, {
        targetType,
        targetBudgetId: targetType === 'existing' ? selectedBudgetId : undefined,
        newBudgetName: targetType === 'new' ? newBudgetName : undefined,
        scheduleStartDate: new Date(scheduleStartDate),
        accountMappings: targetType === 'existing' ? accountMappings : undefined,
        categoryMappings: targetType === 'existing' ? categoryMappings : undefined
      });
      
      if (result.success) {
        setRestoreResult(result);
        setStep('complete');
        present({
          message: `Successfully restored ${result.itemCount} items`,
          duration: 3000,
          color: 'success',
          position: 'bottom'
        });
        
        // Auto-close modal and navigate to budget after 2 seconds
        setTimeout(() => {
          handleClose();
          if (result.budgetId) {
            budgetTrackerService.selectBudget(result.budgetId);
          }
        }, 2000);
      } else {
        present({
          message: `Restore failed: ${result.errors?.join(', ') || 'Unknown error'}`,
          duration: 3000,
          color: 'danger',
          position: 'bottom'
        });
      }
    } catch (error: any) {
      present({
        message: `Failed to restore backup: ${error.message}`,
        duration: 3000,
        color: 'danger',
        position: 'bottom'
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleClose = () => {
    setStep('file');
    setFileInfo(null);
    setTargetType('new');
    setNewBudgetName('');
    setSelectedBudgetId('');
    setScheduleStartDate(new Date().toISOString());
    setAccountMappings({});
    setCategoryMappings({});
    setRestoreResult(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    onDismiss();
  };

  const handleNavigateToBudget = async () => {
    if (restoreResult?.budgetId) {
      // First close the modal
      handleClose();
      
      // After restoring with batch operations, we need to select the budget
      // to ensure all data is loaded properly in the UI
      setTimeout(async () => {
        await budgetTrackerService.selectBudget(restoreResult.budgetId);
      }, 100);
    }
  };

  const renderFileStep = () => (
    <>
      <IonList>
        <IonItem>
          <IonLabel>
            <h2>Select Backup File</h2>
            <p>Choose a JSON backup file to restore</p>
          </IonLabel>
        </IonItem>
        <IonItem>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            onChange={handleFileSelect}
            style={{ width: '100%' }}
          />
        </IonItem>
      </IonList>
      
      {fileInfo && (
        <IonList>
          <IonItemDivider>
            <IonLabel>File Summary</IonLabel>
          </IonItemDivider>
          <IonItem>
            <IonIcon icon={documentOutline} slot="start" />
            <IonLabel>
              <h3>{fileInfo.file.name}</h3>
              <p>{fileInfo.validation.itemCount} items</p>
              <p>{fileInfo.validation.accounts.length} accounts</p>
              <p>{fileInfo.validation.categories.length} categories</p>
            </IonLabel>
          </IonItem>
        </IonList>
      )}
    </>
  );

  const renderTargetStep = () => (
    <>
      <IonList>
        <IonRadioGroup value={targetType} onIonChange={e => setTargetType(e.detail.value)}>
          <IonItemDivider>
            <IonLabel>Restore Target</IonLabel>
          </IonItemDivider>
          
          <IonItem button onClick={() => setTargetType('new')}>
            <IonLabel>
              <h3>Create New Budget</h3>
              <p>Create a fresh budget with all backup data</p>
            </IonLabel>
            <IonRadio slot="start" value="new" />
          </IonItem>
          
          <IonItem button onClick={() => setTargetType('existing')}>
            <IonLabel>
              <h3>Restore to Existing Budget</h3>
              <p>Add items to an existing budget</p>
            </IonLabel>
            <IonRadio slot="start" value="existing" />
          </IonItem>
        </IonRadioGroup>
      </IonList>
      
      {targetType === 'new' && (
        <IonList>
          <IonItem>
            <IonLabel position="stacked">Budget Name</IonLabel>
            <IonInput
              value={newBudgetName}
              onIonInput={e => setNewBudgetName(e.detail.value!)}
              placeholder="Enter budget name"
              required
            />
          </IonItem>
        </IonList>
      )}
      
      {targetType === 'existing' && (
        <IonList>
          <IonItem>
            <IonLabel>Select Budget</IonLabel>
            <IonSelect
              value={selectedBudgetId}
              onIonChange={e => setSelectedBudgetId(e.detail.value)}
            >
              {budgets.map(budget => (
                <IonSelectOption key={budget.id} value={budget.id}>
                  {budget.nm}
                </IonSelectOption>
              ))}
            </IonSelect>
          </IonItem>
        </IonList>
      )}
      
      <IonList>
        <IonItemDivider>
          <IonLabel>Schedule Start Date</IonLabel>
        </IonItemDivider>
        <IonItem>
          <IonLabel>
            <p>All recurring items will begin their schedules from this date</p>
          </IonLabel>
        </IonItem>
        <div style={{ padding: '16px' }}>
          <IonDatetime
            value={scheduleStartDate}
            onIonChange={e => setScheduleStartDate(e.detail.value as string)}
            presentation="date"
          />
        </div>
      </IonList>
    </>
  );

  const renderMappingStep = () => (
    <>
      {fileInfo && (
        <>
          <IonList>
            <IonItemDivider>
              <IonLabel>Account Mapping</IonLabel>
            </IonItemDivider>
            {fileInfo.validation.accounts.map(account => (
              <IonItem key={account.nm}>
                <IonLabel>
                  <h3>{account.nm}</h3>
                  <p>{account.des}</p>
                </IonLabel>
                <IonSelect
                  value={accountMappings[account.nm] || 'new'}
                  onIonChange={e => setAccountMappings({
                    ...accountMappings,
                    [account.nm]: e.detail.value
                  })}
                >
                  <IonSelectOption value="new">Create New</IonSelectOption>
                  {accounts.map(existing => (
                    <IonSelectOption key={existing.id} value={existing.id}>
                      {existing.nm}
                    </IonSelectOption>
                  ))}
                </IonSelect>
              </IonItem>
            ))}
          </IonList>
          
          <IonList>
            <IonItemDivider>
              <IonLabel>Category Mapping</IonLabel>
            </IonItemDivider>
            {fileInfo.validation.categories.map(category => (
              <IonItem key={category.nm}>
                <IonLabel>
                  <h3>{category.nm}</h3>
                  <p>{category.typ === 'I' ? 'Income' : 'Expense'}</p>
                </IonLabel>
                <IonSelect
                  value={categoryMappings[category.nm] || 'new'}
                  onIonChange={e => setCategoryMappings({
                    ...categoryMappings,
                    [category.nm]: e.detail.value
                  })}
                >
                  <IonSelectOption value="new">Create New</IonSelectOption>
                  {categories
                    .filter(c => c.typ === category.typ)
                    .map(existing => (
                      <IonSelectOption key={existing.id} value={existing.id}>
                        {existing.nm}
                      </IonSelectOption>
                    ))}
                </IonSelect>
              </IonItem>
            ))}
          </IonList>
        </>
      )}
    </>
  );

  const renderConfirmStep = () => (
    <IonList>
      <IonItemDivider>
        <IonLabel>Restore Summary</IonLabel>
      </IonItemDivider>
      
      <IonItem>
        <IonLabel>
          <h3>Target</h3>
          <p>{targetType === 'new' ? `New Budget: ${newBudgetName}` : `Existing: ${budgets.find(b => b.id === selectedBudgetId)?.nm}`}</p>
        </IonLabel>
      </IonItem>
      
      <IonItem>
        <IonLabel>
          <h3>Items to Restore</h3>
          <p>{fileInfo?.validation.itemCount} items</p>
        </IonLabel>
      </IonItem>
      
      <IonItem>
        <IonLabel>
          <h3>Schedule Start Date</h3>
          <p>{format(new Date(scheduleStartDate), 'MMMM d, yyyy')}</p>
        </IonLabel>
      </IonItem>
      
      {targetType === 'existing' && (
        <>
          <IonItem>
            <IonLabel>
              <h3>New Accounts</h3>
              <p>{Object.values(accountMappings).filter(v => v === 'new').length}</p>
            </IonLabel>
          </IonItem>
          
          <IonItem>
            <IonLabel>
              <h3>New Categories</h3>
              <p>{Object.values(categoryMappings).filter(v => v === 'new').length}</p>
            </IonLabel>
          </IonItem>
        </>
      )}
    </IonList>
  );

  const renderCompleteStep = () => (
    <IonList>
      <IonItemDivider>
        <IonLabel>Restore Complete</IonLabel>
      </IonItemDivider>
      
      <IonItem>
        <IonLabel>
          <h2>Successfully Restored!</h2>
        </IonLabel>
        <IonChip color="success">Success</IonChip>
      </IonItem>
      
      {restoreResult && (
        <>
          <IonItem>
            <IonLabel>
              <h3>Items Restored</h3>
              <p>{restoreResult.itemCount}</p>
            </IonLabel>
          </IonItem>
          
          {restoreResult.newAccounts.length > 0 && (
            <IonItem>
              <IonLabel>
                <h3>New Accounts Created</h3>
                <p>{restoreResult.newAccounts.join(', ')}</p>
              </IonLabel>
            </IonItem>
          )}
          
          {restoreResult.newCategories.length > 0 && (
            <IonItem>
              <IonLabel>
                <h3>New Categories Created</h3>
                <p>{restoreResult.newCategories.join(', ')}</p>
              </IonLabel>
            </IonItem>
          )}
        </>
      )}
    </IonList>
  );

  const canProceed = () => {
    switch (step) {
      case 'file':
        return fileInfo !== null;
      case 'target':
        if (targetType === 'new') {
          return newBudgetName.trim().length > 0;
        } else {
          return selectedBudgetId.length > 0;
        }
      case 'mapping':
        return true;
      case 'confirm':
        return true;
      default:
        return false;
    }
  };

  const handleNext = () => {
    switch (step) {
      case 'file':
        setStep('target');
        break;
      case 'target':
        if (targetType === 'existing' && fileInfo) {
          setStep('mapping');
        } else {
          setStep('confirm');
        }
        break;
      case 'mapping':
        setStep('confirm');
        break;
      case 'confirm':
        handleRestore();
        break;
    }
  };

  const handleBack = () => {
    switch (step) {
      case 'target':
        setStep('file');
        break;
      case 'mapping':
        setStep('target');
        break;
      case 'confirm':
        if (targetType === 'existing') {
          setStep('mapping');
        } else {
          setStep('target');
        }
        break;
    }
  };

  const getButtonText = () => {
    if (step === 'complete') return 'Close';
    if (step === 'confirm') return 'Restore';
    return 'Next';
  };

  const getSaveHandler = () => {
    if (step === 'complete') return handleNavigateToBudget;
    return handleNext;
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={step !== 'file' && step !== 'complete' ? handleBack : handleClose}
      onSave={getSaveHandler()}
      title="Restore from Backup"
      saveButtonText={getButtonText()}
      isValid={canProceed()}
      isSaving={isLoading}
      cancelButtonText={step !== 'file' && step !== 'complete' ? 'Back' : 'Cancel'}
    >
        {isLoading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '50px' }}>
            <IonSpinner />
          </div>
        ) : (
          <>
            {step === 'file' && renderFileStep()}
            {step === 'target' && renderTargetStep()}
            {step === 'mapping' && renderMappingStep()}
            {step === 'confirm' && renderConfirmStep()}
            {step === 'complete' && renderCompleteStep()}
          </>
        )}
      </StandardModalLayout>
  );
};