import { useCallback, useEffect, useState, useRef } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonInput,
  IonButton,
  IonIcon,
  useIonToast,
} from '@ionic/react';
import { lockClosed } from 'ionicons/icons';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { getSupportedCurrencies } from '@/core/utils/IntlUtils';
import FormError from '@/core/components/FormError';
import FieldLabel from '@/core/components/FieldLabel';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import LastOwnerWarningDialog from './LastOwnerWarningDialog';
import MultiOwnerDeleteErrorDialog from './MultiOwnerDeleteErrorDialog';

interface BudgetEditModalProps {
  isOpen: boolean;
  budget?: Budget;
  onClose: () => void;
  onSave: (budget: Budget) => Promise<void>;
}

interface FormData {
  name: string;
  cur: string;
}

interface TouchedFields {
  name: boolean;
  cur: boolean;
}

export const BudgetEditModal: React.FC<BudgetEditModalProps> = ({
  isOpen,
  onClose,
  budget,
  onSave,
}) => {
  const [formData, setFormData] = useState<FormData>({ name: '', cur: 'USD' });
  const [isAddMode, setIsAddMode] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [touched, setTouched] = useState<TouchedFields>({
    name: false,
    cur: false,
  });
  const [presentToast] = useIonToast();
  const { budgetTrackerService } = useApp();
  const { isReadOnly } = useBudgetPermission();
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [isDuplicateName, setIsDuplicateName] = useState(false);
  const isClosingRef = useRef(false);
  const [showLastOwnerWarning, setShowLastOwnerWarning] = useState(false);
  const [showMultiOwnerError, setShowMultiOwnerError] = useState(false);
  const [ownerCount, setOwnerCount] = useState(0);
  const [budgetStats, setBudgetStats] = useState({
    accountCount: 0,
    categoryCount: 0,
    itemCount: 0,
  });

  const clearForm = useCallback(() => {
    setFormData({
      name: budget?.nm ?? '',
      cur: budget?.cur || 'USD',
    });
    setTouched({ name: false, cur: false });
    setIsDuplicateName(false);
  }, [budget?.cur, budget?.nm]);

  useEffect(() => {
    if (isOpen) {
      isClosingRef.current = false;
      const isNew = !budget;
      setIsAddMode(isNew);
      clearForm();
    } else {
      // Modal is closing - reset all validation state to prevent errors from showing
      setTouched({ name: false, cur: false });
      setIsDuplicateName(false);
    }
  }, [budget, clearForm, isOpen]);

  // Subscribe to budgets
  useEffect(() => {
    const subscription = budgetTrackerService.budgets$.subscribe(
      (budgetList) => {
        setBudgets(budgetList || []);
      },
    );
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Check for duplicate name
  useEffect(() => {
    // Skip validation when modal is not open
    if (!isOpen) {
      setIsDuplicateName(false);
      return;
    }

    // Only check for duplicates if the name field has been touched
    if (touched.name && formData.name?.trim()) {
      const duplicate = budgets.some(
        (b) =>
          b.nm.toLowerCase() === formData.name.trim().toLowerCase() &&
          b.id !== budget?.id,
      );
      setIsDuplicateName(duplicate);
    } else {
      setIsDuplicateName(false);
    }
  }, [formData.name, budgets, budget, touched.name, isOpen]);

  const handleSave = async () => {
    setTouched({ name: true, cur: true });

    const isFormValid =
      !!formData.name.trim() &&
      (!!formData.cur || !isAddMode) &&
      !isDuplicateName;

    if (!isFormValid) {
      return;
    }

    try {
      setIsSaving(true);

      const budgetData: Budget = {
        id: budget?.id || '',
        nm: formData.name.trim(),
        cur: formData.cur,
        // Sort is now managed separately on the backend
        sort:
          budget?.sort ?? Math.max(...budgets.map((b) => b.sort ?? 0), 99) + 1,
        upd: new Date().toISOString(),
      };

      await onSave(budgetData);

      // await presentToast({
      //   message: `Budget ${budget ? 'updated' : 'created'} successfully`,
      //   color: 'success',
      //   duration: 2000,
      // });

      handleClose();
    } catch (error) {
      console.error('Error saving budget:', error);
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      await presentToast({
        message: `Error ${budget ? 'updating' : 'creating'} budget: ${errorMessage}`,
        color: 'danger',
        duration: 3000,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteBudget = async () => {
    if (!budget) return;

    try {
      // Check owner count before proceeding
      const count = await budgetTrackerService.getOwnerCount(budget.id);
      setOwnerCount(count);

      if (count > 1) {
        // Multiple owners - show error dialog
        setShowMultiOwnerError(true);
        return;
      }

      // Single owner (last owner) - get budget stats and show warning
      const accounts = await budgetTrackerService.getAccounts(budget.id);
      const categories = await budgetTrackerService.getCategories(budget.id);
      const items = await budgetTrackerService.getItems(budget.id);

      setBudgetStats({
        accountCount: accounts?.length || 0,
        categoryCount: categories?.length || 0,
        itemCount: items?.length || 0,
      });

      setShowLastOwnerWarning(true);
    } catch (error) {
      console.error('Error checking budget ownership:', error);
      await presentToast({
        message: 'Failed to check budget ownership',
        color: 'danger',
        duration: 3000,
      });
    }
  };

  const handleDeleteConfirm = async () => {
    if (!budget) return;

    try {
      await budgetTrackerService.deleteBudget(budget.id);
      setShowLastOwnerWarning(false);
      onClose();
      await presentToast({
        message: 'Budget deleted successfully',
        color: 'success',
        duration: 2000,
      });
    } catch (error) {
      console.error('Error deleting budget:', error);
      await presentToast({
        message: `Error deleting budget: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
    }
  };

  const handleDeleteCancel = () => {
    setShowLastOwnerWarning(false);
  };

  const handleClose = () => {
    isClosingRef.current = true;
    setTouched({ name: false, cur: false });
    setIsDuplicateName(false);
    setIsSaving(false);
    setIsAddMode(true);
    clearForm();
    onClose();
  };

  return (
    <StandardModalLayout
      title={
        isAddMode ? 'Create Budget' : isReadOnly ? 'View Budget' : 'Edit Budget'
      }
      isOpen={isOpen}
      onClose={handleClose}
      onSave={!isReadOnly ? handleSave : undefined}
      saveDisabled={
        isSaving ||
        !formData.name?.trim() ||
        (!formData.cur && isAddMode) ||
        isDuplicateName
      }
    >
      <IonContent>
        <IonList inset={true}>
          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel label="Name" required={!isReadOnly} />
              <IonInput
                className="no-underline"
                value={formData.name}
                onIonInput={(e) => {
                  setFormData((prev) => ({
                    ...prev,
                    name: e.detail.value?.slice(0, 50) ?? '',
                  }));
                  setTouched((prev) => ({ ...prev, name: true }));
                }}
                onIonBlur={() => {
                  // Don't mark as touched on blur
                }}
                maxlength={50}
                placeholder="Enter budget name"
                required
                disabled={isSaving}
                readonly={isReadOnly}
                autofocus={!isReadOnly}
                autocorrect="off"
                autocapitalize="off"
              />

              <FormError
                message={
                  !formData.name.trim()
                    ? 'Required'
                    : isDuplicateName
                      ? `A budget named "${formData.name.trim()}" already exists`
                      : ''
                }
                show={
                  !isClosingRef.current &&
                  isOpen &&
                  touched.name &&
                  (!formData.name.trim() || isDuplicateName)
                }
              />
            </div>
          </IonItem>

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Currency"
                icon={lockClosed}
                info="Due to legal restrictions, Essential Budget is only available to United States residents and supports USD exclusively."
                infoTriggerId="currency-restriction-info"
              />
              <div
                style={{
                  padding: '10px 0',
                  fontSize: '16px',
                  color: 'var(--ion-color-medium)',
                }}
              >
                {
                  getSupportedCurrencies().find((c) => c.code === formData.cur)
                    ?.label
                }{' '}
                ({formData.cur})
              </div>
            </div>
          </IonItem>
        </IonList>

        {/* Delete Button */}
        {!isAddMode && !isReadOnly && (
          <div className="modal-delete-button-container">
            <IonButton
              fill="clear"
              color="danger"
              onClick={handleDeleteBudget}
              disabled={isSaving}
            >
              <IonIcon className="lucide-icon" slot="start" src="/assets/icons/trash.svg" />
              Delete Budget
            </IonButton>
          </div>
        )}
      </IonContent>

      {/* Budget Delete Dialogs */}
      {budget && (
        <>
          <LastOwnerWarningDialog
            isOpen={showLastOwnerWarning}
            onClose={handleDeleteCancel}
            onConfirm={handleDeleteConfirm}
            budget={budget}
            accountCount={budgetStats.accountCount}
            categoryCount={budgetStats.categoryCount}
            itemCount={budgetStats.itemCount}
          />

          <MultiOwnerDeleteErrorDialog
            isOpen={showMultiOwnerError}
            onClose={() => setShowMultiOwnerError(false)}
            budget={budget}
            ownerCount={ownerCount}
          />
        </>
      )}
    </StandardModalLayout>
  );
};
