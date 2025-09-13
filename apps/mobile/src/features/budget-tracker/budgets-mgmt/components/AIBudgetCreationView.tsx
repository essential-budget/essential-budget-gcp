import React, { useState, useEffect } from 'react';
import {
  IonLoading,
  IonToast,
  IonButton,
  IonIcon
} from '@ionic/react';
import { useHistory } from 'react-router-dom';
import { Bot } from 'lucide-react';
import { checkmarkCircle } from 'ionicons/icons';
import { TransactionImport } from './TransactionImport';
import type { ValidatedBackupData } from '@/services/BackupValidationSchema';
import { BackupRestoreService, type BackupData } from '@/services/BackupRestoreService';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { User } from '@/features/budget-tracker/types';
import './AIBudgetCreationView.scss';

interface AIBudgetCreationViewProps {
  onComplete?: () => void;
  onCancel?: () => void;
}

export const AIBudgetCreationView: React.FC<AIBudgetCreationViewProps> = ({
  onComplete,
  onCancel
}) => {
  const history = useHistory();
  const { user } = useAuth();
  const { budgetTrackerService, firestore } = useApp();
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  
  const [budgetUser, setBudgetUser] = useState<User | null>(null);
  
  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(setBudgetUser);
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);
  
  const isPremium = budgetUser?.subscription?.status === 'premium';
  const method = 'easier'; // Always show the copy prompt method

  const handleTransactionsAnalyzed = async (backup: ValidatedBackupData) => {
    await restoreBudgetFromBackup(backup);
  };

  const handleSkip = () => {
    if (onCancel) {
      onCancel();
    } else {
      history.push('/tracker/budgets/create');
    }
  };

  
  const generateUniqueBudgetName = async (baseName: string): Promise<string> => {
    try {
      const existingBudgets = await budgetTrackerService.getBudgets();
      const activeBudgets = existingBudgets.filter(b => !b.x);
      
      // Check if the base name already exists
      const nameExists = activeBudgets.some(b => b.nm === baseName);
      if (!nameExists) {
        return baseName;
      }
      
      // Find the next available number
      let counter = 2;
      while (activeBudgets.some(b => b.nm === `${baseName} ${counter}`)) {
        counter++;
      }
      
      return `${baseName} ${counter}`;
    } catch (error) {
      console.error('Error checking existing budgets:', error);
      return baseName; // Fallback to original name if there's an error
    }
  };

  const restoreBudgetFromBackup = async (backup: ValidatedBackupData) => {
    if (!user?.uid) {
      setError('User not authenticated');
      return;
    }

    setIsCreating(true);
    
    try {
      // Generate a unique budget name
      const uniqueBudgetName = await generateUniqueBudgetName(backup.budget.nm);
      
      // Create a BackupRestoreService instance
      const backupService = new BackupRestoreService(firestore, user.uid);
      
      // Convert ValidatedBackupData to the format expected by executeRestore
      // The service expects the data to be already validated, so we just pass it through
      const backupData: BackupData = {
        version: backup.version,
        backupDate: new Date().toISOString(),
        backupType: 'complete' as const,
        budget: backup.budget,
        accounts: backup.accounts,
        categories: backup.categories,
        items: backup.items
      };
      
      // Use the BackupRestoreService to restore the budget
      // This properly handles all conversions, including keeping amounts in minor units
      const result = await backupService.executeRestore(backupData, {
        targetType: 'new',
        newBudgetName: uniqueBudgetName,
        scheduleStartDate: new Date() // Use today as the start date for schedules
      });
      
      if (!result.success) {
        throw new Error(result.errors?.join(', ') || 'Failed to restore budget');
      }

      // Select the newly created budget
      await budgetTrackerService.selectBudget(result.budgetId);

      // Show success message
      setSuccessMessage(
        `Budget "${uniqueBudgetName}" has been created successfully with ${result.itemCount} items. ` +
        `Please review your budget for accuracy and make any necessary adjustments. ` +
        `You can edit item names, amounts, schedules, or remove items that don't apply to you.`
      );
      
      // Navigate after a delay to let user see the message
      setTimeout(() => {
        if (onComplete) {
          onComplete();
        } else {
          history.push(`/tracker/budget/${result.budgetId}/items`);
        }
      }, 3000);
    } catch (err) {
      console.error('Error creating budget:', err);
      setError(err instanceof Error ? err.message : 'Failed to create budget. Please try again.');
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="ai-budget-creation-view">
      <div className="page-header">
        <Bot size={48} className="header-icon" />
        <h1>{method === 'easier' ? 'AI-Assisted Budget Creation' : 'Premium AI Assistant'}</h1>
        <p>
          {method === 'easier' 
            ? 'Use your own AI tool to analyze transactions'
            : 'Chat with our integrated AI for personalized budgets'}
        </p>
      </div>

      <div className="ion-padding">
        {method === 'easier' && (
          <TransactionImport
            onTransactionsAnalyzed={handleTransactionsAnalyzed}
            onSkip={handleSkip}
          />
        )}

        {method === 'easiest' && isPremium && (
          <div className="premium-feature">
            <Bot size={64} className="premium-icon" />
            <h2>Integrated AI Assistant</h2>
            <p className="description">
              This premium feature is coming soon! Our integrated AI will help you create 
              personalized budgets through natural conversation.
            </p>
            <ul className="feature-list">
              <li>
                <IonIcon icon={checkmarkCircle} />
                <span>Smart transaction analysis</span>
              </li>
              <li>
                <IonIcon icon={checkmarkCircle} />
                <span>Real-time budget recommendations</span>
              </li>
              <li>
                <IonIcon icon={checkmarkCircle} />
                <span>Natural language interaction</span>
              </li>
            </ul>
            <div className="action-buttons">
              <IonButton 
                fill="outline" 
                color="medium"
                onClick={handleSkip}
              >
                Try Manual Entry
              </IonButton>
            </div>
          </div>
        )}      </div>

      <IonLoading
        isOpen={isCreating}
        message="Creating your budget..."
      />

      <IonToast
        isOpen={!!error}
        onDidDismiss={() => setError('')}
        message={error}
        duration={3000}
        color="danger"
      />

      <IonToast
        isOpen={!!successMessage}
        onDidDismiss={() => setSuccessMessage('')}
        message={successMessage}
        duration={5000}
        color="success"
      />
    </div>
  );
};