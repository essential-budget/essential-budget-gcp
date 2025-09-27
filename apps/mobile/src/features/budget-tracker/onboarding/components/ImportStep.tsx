import React, { useState, useEffect } from 'react';
import {
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonButton,
  IonList,
  IonItem,
  IonLabel,
  IonIcon,
  IonProgressBar,
  IonSpinner,
  IonChip,
  IonBadge,
} from '@ionic/react';
import { checkmarkCircle, alertCircle, wallet, cash } from 'ionicons/icons';
import type {
  AIResponse,
  AIBudgetCategory,
  AIAccount,
} from '../services/AIResponseValidator';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type {
  Budget,
  Account,
  Category,
  Item,
  Schedule,
} from '@/features/budget-tracker/types';
import { DateUtils } from '@/core/utils/DateUtils';
import { firstValueFrom, filter, take } from 'rxjs';
import { RestoreModal } from '@/features/budget-tracker/backup-restore/components/RestoreModal';
import type { BackupData } from '@/services/BackupRestoreService';

interface ImportStepProps {
  data: AIResponse;
  onComplete: () => void;
  onBack: () => void;
}

interface ImportProgress {
  total: number;
  completed: number;
  currentStep: string;
}

const ImportStep: React.FC<ImportStepProps> = ({
  data,
  onComplete,
  onBack,
}) => {
  const [isImporting, setIsImporting] = useState(false);
  const [showRestoreModal, setShowRestoreModal] = useState(false);
  const [backupFile, setBackupFile] = useState<File | null>(null);
  const [suggestedBudgetName, setSuggestedBudgetName] = useState('');

  const { budgetTrackerService: budgetService } = useApp();

  useEffect(() => {
    // Calculate total steps
    const totalSteps =
      1 + // Budget creation
      data.accounts.length + // Accounts
      data.budgets.length + // Categories
      data.budgets.reduce((sum, b) => sum + b.items.length, 0); // Items
  }, [data]);

  const getIonicColor = (color: string): string => {
    // Map to Ionic CSS variable colors
    const colorMap: Record<string, string> = {
      primary: 'var(--ion-color-primary)',
      secondary: 'var(--ion-color-secondary)',
      tertiary: 'var(--ion-color-tertiary)',
      success: 'var(--ion-color-success)',
      warning: 'var(--ion-color-warning)',
      danger: 'var(--ion-color-danger)',
      dark: 'var(--ion-color-dark)',
      medium: 'var(--ion-color-medium)',
      light: 'var(--ion-color-light)',
    };
    return colorMap[color] || 'var(--ion-color-primary)';
  };

  const getIonicColorBackground = (color: string): string => {
    // Map to Ionic CSS variable background colors
    const colorMap: Record<string, string> = {
      primary: 'var(--ion-color-primary-tint)',
      secondary: 'var(--ion-color-secondary-tint)',
      tertiary: 'var(--ion-color-tertiary-tint)',
      success: 'var(--ion-color-success-tint)',
      warning: 'var(--ion-color-warning-tint)',
      danger: 'var(--ion-color-danger-tint)',
      dark: 'var(--ion-color-dark-tint)',
      medium: 'var(--ion-color-medium-tint)',
      light: 'var(--ion-color-light-tint)',
    };
    return colorMap[color] || 'var(--ion-color-primary-tint)';
  };

  const convertToBackupFormat = (aiData: AIResponse): BackupData => {
    // Convert AI response to backup format
    const backupData: BackupData = {
      version: '1.0',
      backupDate: DateUtils.toDateAtNoonUTC(new Date()).toISOString(),
      backupType: 'complete',
      budget: {
        nm: 'AI Generated Budget',
        cur: 'USD',
        sort: 0,
      },
      accounts: aiData.accounts.map((acc, index) => ({
        nm: acc.name,
        des: `${acc.type === 'savings' ? 'Savings' : 'Checking'} Account`,
        bal: acc.balance,
        clr: getIonicColor(acc.color),
        bg: getIonicColorBackground(acc.color),
        icn: acc.icon,
        sort: index,
      })),
      categories: aiData.budgets.map((cat, index) => ({
        typ: 'E' as const, // Default to expense
        nm: cat.name,
        des: `Monthly budget: $${cat.monthlyBudget}`,
        icn: cat.icon,
        clr: getIonicColor(cat.color),
        bg: getIonicColorBackground(cat.color),
        sort: index,
      })),
      items: aiData.budgets.flatMap((cat, catIndex) =>
        cat.items.map((item, itemIndex) => ({
          nm: item.name,
          des: '',
          accountName: aiData.accounts[0]?.name || 'Main Account', // Use first account as default
          categoryName: cat.name,
          auto: false,
          trk: false, // Add tracking property
          sort: catIndex * 100 + itemIndex,
          schedule: item.dueDate
            ? {
                amt: item.amount,
                rep: true,
                weekly:
                  item.frequency === 'weekly' || item.frequency === 'biweekly',
                evy: item.frequency === 'biweekly' ? 2 : 1,
                dts: [item.dueDate],
                beg: DateUtils.toDateAtNoonUTC(new Date()).toISOString(),
              }
            : {
                amt: item.amount,
                rep: false,
              },
        })),
      ),
    };

    return backupData;
  };

  const handleImport = async () => {
    setIsImporting(true);

    try {
      // Convert AI response to backup format
      const backupData = convertToBackupFormat(data);

      // Generate a unique budget name
      const existingBudgets = await budgetService.getBudgets();
      const baseName = 'AI Budget';
      let name = baseName;
      let counter = 1;

      // Check for existing budgets with the same name and increment counter
      while (existingBudgets.some((b) => b.nm === name && b.x !== true)) {
        counter++;
        name = `${baseName} ${counter}`;
      }

      // Update the budget name in the backup data
      backupData.budget.nm = name;
      setSuggestedBudgetName(name);

      // Create a File object from the backup data
      const jsonString = JSON.stringify(backupData, null, 2);
      const blob = new Blob([jsonString], { type: 'application/json' });
      const file = new File([blob], `AI_Budget_${Date.now()}.json`, {
        type: 'application/json',
      });

      setBackupFile(file);

      // Open the RestoreModal instead of importing directly
      setShowRestoreModal(true);
    } catch (error) {
      console.error('Import preparation error:', error);
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="import-step">
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>Review & Import Your Budget</IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          {!isImporting && !showRestoreModal && (
            <>
              <div className="summary">
                <h3>Budget Summary:</h3>
                <div className="summary-stats">
                  <IonChip color="primary">
                    <IonIcon icon={wallet} />
                    <IonLabel>{data.budgets.length} Categories</IonLabel>
                  </IonChip>
                  <IonChip color="secondary">
                    <IonIcon icon={cash} />
                    <IonLabel>{data.accounts.length} Accounts</IonLabel>
                  </IonChip>
                  <IonChip color="tertiary">
                    <IonLabel>
                      {data.budgets.reduce((sum, b) => sum + b.items.length, 0)}{' '}
                      Items
                    </IonLabel>
                  </IonChip>
                </div>
              </div>

              <div className="preview">
                <h4>Categories to Import:</h4>
                <IonList>
                  {data.budgets.map((category, index) => (
                    <IonItem key={index} lines="none">
                      <IonLabel>
                        <h3>{category.name}</h3>
                        <p>
                          Budget: ${category.monthlyBudget}/mo •{' '}
                          {category.items.length} items
                        </p>
                      </IonLabel>
                      <IonBadge slot="end" color={category.color as any}>
                        {category.icon}
                      </IonBadge>
                    </IonItem>
                  ))}
                </IonList>

                <h4>Accounts to Import:</h4>
                <IonList>
                  {data.accounts.map((account, index) => (
                    <IonItem key={index} lines="none">
                      <IonLabel>
                        <h3>{account.name}</h3>
                        <p>
                          {account.type} • Balance: ${account.balance}
                        </p>
                      </IonLabel>
                    </IonItem>
                  ))}
                </IonList>
              </div>

              <div className="button-group">
                <IonButton
                  expand="block"
                  onClick={handleImport}
                  color="primary"
                >
                  Import Budget
                </IonButton>
                <IonButton fill="clear" onClick={onBack}>
                  Back
                </IonButton>
              </div>
            </>
          )}

          {isImporting && (
            <div className="importing">
              <IonSpinner />
              <h3>Preparing Your Budget...</h3>
              <p>Converting AI data to import format</p>
            </div>
          )}

          {showRestoreModal && backupFile && (
            <RestoreModal
              isOpen={showRestoreModal}
              onDismiss={() => {
                setShowRestoreModal(false);
                onComplete();
              }}
              initialFile={backupFile}
              suggestedBudgetName={suggestedBudgetName}
            />
          )}
        </IonCardContent>
      </IonCard>
    </div>
  );
};

export default ImportStep;
