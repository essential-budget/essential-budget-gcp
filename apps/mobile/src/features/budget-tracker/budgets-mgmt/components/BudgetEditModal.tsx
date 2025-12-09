import { useEffect, useState, useCallback, useRef } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonInput,
  IonButton,
  IonIcon,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  useIonToast,
} from '@ionic/react';
import { lockClosed, colorPaletteOutline, imagesOutline } from 'ionicons/icons';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import type { ThemeListItem, ThemeData, IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { getSupportedCurrencies } from '@/core/utils/IntlUtils';
import FormError from '@/core/components/FormError';
import FieldLabel from '@/core/components/FieldLabel';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { useTheme } from '@/core/contexts/ThemeContext';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import LastOwnerWarningDialog from './LastOwnerWarningDialog';
import MultiOwnerDeleteErrorDialog from './MultiOwnerDeleteErrorDialog';
import { useBudgetForm } from '../hooks/useBudgetForm';

interface BudgetEditModalProps {
  isOpen: boolean;
  budget?: Budget;
  onClose: () => void;
  onSave: (budget: Budget) => Promise<void>;
}

export const BudgetEditModal: React.FC<BudgetEditModalProps> = ({
  isOpen,
  onClose,
  budget,
  onSave,
}) => {
  const [isSaving, setIsSaving] = useState(false);
  const [presentToast] = useIonToast();
  const { budgetTrackerService } = useApp();
  const { isReadOnly } = useBudgetPermission();
  const { applyCustomTheme, clearCustomTheme, customTheme } = useTheme();

  // Theme state
  const [themes, setThemes] = useState<ThemeListItem[]>([]);
  const [themesLoading, setThemesLoading] = useState(false);
  const originalThemeRef = useRef<{ id: string | null; data: ThemeData | null } | null>(null);
  const themeApiRef = useRef(ThemeApiService.getInstance());

  // Icon Set state
  const [iconSets, setIconSets] = useState<IconSetListItem[]>([]);
  const [iconSetsLoading, setIconSetsLoading] = useState(false);
  const iconSetApiRef = useRef(IconSetApiService.getInstance());

  // Subscribe to budgets
  const [budgets, setBudgets] = useState<Budget[]>([]);
  useEffect(() => {
    const subscription = budgetTrackerService.budgets$.subscribe((budgetList) => {
      setBudgets(budgetList || []);
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Use the form hook for state management
  const {
    formData,
    touched,
    isClosingRef,
    isAddMode,
    isDuplicateName,
    isFormValid,
    setFormData,
    markTouched,
    markAllTouched,
    markAsClosing,
    resetTouched,
    clearForm,
  } = useBudgetForm({
    budget,
    budgets,
    isOpen,
  });

  // Dialog states
  const [showLastOwnerWarning, setShowLastOwnerWarning] = useState(false);
  const [showMultiOwnerError, setShowMultiOwnerError] = useState(false);
  const [ownerCount, setOwnerCount] = useState(0);
  const [budgetStats, setBudgetStats] = useState({
    accountCount: 0,
    categoryCount: 0,
    itemCount: 0,
  });

  // Load themes, icon sets, and store original theme when modal opens
  const hasStoredOriginalTheme = useRef(false);
  useEffect(() => {
    if (isOpen) {
      setIsSaving(false);
      // Store current theme state for restoration on cancel (only on first open)
      if (!hasStoredOriginalTheme.current) {
        originalThemeRef.current = {
          id: customTheme.themeId,
          data: customTheme.themeData,
        };
        hasStoredOriginalTheme.current = true;
      }
      // Load themes list
      setThemesLoading(true);
      themeApiRef.current
        .list()
        .then((response) => {
          setThemes(response.themes);
        })
        .catch((err) => {
          console.error('Failed to load themes:', err);
        })
        .finally(() => {
          setThemesLoading(false);
        });
      // Load icon sets list
      setIconSetsLoading(true);
      iconSetApiRef.current
        .list()
        .then((response) => {
          setIconSets(response.iconSets);
        })
        .catch((err) => {
          console.error('Failed to load icon sets:', err);
        })
        .finally(() => {
          setIconSetsLoading(false);
        });
    } else {
      // Reset the flag when modal closes
      hasStoredOriginalTheme.current = false;
    }
  }, [isOpen, customTheme.themeId, customTheme.themeData]);

  // Theme selection handler with live preview
  const handleSelectTheme = useCallback(
    async (themeId: string | null) => {
      setFormData((prev) => ({
        ...prev,
        thmId: themeId,
      }));
      markTouched('thmId');

      // Apply theme preview
      if (themeId) {
        try {
          const response = await themeApiRef.current.get(themeId);
          applyCustomTheme(themeId, response.theme.data);
        } catch (err) {
          console.error('Failed to load theme for preview:', err);
        }
      } else {
        // Clear to default theme
        clearCustomTheme();
      }
    },
    [setFormData, markTouched, applyCustomTheme, clearCustomTheme],
  );

  // Icon Set selection handler
  const handleSelectIconSet = useCallback(
    (iconSetId: string | null) => {
      setFormData((prev) => ({
        ...prev,
        icnSetId: iconSetId,
      }));
      markTouched('icnSetId');
    },
    [setFormData, markTouched],
  );

  const handleSave = async () => {
    markAllTouched();

    if (!isFormValid) {
      return;
    }

    try {
      setIsSaving(true);

      const budgetData: Budget = {
        id: budget?.id || '',
        nm: formData.name.trim(),
        cur: formData.cur,
        sort: budget?.sort ?? Math.max(...budgets.map((b) => b.sort ?? 0), 99) + 1,
        upd: new Date().toISOString(),
        // Include theme and icon set even if null (null means "use default")
        thmId: formData.thmId ?? undefined,
        icnSetId: formData.icnSetId ?? undefined,
      };

      markAsClosing();
      // Close without restoring theme (user saved, so keep the new theme)
      resetTouched();
      setIsSaving(false);
      clearForm();
      onClose();

      setTimeout(() => {
        onSave(budgetData).catch((error) => {
          console.error('Background save budget failed:', error);
        });
      }, 50);
    } catch (error) {
      console.error('Error preparing save budget:', error);
      setIsSaving(false);
    }
  };

  const handleDeleteBudget = async () => {
    if (!budget) return;

    try {
      const count = await budgetTrackerService.getOwnerCount(budget.id);
      setOwnerCount(count);

      if (count > 1) {
        setShowMultiOwnerError(true);
        return;
      }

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
      setShowLastOwnerWarning(false);
      markAsClosing();
      onClose();

      setTimeout(() => {
        budgetTrackerService
          .deleteBudget(budget.id)
          .then(() => {
            presentToast({
              message: 'Budget deleted successfully',
              color: 'success',
              duration: 2000,
            });
          })
          .catch((error) => {
            console.error('Background delete budget failed:', error);
          });
      }, 50);
    } catch (error) {
      console.error('Error preparing delete budget:', error);
    }
  };

  const handleDeleteCancel = () => {
    setShowLastOwnerWarning(false);
  };

  const handleClose = () => {
    markAsClosing();
    resetTouched();
    setIsSaving(false);
    clearForm();
    // Restore original theme if user cancels
    if (originalThemeRef.current) {
      applyCustomTheme(originalThemeRef.current.id, originalThemeRef.current.data);
    }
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
      saveDisabled={isSaving || !isFormValid}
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
                  markTouched('name');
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

        {/* Theme and Icon Set Selection */}
        {!isReadOnly && (
          <IonList inset={true}>
            <IonItem>
              <div style={{ width: '100%' }}>
                <FieldLabel label="Theme" icon={colorPaletteOutline} />
                {themesLoading ? (
                  <div style={{ padding: '10px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <IonSpinner name="crescent" style={{ width: '20px', height: '20px' }} />
                    <span style={{ color: 'var(--ion-color-medium)' }}>Loading themes...</span>
                  </div>
                ) : (
                  <IonSelect
                    value={formData.thmId || 'default'}
                    onIonChange={(e) => {
                      const value = e.detail.value;
                      handleSelectTheme(value === 'default' ? null : value);
                    }}
                    interface="popover"
                    placeholder="Select a theme"
                    disabled={isSaving}
                  >
                    <IonSelectOption value="default">Default Theme</IonSelectOption>
                    {themes.map((theme) => (
                      <IonSelectOption key={theme.id} value={theme.id}>
                        {theme.nm}
                      </IonSelectOption>
                    ))}
                  </IonSelect>
                )}
              </div>
            </IonItem>

            <IonItem>
              <div style={{ width: '100%' }}>
                <FieldLabel label="Icon Set" icon={imagesOutline} />
                {iconSetsLoading ? (
                  <div style={{ padding: '10px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <IonSpinner name="crescent" style={{ width: '20px', height: '20px' }} />
                    <span style={{ color: 'var(--ion-color-medium)' }}>Loading icon sets...</span>
                  </div>
                ) : (
                  <IonSelect
                    value={formData.icnSetId || 'default'}
                    onIonChange={(e) => {
                      const value = e.detail.value;
                      handleSelectIconSet(value === 'default' ? null : value);
                    }}
                    interface="popover"
                    placeholder="Select an icon set"
                    disabled={isSaving}
                  >
                    <IonSelectOption value="default">Default Icons</IonSelectOption>
                    {iconSets.map((iconSet) => (
                      <IonSelectOption key={iconSet.id} value={iconSet.id}>
                        {iconSet.nm}
                      </IonSelectOption>
                    ))}
                  </IonSelect>
                )}
              </div>
            </IonItem>
          </IonList>
        )}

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
            ownerCount={ownerCount}
          />
        </>
      )}
    </StandardModalLayout>
  );
};
