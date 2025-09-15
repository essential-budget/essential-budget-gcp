import React, { useState } from 'react';
import {
  IonPage,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonButtons,
  IonBackButton,
  IonItem,
  IonLabel,
  IonInput,
  IonButton,
  IonList,
  IonIcon,
  IonModal,
  IonSelect,
  IonSelectOption,
  IonToggle,
  IonDatetime,
  IonToast
} from '@ionic/react';
import { add, create, trash } from 'ionicons/icons';
import { useHistory } from 'react-router-dom';
import { Timestamp } from 'firebase/firestore';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { Budget, Item, Schedule, Account, Category } from '../../types';
import { INCOME_CATEGORY, EXPENSE_CATEGORY } from '../../types';
import { ROUTES } from '@/core/features/app/Routes';

interface BudgetItem {
  name: string;
  amount: number;
  frequency: 'once' | 'weekly' | 'biweekly' | 'monthly' | 'yearly';
  isIncome: boolean;
  startDate: string;
}

const ManualBudgetCreator: React.FC = () => {
  const [budgetName, setBudgetName] = useState('');
  const [budgetItems, setBudgetItems] = useState<BudgetItem[]>([]);
  const [showItemModal, setShowItemModal] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [currentItem, setCurrentItem] = useState<BudgetItem>({
    name: '',
    amount: 0,
    frequency: 'monthly',
    isIncome: false,
    startDate: new Date().toISOString()
  });
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState('');
  const history = useHistory();
  const { user } = useAuth();
  const { budgetTrackerService } = useApp();

  const handleAddItem = () => {
    setCurrentItem({
      name: '',
      amount: 0,
      frequency: 'monthly',
      isIncome: false,
      startDate: new Date().toISOString()
    });
    setEditingIndex(null);
    setShowItemModal(true);
  };

  const handleEditItem = (index: number) => {
    setCurrentItem(budgetItems[index]);
    setEditingIndex(index);
    setShowItemModal(true);
  };

  const handleSaveItem = () => {
    if (!currentItem.name.trim() || currentItem.amount <= 0) {
      setError('Please provide a valid name and amount');
      return;
    }

    if (editingIndex !== null) {
      const updated = [...budgetItems];
      updated[editingIndex] = currentItem;
      setBudgetItems(updated);
    } else {
      setBudgetItems([...budgetItems, currentItem]);
    }

    setShowItemModal(false);
    setCurrentItem({
      name: '',
      amount: 0,
      frequency: 'monthly',
      isIncome: false,
      startDate: new Date().toISOString()
    });
  };

  const handleRemoveItem = (index: number) => {
    setBudgetItems(budgetItems.filter((_, i) => i !== index));
  };

  const createBudget = async () => {
    if (!budgetName.trim()) {
      setError('Please provide a budget name');
      return;
    }

    if (budgetItems.length === 0) {
      setError('Please add at least one budget item');
      return;
    }

    if (!user?.uid) {
      setError('User not authenticated');
      return;
    }

    setIsCreating(true);
    
    try {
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
      for (const item of budgetItems) {
        const schedule: Schedule = {
          amt: item.amount
        };

        if (item.frequency !== 'once') {
          schedule.rep = true;
          
          switch (item.frequency) {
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
              const startDay = new Date(item.startDate).getDate();
              schedule.dts = [startDay];
              break;
            }
            case 'yearly': {
              schedule.weekly = false;
              schedule.evy = 12;
              const yearlyDay = new Date(item.startDate).getDate();
              schedule.dts = [yearlyDay];
              break;
            }
          }
          
          schedule.beg = Timestamp.fromDate(new Date(item.startDate));
        } else {
          schedule.on = Timestamp.fromDate(new Date(item.startDate));
        }

        const newItem: Item = {
          id: '',
          bgt: savedBudget.id,
          nm: item.name,
          des: 'Manually added item',
          act: savedAccount.id,
          cat: item.isIncome ? savedIncomeCategory.id : savedExpenseCategory.id,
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

  const getTotalIncome = () => {
    return budgetItems
      .filter(item => item.isIncome)
      .reduce((sum, item) => sum + item.amount, 0);
  };

  const getTotalExpenses = () => {
    return budgetItems
      .filter(item => !item.isIncome)
      .reduce((sum, item) => sum + item.amount, 0);
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref={ROUTES.BUDGET_TRACKER_BUDGETS} />
          </IonButtons>
          <IonTitle>Manual Budget Creation</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <div className="manual-budget-creator">
          <div className="creator-header">
            <h2>Create Your Budget Manually</h2>
            <p>Add income and expenses one by one for complete control</p>
          </div>

          <IonItem>
            <IonLabel position="floating">Budget Name</IonLabel>
            <IonInput
              value={budgetName}
              onIonChange={e => setBudgetName(e.detail.value!)}
              placeholder="e.g., Monthly Budget 2025"
            />
          </IonItem>

          <div className="items-section">
            <div className="section-header">
              <h3>Budget Items ({budgetItems.length})</h3>
              <IonButton fill="clear" onClick={handleAddItem}>
                <IonIcon icon={add} slot="start" />
                Add Item
              </IonButton>
            </div>

            {budgetItems.length === 0 ? (
              <div className="empty-state ion-text-center ion-padding">
                <IonIcon icon={create} size="large" color="medium" />
                <p>No items added yet</p>
                <IonButton onClick={handleAddItem}>
                  Add Your First Item
                </IonButton>
              </div>
            ) : (
              <>
                <IonList>
                  {budgetItems.map((item, index) => (
                    <IonItem key={index} button onClick={() => handleEditItem(index)}>
                      <IonLabel>
                        <h3>{item.name}</h3>
                        <p>
                          ${item.amount.toFixed(2)} - {item.frequency}
                          {item.isIncome && ' (Income)'}
                        </p>
                      </IonLabel>
                      <IonButton
                        fill="clear"
                        slot="end"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveItem(index);
                        }}
                      >
                        <IonIcon icon={trash} color="danger" />
                      </IonButton>
                    </IonItem>
                  ))}
                </IonList>

                <div className="budget-summary ion-padding">
                  <p>Total Income: <strong>${getTotalIncome().toFixed(2)}</strong></p>
                  <p>Total Expenses: <strong>${getTotalExpenses().toFixed(2)}</strong></p>
                  <p>Net: <strong>${(getTotalIncome() - getTotalExpenses()).toFixed(2)}</strong></p>
                </div>
              </>
            )}
          </div>

          <div className="creator-actions ion-padding">
            <IonButton
              expand="block"
              onClick={createBudget}
              disabled={!budgetName.trim() || budgetItems.length === 0 || isCreating}
            >
              {isCreating ? 'Creating...' : `Create Budget (${budgetItems.length} items)`}
            </IonButton>
          </div>
        </div>

        <IonModal isOpen={showItemModal} onDidDismiss={() => setShowItemModal(false)}>
          <IonHeader>
            <IonToolbar>
              <IonTitle>{editingIndex !== null ? 'Edit' : 'Add'} Budget Item</IonTitle>
              <IonButtons slot="end">
                <IonButton onClick={() => setShowItemModal(false)}>Cancel</IonButton>
              </IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent className="ion-padding">
            <IonItem>
              <IonLabel position="floating">Item Name</IonLabel>
              <IonInput
                value={currentItem.name}
                onIonChange={e => setCurrentItem({...currentItem, name: e.detail.value!})}
                placeholder="e.g., Salary, Rent, Groceries"
              />
            </IonItem>

            <IonItem>
              <IonLabel position="floating">Amount</IonLabel>
              <IonInput
                type="number"
                value={currentItem.amount}
                onIonChange={e => setCurrentItem({...currentItem, amount: parseFloat(e.detail.value!) || 0})}
                placeholder="0.00"
              />
            </IonItem>

            <IonItem>
              <IonLabel>Frequency</IonLabel>
              <IonSelect
                value={currentItem.frequency}
                onIonChange={e => setCurrentItem({...currentItem, frequency: e.detail.value})}
              >
                <IonSelectOption value="once">One Time</IonSelectOption>
                <IonSelectOption value="weekly">Weekly</IonSelectOption>
                <IonSelectOption value="biweekly">Bi-Weekly</IonSelectOption>
                <IonSelectOption value="monthly">Monthly</IonSelectOption>
                <IonSelectOption value="yearly">Yearly</IonSelectOption>
              </IonSelect>
            </IonItem>

            <IonItem>
              <IonLabel>Is Income?</IonLabel>
              <IonToggle
                checked={currentItem.isIncome}
                onIonChange={e => setCurrentItem({...currentItem, isIncome: e.detail.checked})}
              />
            </IonItem>

            <IonItem>
              <IonLabel>Start Date</IonLabel>
              <IonDatetime
                value={currentItem.startDate}
                onIonChange={e => setCurrentItem({...currentItem, startDate: e.detail.value as string})}
                presentation="date"
              />
            </IonItem>

            <IonButton expand="block" onClick={handleSaveItem} className="ion-margin-top">
              {editingIndex !== null ? 'Update' : 'Add'} Item
            </IonButton>
          </IonContent>
        </IonModal>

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

export default ManualBudgetCreator;