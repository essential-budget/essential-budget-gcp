import React, { useState } from 'react';
import {
  IonPage,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonButtons,
  IonBackButton,
  IonLoading,
  IonToast
} from '@ionic/react';
import { useHistory } from 'react-router-dom';
import { TransactionImport } from '../components/TransactionImport';
import { BudgetItemReview } from '../components/BudgetItemReview';
import type { SuggestedBudgetItem } from '../../services/TransactionAnalysisService';
import type { Budget, Item, Schedule, Account, Category } from '../../types';
import { INCOME_CATEGORY, EXPENSE_CATEGORY } from '../../types';
import { BudgetRepository } from '../repositories/BudgetRepository';
import { ItemRepository } from '../../items-mgmt/repositories/ItemRepository';
import { AccountRepository } from '../../accounts-mgmt/repositories/AccountRepository';
import { CategoryRepository } from '../../categories-mgmt/repositories/CategoryRepository';
import { Timestamp } from 'firebase/firestore';
import { useAuth } from '@/core/contexts/auth';

export const AIBudgetCreation: React.FC = () => {
  const history = useHistory();
  const { user } = useAuth();
  const [step, setStep] = useState<'import' | 'review'>('import');
  const [suggestions, setSuggestions] = useState<SuggestedBudgetItem[]>([]);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState('');

  const handleTransactionsAnalyzed = (items: SuggestedBudgetItem[]) => {
    setSuggestions(items);
    setStep('review');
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
      const budgetRepo = new BudgetRepository();
      const itemRepo = new ItemRepository();
      const accountRepo = new AccountRepository();
      const categoryRepo = new CategoryRepository();

      const budgetName = `Budget ${new Date().toLocaleDateString()}`;
      const newBudget: Partial<Budget> = {
        usr: user.uid,
        nm: budgetName,
        cur: 'USD',
        sort: 0,
        x: false
      };

      const savedBudget = await budgetRepo.save(newBudget);
      if (!savedBudget?.id) {
        throw new Error('Failed to create budget');
      }

      const defaultAccount: Partial<Account> = {
        bgt: savedBudget.id,
        nm: 'Main Account',
        des: 'Default checking account',
        bal: 0,
        sort: 0,
        x: false
      };

      const savedAccount = await accountRepo.save(defaultAccount);
      if (!savedAccount?.id) {
        throw new Error('Failed to create account');
      }

      const incomeCategory: Partial<Category> = {
        bgt: savedBudget.id,
        nm: 'Income',
        typ: INCOME_CATEGORY,
        sort: 0,
        x: false
      };

      const expenseCategory: Partial<Category> = {
        bgt: savedBudget.id,
        nm: 'Expenses', 
        typ: EXPENSE_CATEGORY,
        sort: 1,
        x: false
      };

      const savedIncomeCategory = await categoryRepo.save(incomeCategory);
      const savedExpenseCategory = await categoryRepo.save(expenseCategory);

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

        const newItem: Partial<Item> = {
          bgt: savedBudget.id,
          nm: suggestion.name,
          des: `Bank: ${suggestion.bankStatementName}`,
          act: savedAccount.id,
          cat: suggestion.isIncome ? savedIncomeCategory.id : savedExpenseCategory.id,
          auto: false,
          sort: itemSort++,
          sch: [schedule]
        };

        await itemRepo.save(newItem);
      }

      history.push(`/tracker/budgets/${savedBudget.id}`);
    } catch (err) {
      console.error('Error creating budget:', err);
      setError('Failed to create budget. Please try again.');
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/tracker/budgets" />
          </IonButtons>
          <IonTitle>Create Budget with AI</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        {step === 'import' && (
          <TransactionImport
            onTransactionsAnalyzed={handleTransactionsAnalyzed}
            onSkip={handleSkip}
          />
        )}

        {step === 'review' && (
          <BudgetItemReview
            suggestions={suggestions}
            onConfirm={createBudgetFromSuggestions}
            onCancel={handleCancel}
          />
        )}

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