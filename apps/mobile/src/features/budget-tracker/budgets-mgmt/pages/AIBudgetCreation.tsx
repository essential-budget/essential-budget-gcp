import React, { useState, useEffect } from 'react';
import {
  IonPage,
  IonContent,
  IonLoading,
  IonToast,
  IonButton,
  IonButtons,
  IonBackButton,
  IonToolbar,
  IonIcon
} from '@ionic/react';
import { useHistory } from 'react-router-dom';
import { Bot } from 'lucide-react';
import { checkmarkCircle, sparkles, arrowBack } from 'ionicons/icons';
import { TransactionImport } from '../components/TransactionImport';
import { BudgetItemReview } from '../components/BudgetItemReview';
import type { SuggestedBudgetItem } from '../../services/TransactionAnalysisService';
import type { ValidatedBackupData } from '@/services/BackupValidationSchema';
import './AIBudgetCreation.scss';
import type { Budget, Item, Schedule, Account, Category } from '../../types';
import { INCOME_CATEGORY, EXPENSE_CATEGORY } from '../../types';
import { Timestamp } from 'firebase/firestore';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useApp } from '@/core/features/app/contexts/AppContext';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import type { User } from '@/features/budget-tracker/types';

export const AIBudgetCreation: React.FC = () => {
  const history = useHistory();
  const { user } = useAuth();
  const { budgetTrackerService } = useApp();
  const [step, setStep] = useState<'import' | 'review'>('import');
  const [suggestions, setSuggestions] = useState<SuggestedBudgetItem[]>([]);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState('');
  
  const [budgetUser, setBudgetUser] = useState<User | null>(null);
  
  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(setBudgetUser);
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);
  
  const isPremium = budgetUser?.subscription?.status === 'premium';
  // Determine method based on premium status
  const method = isPremium ? 'easiest' : 'easier';

  // Premium users should be able to access easiest method
  // Non-premium users should be redirected before getting here

  const handleTransactionsAnalyzed = (backup: ValidatedBackupData) => {
    // For now, just redirect to create page since we're using AIBudgetCreationView
    // This page should eventually be removed or updated to handle ValidatedBackupData
    history.push('/tracker/budgets/create');
  };

  const handleSkip = () => {
    history.push('/tracker/budgets/create');
  };

  const handleCancel = () => {
    setStep('import');
    setSuggestions([]);
  };

  const createBudgetFromSuggestions = async (items: SuggestedBudgetItem[]) => {
    if (!user?.uid) {
      setError('User not authenticated');
      return;
    }

    setIsCreating(true);
    
    try {
      const budgetName = `Budget ${new Date().toLocaleDateString()}`;
      const newBudget: Budget = {
        id: '',
        usr: user.uid,
        nm: budgetName,
        cur: 'USD',
        sort: 0
      } as Budget;

      await budgetTrackerService.saveBudget(newBudget, true);
      const budgets = await budgetTrackerService.getBudgets();
      const savedBudget = budgets.find(b => b.nm === budgetName);
      
      if (!savedBudget?.id) {
        throw new Error('Failed to create budget');
      }

      await budgetTrackerService.selectBudget(savedBudget.id);

      const defaultAccount: Account = {
        id: '',
        bgt: savedBudget.id,
        nm: 'Main Account',
        des: 'Default checking account',
        bal: 0,
        sort: 0
      } as Account;

      await budgetTrackerService.saveAccount(defaultAccount);
      const accounts = await budgetTrackerService.getAccounts(savedBudget.id);
      const savedAccount = accounts.find(a => a.nm === 'Main Account');

      if (!savedAccount?.id) {
        throw new Error('Failed to create account');
      }

      const incomeCategory: Category = {
        id: '',
        bgt: savedBudget.id,
        nm: 'Income',
        typ: INCOME_CATEGORY,
        sort: 0
      } as Category;

      const expenseCategory: Category = {
        id: '',
        bgt: savedBudget.id,
        nm: 'Expenses', 
        typ: EXPENSE_CATEGORY,
        sort: 1
      } as Category;

      await budgetTrackerService.saveCategory(incomeCategory);
      await budgetTrackerService.saveCategory(expenseCategory);
      
      const categories = await budgetTrackerService.getCategories(savedBudget.id);
      const savedIncomeCategory = categories.find(c => c.nm === 'Income');
      const savedExpenseCategory = categories.find(c => c.nm === 'Expenses');

      if (!savedIncomeCategory?.id || !savedExpenseCategory?.id) {
        throw new Error('Failed to create categories');
      }

      let itemSort = 0;
      for (const suggestion of items) {
        const schedule: Schedule = {
          amt: suggestion.amount
        };

        if (suggestion.frequency !== 'once') {
          schedule.rep = true;
          
          switch (suggestion.frequency) {
            case 'weekly':
              schedule.weekly = true;
              schedule.evy = 1;
              break;
            case 'biweekly':
              schedule.weekly = true;
              schedule.evy = 2;
              break;
            case 'monthly': {
              schedule.weekly = false;
              schedule.evy = 1;
              const startDay = new Date(suggestion.startDate).getDate();
              schedule.dts = [startDay];
              break;
            }
            case 'yearly': {
              schedule.weekly = false;
              schedule.evy = 12;
              const yearlyDay = new Date(suggestion.startDate).getDate();
              schedule.dts = [yearlyDay];
              break;
            }
          }
          
          schedule.beg = Timestamp.fromDate(new Date(suggestion.startDate));
        } else {
          schedule.on = Timestamp.fromDate(new Date(suggestion.startDate));
        }

        const newItem: Item = {
          id: '',
          bgt: savedBudget.id,
          nm: suggestion.name,
          des: `Bank: ${suggestion.bankStatementName}`,
          act: savedAccount.id,
          cat: suggestion.isIncome ? savedIncomeCategory.id : savedExpenseCategory.id,
          auto: false,
          sort: itemSort++,
          sch: [schedule]
        } as Item;

        await budgetTrackerService.saveItem(newItem);
      }

      history.push(`/tracker/budget/${savedBudget.id}/items`);
    } catch (err) {
      console.error('Error creating budget:', err);
      setError('Failed to create budget. Please try again.');
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <IonPage className="ai-budget-creation-page">
      <AppHeader 
        additionalToolbar={
          <IonToolbar>
            <IonButtons slot="start">
              <IonBackButton defaultHref="/tracker/budgets" />
            </IonButtons>
            <div className="ion-text-center ion-padding-vertical">
              <h3>{method === 'easier' ? 'AI-Assisted Budget' : 'Integrated AI Budget'}</h3>
            </div>
          </IonToolbar>
        }
      />
      <IonContent>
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
          {step === 'import' && method === 'easier' && (
            <TransactionImport
              onTransactionsAnalyzed={handleTransactionsAnalyzed}
              onSkip={handleSkip}
            />
          )}

          {step === 'import' && method === 'easiest' && isPremium && (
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
                  onClick={() => history.push('/tracker/budgets/create')}
                >
                  <IonIcon icon={arrowBack} slot="start" />
                  Back
                </IonButton>
                <IonButton 
                  color="success"
                  onClick={() => history.push('/tracker/budgets')}
                >
                  <IonIcon icon={sparkles} slot="start" />
                  Explore Budgets
                </IonButton>
              </div>
            </div>
          )}

          {step === 'review' && (
            <BudgetItemReview
              suggestions={suggestions}
              onConfirm={createBudgetFromSuggestions}
              onCancel={handleCancel}
            />
          )}
        </div>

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
      </IonContent>
    </IonPage>
  );
};