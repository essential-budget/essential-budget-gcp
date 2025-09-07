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
import type { AIResponse, AIBudgetCategory, AIAccount } from '../services/AIResponseValidator';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { Budget, Account, Category, Item, Schedule } from '@/features/budget-tracker/types';
import { DateUtils } from '@/core/utils/DateUtils';
import { firstValueFrom, filter, take } from 'rxjs';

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

const ImportStep: React.FC<ImportStepProps> = ({ data, onComplete, onBack }) => {
  const [isImporting, setIsImporting] = useState(false);
  const [progress, setProgress] = useState<ImportProgress>({
    total: 0,
    completed: 0,
    currentStep: ''
  });
  const [errors, setErrors] = useState<string[]>([]);

  const { budgetTrackerService: budgetService } = useApp();

  useEffect(() => {
    // Calculate total steps
    const totalSteps = 1 + // Budget creation
      data.accounts.length + // Accounts
      data.budgets.length + // Categories
      data.budgets.reduce((sum, b) => sum + b.items.length, 0); // Items
    
    setProgress(prev => ({ ...prev, total: totalSteps }));
  }, [data]);

  const handleImport = async () => {
    setIsImporting(true);
    setErrors([]);
    const importErrors: string[] = [];

    try {
      // Get current user
      const userObservable = budgetService.user$.pipe(
        filter(u => u !== null),
        take(1)
      );
      const user = await firstValueFrom(userObservable);
      if (!user) {
        throw new Error('User not logged in');
      }

      // Step 1: Create main budget
      setProgress(prev => ({ ...prev, currentStep: 'Creating budget...' }));
      
      const budget: Budget = {
        id: '',
        usr: user.id,
        nm: 'AI Generated Budget',
        cur: 'USD',
        sort: 0,
        x: false
      };

      await budgetService.saveBudget(budget, true); // Select the new budget
      setProgress(prev => ({ ...prev, completed: 1 }));

      // Wait for the budget to be selected
      await new Promise(resolve => setTimeout(resolve, 500));
      
      const selectedBudget = await firstValueFrom(budgetService.selectedBudget$);
      if (!selectedBudget) {
        throw new Error('Failed to select new budget');
      }

      // Step 2: Create accounts
      const accountMap = new Map<string, Account>(); // Map AI account names to created accounts
      
      for (const aiAccount of data.accounts) {
        setProgress(prev => ({ 
          ...prev, 
          currentStep: `Creating account: ${aiAccount.name}`,
          completed: prev.completed + 1
        }));

        const account: Account = {
          id: '',
          bgt: selectedBudget.id,
          nm: aiAccount.name,
          des: `${aiAccount.type === 'savings' ? 'Savings' : 'Checking'} Account`,
          bal: aiAccount.balance,
          clr: getIonicColor(aiAccount.color),
          bg: getIonicColorBackground(aiAccount.color),
          icn: aiAccount.icon,
          sort: accountMap.size
        };

        await budgetService.saveAccount(account, false);
        
        // Get the created account
        const accounts = await firstValueFrom(budgetService.accounts$.pipe(
          filter(a => a !== null)
        ));
        const createdAccount = accounts?.find(a => a.nm === aiAccount.name);
        if (createdAccount) {
          accountMap.set(aiAccount.name, createdAccount);
        }
      }

      // Get the first account ID as default
      const defaultAccount = accountMap.values().next().value;
      if (!defaultAccount) {
        throw new Error('No accounts created');
      }

      // Step 3: Create categories and items
      for (const aiCategory of data.budgets) {
        setProgress(prev => ({ 
          ...prev, 
          currentStep: `Creating category: ${aiCategory.name}`,
          completed: prev.completed + 1
        }));

        // Create category
        const category: Category = {
          id: '',
          bgt: selectedBudget.id,
          typ: 'E', // Default to expense
          nm: aiCategory.name,
          des: `Monthly budget: $${aiCategory.monthlyBudget}`,
          icn: aiCategory.icon,
          clr: getIonicColor(aiCategory.color),
          bg: getIonicColorBackground(aiCategory.color),
          sort: 0
        };

        await budgetService.saveCategory(category, false);

        // Get the created category
        const categories = await firstValueFrom(budgetService.categories$.pipe(
          filter(c => c !== null)
        ));
        const createdCategory = categories?.find(c => c.nm === aiCategory.name);
        
        if (createdCategory) {
          // Create items for this category
          for (const aiItem of aiCategory.items) {
            setProgress(prev => ({ 
              ...prev, 
              currentStep: `Creating item: ${aiItem.name}`,
              completed: prev.completed + 1
            }));

            // Create schedule based on frequency
            const schedule: Schedule = {
              amt: aiItem.amount,
              rep: true,
              weekly: aiItem.frequency === 'weekly' || aiItem.frequency === 'biweekly',
              evy: aiItem.frequency === 'biweekly' ? 2 : 1,
              dts: aiItem.dueDate ? [aiItem.dueDate] : undefined,
              beg: DateUtils.getServerTimestamp()
            };

            const item: Item = {
              id: '',
              bgt: selectedBudget.id,
              nm: aiItem.name,
              des: '',
              act: defaultAccount.id, // Use default account ID
              cat: createdCategory.id,
              auto: false,
              sort: 0,
              sch: [schedule],
              del: [],
              category: createdCategory, // Runtime only
              account: defaultAccount // Runtime only
            };

            try {
              await budgetService.saveItem(item, false);
            } catch (itemError) {
              importErrors.push(`Failed to create item "${aiItem.name}": ${itemError}`);
            }
          }
        } else {
          importErrors.push(`Failed to create category "${aiCategory.name}"`);
        }
      }

      // Set any errors that occurred
      setErrors(importErrors);

      // If successful (even with some errors), complete the import
      if (importErrors.length < data.budgets.length) {
        setTimeout(() => {
          onComplete();
        }, 1000);
      }

    } catch (error) {
      console.error('Import error:', error);
      setErrors([`Import failed: ${error instanceof Error ? error.message : 'Unknown error'}`]);
    } finally {
      setIsImporting(false);
    }
  };


  const getIonicColor = (color: string): string => {
    // Map to Ionic CSS variable colors
    const colorMap: Record<string, string> = {
      'primary': 'var(--ion-color-primary)',
      'secondary': 'var(--ion-color-secondary)',
      'tertiary': 'var(--ion-color-tertiary)',
      'success': 'var(--ion-color-success)',
      'warning': 'var(--ion-color-warning)',
      'danger': 'var(--ion-color-danger)',
      'dark': 'var(--ion-color-dark)',
      'medium': 'var(--ion-color-medium)',
      'light': 'var(--ion-color-light)'
    };
    return colorMap[color] || 'var(--ion-color-primary)';
  };

  const getIonicColorBackground = (color: string): string => {
    // Map to Ionic CSS variable background colors
    const colorMap: Record<string, string> = {
      'primary': 'var(--ion-color-primary-tint)',
      'secondary': 'var(--ion-color-secondary-tint)',
      'tertiary': 'var(--ion-color-tertiary-tint)',
      'success': 'var(--ion-color-success-tint)',
      'warning': 'var(--ion-color-warning-tint)',
      'danger': 'var(--ion-color-danger-tint)',
      'dark': 'var(--ion-color-dark-tint)',
      'medium': 'var(--ion-color-medium-tint)',
      'light': 'var(--ion-color-light-tint)'
    };
    return colorMap[color] || 'var(--ion-color-primary-tint)';
  };

  return (
    <div className="import-step">
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>Review & Import Your Budget</IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          {!isImporting && !errors.length && (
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
                      {data.budgets.reduce((sum, b) => sum + b.items.length, 0)} Items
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
                        <p>Budget: ${category.monthlyBudget}/mo • {category.items.length} items</p>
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
                        <p>{account.type} • Balance: ${account.balance}</p>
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
              <h3>Importing Your Budget...</h3>
              <p>{progress.currentStep}</p>
              <IonProgressBar value={progress.completed / progress.total} />
              <p className="progress-text">
                {progress.completed} of {progress.total} steps completed
              </p>
            </div>
          )}

          {errors.length > 0 && (
            <div className="errors">
              <IonIcon icon={alertCircle} color="warning" size="large" />
              <h3>Import Completed with Issues</h3>
              <IonList>
                {errors.map((error, index) => (
                  <IonItem key={index} lines="none">
                    <IonLabel className="error-message">{error}</IonLabel>
                  </IonItem>
                ))}
              </IonList>
              <IonButton expand="block" onClick={onComplete}>
                Continue Anyway
              </IonButton>
            </div>
          )}

          {!isImporting && !errors.length && progress.completed === progress.total && (
            <div className="success">
              <IonIcon icon={checkmarkCircle} color="success" size="large" />
              <h3>Import Successful!</h3>
              <p>Your budget has been created successfully.</p>
            </div>
          )}
        </IonCardContent>
      </IonCard>
    </div>
  );
};

export default ImportStep;