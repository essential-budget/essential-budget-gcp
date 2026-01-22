import { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES } from '@/core/features/app/Routes';
import {
  IonContent,
  IonItem,
  IonInput,
  IonButton,
  IonNote,
  IonLabel,
  useIonAlert,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import {
  chevronForwardOutline,
  colorPaletteOutline,
  imagesOutline,
  globeOutline,
  lockClosedOutline,
  peopleOutline,
  exitOutline,
  openOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import type { ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FormError from '@/core/components/FormError';
import FieldLabel from '@/core/components/FieldLabel';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useCurrentUserProfile } from '@/core/features/user-account/hooks/useCurrentUserProfile';
import { ProfileEditModal } from '@/core/features/user-account/components/ProfileEditModal';
import { useTheme } from '@/core/contexts/ThemeContext';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { ThemePickerModal } from '@/features/theming/components/ThemePickerModal';
import { IconSetPickerModal } from '@/features/theming/components/IconSetPickerModal';
import LastOwnerWarningDialog from './LastOwnerWarningDialog';
import MultiOwnerDeleteErrorDialog from './MultiOwnerDeleteErrorDialog';
import { BudgetSharingSection } from './BudgetSharingSection';
import { useBudgetForm } from '../hooks/useBudgetForm';
import './BudgetEditModal.scss';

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
  const { present: presentToast } = useAppToast();
  const [presentAlert] = useIonAlert();
  const { budgetTrackerService, settings, canAccessPremiumFeatures } = useApp();
  const { navigate } = useNavigation();

  // Derive permission from the budget prop, not the global state
  // This ensures correct behavior when editing a budget that isn't currently selected
  // Treat undefined perm as owner (newly created budgets may not have perm set yet)
  const isOwner = !budget || !budget.perm || budget.perm === 'owner';
  // Only owners can edit the budget itself (name, theme, icon set)
  // Users with 'edit' permission can only edit budget content (accounts, categories, items)
  const isReadOnly = !isOwner;
  const { applyCustomTheme, clearCustomTheme, customTheme } = useTheme();
  const {
    hasUsername,
    profile: userProfile,
    updateProfile: updateUserProfile,
  } = useCurrentUserProfile();
  const [isProfileEditOpen, setIsProfileEditOpen] = useState(false);

  // Theme state
  const originalThemeRef = useRef<{
    id: string | null;
    data: ThemeData | null;
  } | null>(null);
  const themeApiRef = useRef(ThemeApiService.getInstance());
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [selectedThemeName, setSelectedThemeName] = useState<string | null>(
    null,
  );

  // Icon Set state
  const [iconSetPickerOpen, setIconSetPickerOpen] = useState(false);
  const [selectedIconSetName, setSelectedIconSetName] = useState<string | null>(
    null,
  );

  // Current user ID for sharing section
  const currentUserId = settings?.id;

  // Subscribe to budgets
  const [budgets, setBudgets] = useState<Budget[]>([]);
  useEffect(() => {
    const subscription = budgetTrackerService.budgets$.subscribe(
      (budgetList) => {
        setBudgets(budgetList || []);
      },
    );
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
    isDirty,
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
  const [isDeleting, setIsDeleting] = useState(false);

  // Sharing visibility state (for modal title)
  // Access type: 1=Private, 2=Shared, 3=Public
  const isPublic = budget?.acc === ACCESS_TYPE.PUBLIC;
  const isShared = budget?.acc === ACCESS_TYPE.SHARED;

  // Store original theme when modal opens, reset picker state
  const hasStoredOriginalTheme = useRef(false);
  const prevIsOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = isOpen && !prevIsOpenRef.current;
    prevIsOpenRef.current = isOpen;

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
      // Reset picker states and clear selected names only when modal first opens
      // (not when theme preview changes, which also triggers this effect)
      if (justOpened) {
        setThemePickerOpen(false);
        setIconSetPickerOpen(false);
        setSelectedThemeName(null);
        setSelectedIconSetName(null);
      }
    } else {
      // Reset the flag when modal closes
      hasStoredOriginalTheme.current = false;
    }
  }, [isOpen, customTheme.themeId, customTheme.themeData]);

  // Initialize theme and icon set names from budget payload when modal opens
  // Names are included in budget data via JOIN, but fetch if missing (e.g., older budgets)
  useEffect(() => {
    if (!isOpen || !budget) return;

    // Use theme name from budget payload, or fetch if ID exists but name missing
    if (budget.thmId && !selectedThemeName) {
      if (budget.thmNm) {
        setSelectedThemeName(budget.thmNm);
      } else {
        // Fetch theme name if not in payload
        themeApiRef.current
          .get(budget.thmId)
          .then((response) => setSelectedThemeName(response.theme.nm))
          .catch(() => setSelectedThemeName('Custom'));
      }
    }

    // Use icon set name from budget payload, or fetch if ID exists but name missing
    if (budget.icnSetId && !selectedIconSetName) {
      if (budget.icnSetNm) {
        setSelectedIconSetName(budget.icnSetNm);
      } else {
        // Fetch icon set name if not in payload
        import('@/services/api/entities/IconSetApiService')
          .then(({ IconSetApiService }) =>
            IconSetApiService.getInstance().get(budget.icnSetId!),
          )
          .then((response) => setSelectedIconSetName(response.iconSet.nm))
          .catch(() => setSelectedIconSetName('Custom'));
      }
    }
  }, [isOpen, budget, selectedThemeName, selectedIconSetName]);

  // Theme selection handler with live preview
  const handleSelectTheme = useCallback(
    async (themeId: string | null, themeName: string | null) => {
      setFormData((prev) => ({
        ...prev,
        thmId: themeId,
      }));
      setSelectedThemeName(themeName);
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
    (iconSetId: string | null, iconSetName: string | null) => {
      setFormData((prev) => ({
        ...prev,
        icnSetId: iconSetId,
      }));
      setSelectedIconSetName(iconSetName);
      markTouched('icnSetId');
    },
    [setFormData, markTouched],
  );

  const handleSave = async () => {
    markAllTouched();

    if (!isFormValid) {
      return;
    }

    setIsSaving(true);
    try {
      const budgetData: Budget = {
        id: budget?.id || '',
        nm: formData.name.trim(),
        cur: formData.cur,
        sort:
          budget?.sort ?? Math.max(...budgets.map((b) => b.sort ?? 0), 99) + 1,
        upd: new Date().toISOString(),
        // Include theme and icon set - null means "use default" and must be passed through
        // to clear the theme/icon set in the database
        thmId: formData.thmId,
        icnSetId: formData.icnSetId,
      };

      markAsClosing();
      await onSave(budgetData);
      // Parent (BudgetsPage.handleEditModalSave) closes modal on success
    } finally {
      setIsSaving(false);
    }
    // Errors propagate to StandardModalLayout for automatic toast display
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

    setIsDeleting(true);
    try {
      const budgetName = budget.nm;
      await budgetTrackerService.deleteBudget(budget.id);
      setShowLastOwnerWarning(false);
      await presentToast({
        message: `Budget "${budgetName}" deleted`,
        color: 'success',
        duration: 2000,
      });
      markAsClosing();
      onClose();
    } catch (error) {
      console.error('Error deleting budget:', error);
      await presentToast({
        message: 'Failed to delete budget. Please try again.',
        color: 'danger',
        duration: 3000,
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDeleteCancel = () => {
    setShowLastOwnerWarning(false);
  };

  // Confirm discard changes before closing
  const confirmDiscard = useCallback(async (): Promise<boolean> => {
    if (!isDirty) return true;

    return new Promise((resolve) => {
      presentAlert({
        header: 'Discard Changes?',
        message:
          'You have unsaved changes. Are you sure you want to discard them?',
        buttons: [
          { text: 'Cancel', role: 'cancel', handler: () => resolve(false) },
          {
            text: 'Discard',
            role: 'destructive',
            handler: () => resolve(true),
          },
        ],
      });
    });
  }, [isDirty, presentAlert]);

  const handleClose = () => {
    markAsClosing();
    resetTouched();
    setIsSaving(false);
    clearForm();
    // Restore original theme if user cancels
    if (originalThemeRef.current) {
      applyCustomTheme(
        originalThemeRef.current.id,
        originalThemeRef.current.data,
      );
    }
    onClose();
  };

  // Handle leaving a public budget
  const handleLeavePublicBudget = () => {
    if (!budget?.id) return;

    presentAlert({
      header: 'Leave Budget',
      message: `Are you sure you want to remove "${budget.nm}" from your list?`,
      buttons: [
        {
          text: 'Cancel',
          role: 'cancel',
        },
        {
          text: 'Leave',
          role: 'destructive',
          handler: async () => {
            try {
              await budgetTrackerService.removePublicBudget(budget.id);
              presentToast({
                message: 'Budget removed from your list',
                duration: 2000,
                color: 'success',
              });
              handleClose();
            } catch (err: any) {
              console.error('Failed to leave public budget:', err);
              presentToast({
                message: err?.message || 'Failed to leave budget',
                duration: 3000,
                color: 'danger',
              });
            }
          },
        },
      ],
    });
  };

  // Determine the modal title based on sharing status
  const getModalTitle = () => {
    if (isAddMode) return 'Create Budget';

    const action = isReadOnly ? 'View' : 'Edit';

    // Public budgets - globe icon
    if (isPublic) {
      return (
        <span className="modal-title-with-icon">
          <Icon ionIcon={globeOutline} color="var(--ion-color-primary)" />
          <span className="modal-title-text">{action} Public Budget</span>
        </span>
      );
    }

    // Shared budgets - people icon
    // For owners: use isShared state (sharing is enabled)
    // For non-owners: if they can see it and it's not public, it's shared with them
    const isBudgetShared = isOwner ? isShared : true;
    if (isBudgetShared) {
      return (
        <span className="modal-title-with-icon">
          <Icon ionIcon={peopleOutline} color="var(--ion-color-primary)" />
          <span className="modal-title-text">{action} Shared Budget</span>
        </span>
      );
    }

    // Private budgets - lock icon
    return (
      <span className="modal-title-with-icon">
        <Icon ionIcon={lockClosedOutline} color="var(--ion-color-medium)" />
        <span className="modal-title-text">{action} Private Budget</span>
      </span>
    );
  };

  return (
    <StandardModalLayout
      title={getModalTitle()}
      isOpen={isOpen}
      onClose={handleClose}
      onSave={!isReadOnly ? handleSave : undefined}
      saveDisabled={isSaving || !isFormValid}
      canDismiss={confirmDiscard}
    >
      <IonContent className="budget-edit-modal-content">
        {/* Open Budget - only shown when editing */}
        {!isAddMode && budget && (
          <IonItem
            button
            detail={false}
            lines="none"
            style={{ marginTop: '8px', marginBottom: '8px' }}
            onClick={() => {
              markAsClosing();
              onClose();
              navigate(
                ROUTES.BUDGET_TRACKER_ACCOUNTS.replace(':budgetId', budget.id),
              );
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <IonLabel>Open Budget</IonLabel>
              <Icon ionIcon={openOutline} color="var(--ion-color-primary)" />
            </div>
          </IonItem>
        )}

        <IonItem lines="inset">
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

        {/* Theme and Icon Set Selection */}
        {!isReadOnly && (
          <>
            <IonItem
              lines="inset"
              button
              detail={false}
              onClick={() => setThemePickerOpen(true)}
              disabled={isSaving}
            >
              <div
                style={{
                  height: '5em',
                  width: '100%',
                  display: 'flex',
                  gap: '16px',
                  alignItems: 'center',
                }}
              >
                <Icon
                  ionIcon={colorPaletteOutline}
                  color="var(--ion-color-primary)"
                />
                <IonLabel style={{ flex: 1 }}>Theme</IonLabel>
                <IonNote
                  slot="end"
                  style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  {selectedThemeName || (formData.thmId ? 'Custom' : 'Default')}
                  <Icon ionIcon={chevronForwardOutline} />
                </IonNote>
              </div>
            </IonItem>

            <IonItem
              lines="none"
              button
              detail={false}
              onClick={() => setIconSetPickerOpen(true)}
              disabled={isSaving}
            >
              <div
                style={{
                  height: '5em',
                  width: '100%',
                  display: 'flex',
                  gap: '16px',
                  alignItems: 'center',
                }}
              >
                <Icon
                  ionIcon={imagesOutline}
                  slot="start"
                  color="var(--ion-color-primary)"
                />
                <IonLabel style={{ flex: 1 }}>Icon Set</IonLabel>
                <IonNote
                  slot="end"
                  style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  {selectedIconSetName ||
                    (formData.icnSetId ? 'Custom' : 'Default')}
                  <Icon ionIcon={chevronForwardOutline} />
                </IonNote>
              </div>
            </IonItem>
          </>
        )}

        {/* Sharing Section - Premium upgrade prompt for non-premium owners */}

        {!isAddMode && isOwner && !canAccessPremiumFeatures && (
          <div className="budget-sharing-modal">
            <div className="sharing-container">
              <IonNote
                color="medium"
                style={{
                  display: 'block',
                  textAlign: 'center',
                  padding: '16px 0',
                }}
              >
                To enable budget sharing,{' '}
                <a
                  onClick={() => {
                    onClose();
                    navigate(ROUTES.USER_BILLING);
                  }}
                  style={{
                    color: 'var(--ion-color-primary)',
                    cursor: 'pointer',
                  }}
                >
                  upgrade to premium
                </a>
                .
              </IonNote>
            </div>
          </div>
        )}
        {/* Sharing Section for owners, Leave Section for non-owners on shared budgets */}
        {!isAddMode &&
          budget &&
          (isOwner ? canAccessPremiumFeatures : isShared) && (
            <BudgetSharingSection
              budget={budget}
              isOwner={isOwner}
              hasUsername={hasUsername}
              currentUserId={currentUserId}
              onOpenProfileEdit={() => setIsProfileEditOpen(true)}
              onLeaveBudget={handleClose}
            />
          )}

        {/* Leave Budget Section - Non-owners on public budgets */}
        {!isAddMode && budget && !isOwner && isPublic && (
          <div className="budget-sharing-modal">
            <div className="leave-budget-section">
              <IonButton
                fill="clear"
                color="warning"
                className="leave-budget-button"
                onClick={handleLeavePublicBudget}
              >
                <Icon slot="start" ionIcon={exitOutline} />
                Leave Budget
              </IonButton>
              <IonNote color="medium" className="leave-budget-note">
                You can re-add this budget anytime from the public link.
              </IonNote>
            </div>
          </div>
        )}

        {/* Delete Button - only for owners */}
        {!isAddMode && isOwner && (
          <div className="modal-delete-button-container">
            <IonButton
              fill="clear"
              color="danger"
              onClick={handleDeleteBudget}
              disabled={isSaving}
            >
              <Icon slot="start" icon="Trash" color="var(--ion-color-danger)" />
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
            isDeleting={isDeleting}
          />

          <MultiOwnerDeleteErrorDialog
            isOpen={showMultiOwnerError}
            onClose={() => setShowMultiOwnerError(false)}
            ownerCount={ownerCount}
          />
        </>
      )}

      {/* Picker Modals */}
      <ThemePickerModal
        isOpen={themePickerOpen}
        selectedId={formData.thmId}
        onSelect={handleSelectTheme}
        onClose={() => setThemePickerOpen(false)}
      />
      <IconSetPickerModal
        isOpen={iconSetPickerOpen}
        selectedId={formData.icnSetId}
        onSelect={handleSelectIconSet}
        onClose={() => setIconSetPickerOpen(false)}
      />

      {/* Profile Edit Modal - for creating username */}
      <ProfileEditModal
        isOpen={isProfileEditOpen}
        onClose={() => setIsProfileEditOpen(false)}
        profile={userProfile}
        onSave={updateUserProfile}
        isFirstTimeSetup={!hasUsername}
      />
    </StandardModalLayout>
  );
};
