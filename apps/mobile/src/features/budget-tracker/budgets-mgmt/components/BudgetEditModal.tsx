import { useCallback, useEffect, useState } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonInput,
  IonSelect,
  IonSelectOption,
  useIonToast,
} from '@ionic/react';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { getSupportedCurrencies } from '@/core/utils/IntlUtils';
import FormError from '@/core/components/FormError';
import FieldLabel from '@/core/components/FieldLabel';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';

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

  const clearForm = useCallback(() => {
    setFormData({
      name: budget?.nm ?? '',
      cur: budget?.cur || 'USD',
    });
    setTouched({ name: false, cur: false });
    setIsDuplicateName(false);
  }, [budget?.cur, budget?.nm]);

  useEffect(() => {
    const isNew = !budget;
    setIsAddMode(isNew);
    clearForm();
  }, [budget, clearForm]);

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
    // Only check for duplicates if the modal is open and the name field has been touched
    if (isOpen && touched.name && formData.name?.trim()) {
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
        usr: '',
        id: budget?.id || '',
        nm: formData.name.trim(),
        cur: formData.cur,
        // Sort is now managed separately on the backend
        sort: budget?.sort ?? Math.max(...budgets.map(b => b.sort ?? 0), 99) + 1,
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

  const handleClose = () => {
    setIsSaving(false);
    setIsAddMode(true);
    clearForm();
    onClose();
  };

  return (
    <StandardModalLayout
      title={isAddMode ? 'Create Budget' : isReadOnly ? 'View Budget' : 'Edit Budget'}
      isOpen={isOpen}
      onSave={isReadOnly ? undefined : handleSave}
      onClose={handleClose}
      saveButtonText="Save"
      isSaving={isSaving}
      isValid={
        !!formData.name?.trim() &&
        (!!formData.cur || !isAddMode) &&
        !isDuplicateName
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
                onIonBlur={() =>
                  setTouched((prev) => ({
                    ...prev,
                    name: true,
                  }))
                }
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
                  touched.name && (!formData.name.trim() || isDuplicateName)
                }
              />
            </div>
          </IonItem>

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel label="Currency" required={!isReadOnly && isAddMode} />
              {isAddMode ? (
                isReadOnly ? (
                  <div style={{ padding: '10px 0', fontSize: '16px' }}>
                    {getSupportedCurrencies().find((c) => c.code === formData.cur)?.label} ({formData.cur})
                  </div>
                ) : (
                  <>
                    <IonSelect
                      interface="popover"
                      value={formData.cur}
                      onIonChange={(e) => {
                        setFormData((prev) => ({
                          ...prev,
                          cur: e.detail.value ?? '',
                        }));
                      }}
                      placeholder="Select currency"
                      disabled={isSaving}
                      required
                    >
                      {getSupportedCurrencies().map(({ code, label }) => (
                        <IonSelectOption key={code} value={code}>
                          {label} ({code})
                        </IonSelectOption>
                      ))}
                    </IonSelect>
                    <FormError
                      message="Required"
                      show={touched.cur && !formData.cur.trim()}
                    />
                  </>
                )
              ) : (
                <div style={{ padding: '10px 0', fontSize: '16px' }}>
                  {formData.cur}
                </div>
              )}
            </div>
          </IonItem>
        </IonList>
      </IonContent>
    </StandardModalLayout>
  );
};
