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
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { isVersionConflictError } from '@eb-app/sse-client';
import { VersionConflictModal } from '@/core/components/VersionConflictModal';
import { conflictVersion } from '@/features/budget-tracker/utils/conflictVersion';
import {
  chevronForwardOutline,
  colorPaletteOutline,
  imagesOutline,
  globeOutline,
  lockClosedOutline,
  peopleOutline,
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
  const { guardOffline, presentApiError } = useAppToast();
  const { request } = useApiRequest();
  const [presentAlert] = useIonAlert();
  const { budgetTrackerService, settings, canAccessPremiumFeatures } = useApp();
  const { navigate } = useNavigation();

  // Derive permission from the budget prop, not the global state
  // This ensures correct behavior when editing a budget that isn't currently selected
  // Treat undefined perm as owner (newly created budgets may not have perm set yet)
  // The Budgets toolbar only enables Edit Budget for owners, so this dialog
  // never opens for a collaborator; the old read-only mode was unreachable
  // and was removed with the in-dialog leave buttons (the toolbar's Leave
  // Budget action is the one leave path).
  const isOwner = !budget || !budget.perm || budget.perm === 'owner';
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
  // Set when a save loses a race with another owner's save.
  const [versionConflict, setVersionConflict] = useState<{
    version: number;
    data: Budget;
  } | null>(null);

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

  /**
   * @param versionOverride the server's current version, passed when the user
   *   picks "Retry My Changes" on a conflict so the retry is not stale too.
   */
  const handleSave = async (versionOverride?: number) => {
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
        // Sending the version is what turns a concurrent edit into a rejection
        // instead of a silent overwrite: budget.repository.update only checks
        // when `ver` is present. See conflictVersion for the legacy ver-0 case.
        ...(!isAddMode && conflictVersion(versionOverride ?? budget?.ver)),
      };

      markAsClosing();
      try {
        await onSave(budgetData);
        // Parent (BudgetsToolbar.handleEditModalSave) closes modal on success
      } catch (error) {
        if (handleConflict(error)) return;
        throw error;
      }
    } finally {
      setIsSaving(false);
    }
    // Other errors propagate to StandardModalLayout for automatic toast display
  };

  /**
   * Another owner saved first. Keep the form open with this user's edits and
   * let them choose, rather than letting StandardModalLayout turn this into a
   * plain error toast. Returns true when the error was a conflict.
   */
  const handleConflict = (error: unknown): boolean => {
    if (!isVersionConflictError(error)) return false;
    isClosingRef.current = false;
    setVersionConflict({
      version: error.currentVersion,
      data: error.currentData as Budget,
    });
    return true;
  };

  /** "Retry My Changes" on a conflict: save again against the server's version. */
  const handleConflictRetry = async (serverVersion: number) => {
    setVersionConflict(null);
    await handleSave(serverVersion);
  };

  /** "Use Server Version": drop this edit and close. The service's budget
   * stream already carries the other owner's version. */
  const handleConflictUseServer = () => {
    setVersionConflict(null);
    markAsClosing();
    onClose();
  };

  const handleDeleteBudget = async () => {
    if (!budget) return;
    if (guardOffline()) return;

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
      presentApiError(error, 'check budget ownership');
    }
  };

  const handleDeleteConfirm = async () => {
    if (!budget) return;

    setIsDeleting(true);
    const budgetName = budget.nm;
    await request(
      (opts) => budgetTrackerService.deleteBudget(budget.id, opts),
      {
        context: 'delete budget',
        optimistic: true,
        awaitSSEConfirmation: true,
        successMessage: `Budget "${budgetName}" deleted`,
        onSuccess: () => {
          setShowLastOwnerWarning(false);
          markAsClosing();
          onClose();
        },
        onSettled: () => setIsDeleting(false),
      },
    );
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
    // Only restore original theme if user CANCELS (not after successful save)
    // isClosingRef is set to true by markAsClosing() in handleSave before save completes
    const wasSaved = isClosingRef.current;

    markAsClosing();
    resetTouched();
    setIsSaving(false);
    clearForm();

    // Restore original theme only if user cancelled (not saved)
    if (!wasSaved && originalThemeRef.current) {
      applyCustomTheme(
        originalThemeRef.current.id,
        originalThemeRef.current.data,
      );
    }
    onClose();
  };

  // Determine the modal title based on sharing status
  const getModalTitle = () => {
    if (isAddMode) return 'Create Budget';

    // Public budgets - globe icon
    if (isPublic) {
      return (
        <span className="modal-title-with-icon">
          <Icon ionIcon={globeOutline} color="var(--ion-color-primary)" />
          <span className="modal-title-text">Edit Public Budget</span>
        </span>
      );
    }

    // Shared budgets - people icon
    if (isShared) {
      return (
        <span className="modal-title-with-icon">
          <Icon ionIcon={peopleOutline} color="var(--ion-color-primary)" />
          <span className="modal-title-text">Edit Shared Budget</span>
        </span>
      );
    }

    // Private budgets - lock icon
    return (
      <span className="modal-title-with-icon">
        <Icon ionIcon={lockClosedOutline} color="var(--ion-color-medium)" />
        <span className="modal-title-text">Edit Private Budget</span>
      </span>
    );
  };

  return (
    <StandardModalLayout
      title={getModalTitle()}
      isOpen={isOpen}
      onClose={handleClose}
      onSave={handleSave}
      saveDisabled={isSaving || !isFormValid}
      canDismiss={confirmDiscard}
    >
      <IonContent className="budget-edit-modal-content">
        <IonItem lines="inset" style={{ marginTop: '8px' }}>
          <div style={{ width: '100%' }}>
            <FieldLabel label="Name" required />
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
              autofocus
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
        {/* Sharing Section (the dialog only opens for owners) */}
        {!isAddMode && budget && canAccessPremiumFeatures && (
          <BudgetSharingSection
            budget={budget}
            isOwner={isOwner}
            hasUsername={hasUsername}
            currentUserId={currentUserId}
            onOpenProfileEdit={() => setIsProfileEditOpen(true)}
          />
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

      {/* Another owner saved this budget first */}
      {versionConflict && (
        <VersionConflictModal
          isOpen={true}
          onClose={() => setVersionConflict(null)}
          serverData={versionConflict.data}
          serverVersion={versionConflict.version}
          entityType="budget"
          entityName={formData.name}
          isRetrying={isSaving}
          onRetry={(serverVersion) => void handleConflictRetry(serverVersion)}
          onUseServerVersion={handleConflictUseServer}
        />
      )}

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
