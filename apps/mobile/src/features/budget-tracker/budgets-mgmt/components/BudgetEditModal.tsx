import { useEffect, useState, useCallback, useRef } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonButton,
  IonIcon,
  IonNote,
  IonSpinner,
  IonToggle,
  useIonToast,
  useIonAlert,
} from '@ionic/react';
import {
  chevronForwardOutline,
  colorPaletteOutline,
  imagesOutline,
  checkmarkCircle,
  checkmarkOutline,
  closeOutline,
  addOutline,
  globeOutline,
  lockClosedOutline,
  copyOutline,
} from 'ionicons/icons';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import type { ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';
import type {
  BudgetShareResponse,
  PermissionLevel,
} from '@my-eb-app/shared/schemas';
import {
  ShareBudgetRequestSchema,
  BudgetIdParamSchema,
} from '@my-eb-app/shared/schemas';
import { BUDGET_SHARING_LIMITS } from '@my-eb-app/shared';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FormError from '@/core/components/FormError';
import FieldLabel from '@/core/components/FieldLabel';
import InfoPopover from '@/core/components/InfoPopover';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { useTheme } from '@/core/contexts/ThemeContext';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import { ThemePickerModal } from '@/features/theming/components/ThemePickerModal';
import { IconSetPickerModal } from '@/features/theming/components/IconSetPickerModal';
import LastOwnerWarningDialog from './LastOwnerWarningDialog';
import MultiOwnerDeleteErrorDialog from './MultiOwnerDeleteErrorDialog';
import { useBudgetForm } from '../hooks/useBudgetForm';
import './BudgetEditModal.scss';

interface BudgetEditModalProps {
  isOpen: boolean;
  budget?: Budget;
  onClose: () => void;
  onSave: (budget: Budget) => Promise<void>;
}

interface NewShareForm {
  email: string;
  permission: PermissionLevel;
}

export const BudgetEditModal: React.FC<BudgetEditModalProps> = ({
  isOpen,
  onClose,
  budget,
  onSave,
}) => {
  const [isSaving, setIsSaving] = useState(false);
  const [presentToast] = useIonToast();
  const [presentAlert] = useIonAlert();
  const { budgetTrackerService, settings } = useApp();
  const { isReadOnly } = useBudgetPermission();
  const { applyCustomTheme, clearCustomTheme, customTheme } = useTheme();

  // Theme state
  const originalThemeRef = useRef<{
    id: string | null;
    data: ThemeData | null;
  } | null>(null);
  const themeApiRef = useRef(ThemeApiService.getInstance());
  const iconSetApiRef = useRef(IconSetApiService.getInstance());
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [selectedThemeName, setSelectedThemeName] = useState<string | null>(
    null,
  );

  // Icon Set state
  const [iconSetPickerOpen, setIconSetPickerOpen] = useState(false);
  const [selectedIconSetName, setSelectedIconSetName] = useState<string | null>(
    null,
  );

  // Sharing state
  const [shares, setShares] = useState<BudgetShareResponse[]>([]);
  const [newShare, setNewShare] = useState<NewShareForm>({
    email: '',
    permission: 'view',
  });
  const [isLoadingShares, setIsLoadingShares] = useState(false);
  const [isSavingShare, setIsSavingShare] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareTouched, setShareTouched] = useState(false);
  const [isAddingShare, setIsAddingShare] = useState(false);
  const [shareVisibility, setShareVisibility] = useState(false);
  const [isPublic, setIsPublic] = useState(false);
  const [toggleKey, setToggleKey] = useState(0);

  // Computed sharing values
  const shareOwnerCount = shares.filter((s) => s.permission === 'owner').length;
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
  const [budgetStats, setBudgetStats] = useState({
    accountCount: 0,
    categoryCount: 0,
    itemCount: 0,
  });

  // Store original theme when modal opens, reset picker state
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
      // Reset picker states
      setThemePickerOpen(false);
      setIconSetPickerOpen(false);
      // Clear selected names (they'll show budget's current selection or "Default")
      setSelectedThemeName(null);
      setSelectedIconSetName(null);
    } else {
      // Reset the flag when modal closes
      hasStoredOriginalTheme.current = false;
    }
  }, [isOpen, customTheme.themeId, customTheme.themeData]);

  // Load theme and icon set names when modal opens with existing budget
  useEffect(() => {
    if (!isOpen || !budget) return;

    // Load theme name if budget has a theme
    if (budget.thmId && !selectedThemeName) {
      themeApiRef.current
        .get(budget.thmId)
        .then((response) => {
          setSelectedThemeName(response.theme.nm);
        })
        .catch((err) => {
          console.error('Failed to load theme name:', err);
        });
    }

    // Load icon set name if budget has an icon set
    if (budget.icnSetId && !selectedIconSetName) {
      iconSetApiRef.current
        .get(budget.icnSetId)
        .then((response) => {
          setSelectedIconSetName(response.iconSet.nm);
        })
        .catch((err) => {
          console.error('Failed to load icon set name:', err);
        });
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

    try {
      setIsSaving(true);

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
    // Reset sharing state
    setNewShare({ email: '', permission: 'view' });
    setShareTouched(false);
    setShareError(null);
    setIsAddingShare(false);
    // Restore original theme if user cancels
    if (originalThemeRef.current) {
      applyCustomTheme(
        originalThemeRef.current.id,
        originalThemeRef.current.data,
      );
    }
    onClose();
  };

  // ============================================================================
  // SHARING HANDLERS
  // ============================================================================

  // Helper: Validate budget ID with Zod
  const validateBudgetId = (budgetId: string | undefined): boolean => {
    if (!budgetId) {
      setShareError('Budget ID is required');
      return false;
    }

    const validation = BudgetIdParamSchema.safeParse({ budgetId });
    if (!validation.success) {
      setShareError('Invalid budget ID');
      return false;
    }

    return true;
  };

  // Load shares when modal opens
  const loadShares = useCallback(
    async (showLoading = true) => {
      if (!budget?.id || !isOpen) return;

      if (showLoading) {
        setIsLoadingShares(true);
      }
      setShareError(null);

      try {
        const budgetShares = await budgetTrackerService.getBudgetShares(
          budget.id,
        );
        setShares(budgetShares);
      } catch (err) {
        console.error('Failed to load budget shares:', err);
        setShareError('Failed to load budget shares');
        presentToast({
          message: 'Failed to load budget shares',
          duration: 3000,
          color: 'danger',
        });
      } finally {
        if (showLoading) {
          setIsLoadingShares(false);
        }
      }
    },
    [budget?.id, isOpen, budgetTrackerService, presentToast],
  );

  // Load shares when modal opens (for existing budgets only)
  useEffect(() => {
    if (isOpen && budget?.id && !isAddMode) {
      loadShares();
      const initialShareVisibility = (budget as any).shrVis || false;
      const initialIsPublic = (budget as any).isPub || false;
      setShareVisibility(initialShareVisibility);
      setIsPublic(initialIsPublic);
    }
  }, [isOpen, budget?.id, isAddMode, loadShares]);

  const handleShareBudget = async () => {
    setShareTouched(true);

    if (!budget?.id || !validateBudgetId(budget.id)) return;

    // Validate share request with Zod
    const shareValidation = ShareBudgetRequestSchema.safeParse({
      email: newShare.email.trim(),
      permission: newShare.permission,
    });

    if (!shareValidation.success) {
      const firstError = shareValidation.error.issues[0];
      setShareError(firstError.message);
      return;
    }

    setIsSavingShare(true);
    setShareError(null);

    try {
      await budgetTrackerService.shareBudget(
        budget.id,
        shareValidation.data.email,
        shareValidation.data.permission,
      );

      // Reset form and close adding mode
      setNewShare({ email: '', permission: 'view' });
      setShareTouched(false);
      setIsAddingShare(false);

      // Reload shares in modal (without showing loading spinner)
      await loadShares(false);
    } catch (err: any) {
      console.error('Failed to share budget:', err);
      const errorMessage = err?.message || 'Failed to share budget';
      setShareError(errorMessage);
      presentToast({
        message: errorMessage,
        duration: 3000,
        color: 'danger',
      });
    } finally {
      setIsSavingShare(false);
    }
  };

  const handleCancelAddShare = () => {
    setIsAddingShare(false);
    setNewShare({ email: '', permission: 'view' });
    setShareTouched(false);
    setShareError(null);
  };

  const handleStartAddShare = () => {
    setIsAddingShare(true);
    setNewShare({ email: '', permission: 'view' });
    setShareTouched(false);
    setShareError(null);
  };

  const handleUpdatePermission = async (
    share: BudgetShareResponse,
    newPermission: PermissionLevel,
  ) => {
    if (
      !budget?.id ||
      !validateBudgetId(budget.id) ||
      !share.shared_with_user_id
    )
      return;

    try {
      await budgetTrackerService.updateSharePermission(
        budget.id,
        share.shared_with_user_id,
        newPermission,
      );

      // Reload shares (without showing loading spinner)
      await loadShares(false);
    } catch (err: any) {
      console.error('Failed to update permission:', err);
      presentToast({
        message: err?.message || 'Failed to update permission',
        duration: 3000,
        color: 'danger',
      });
    }
  };

  const handleRevokeShare = async (share: BudgetShareResponse) => {
    if (!budget?.id || !validateBudgetId(budget.id)) return;

    // For pending shares (no user_id), we need to handle differently
    const isPending = !share.shared_with_user_id;
    const displayMessage = isPending
      ? `Cancel invitation for ${share.shared_with_email}?`
      : `Remove access for ${share.shared_with_email}?`;

    presentAlert({
      header: isPending ? 'Cancel Invitation' : 'Revoke Access',
      message: displayMessage,
      buttons: [
        {
          text: 'Cancel',
          role: 'cancel',
        },
        {
          text: isPending ? 'Cancel Invitation' : 'Revoke',
          role: 'destructive',
          handler: async () => {
            try {
              if (isPending) {
                await budgetTrackerService.revokeShare(
                  budget.id,
                  share.shared_with_email,
                );
              } else {
                await budgetTrackerService.revokeShare(
                  budget.id,
                  share.shared_with_user_id!,
                );
              }

              // Reload shares (without showing loading spinner)
              await loadShares(false);
            } catch (err: any) {
              console.error('Failed to revoke share:', err);
              presentToast({
                message: err?.message || 'Failed to revoke access',
                duration: 3000,
                color: 'danger',
              });
            }
          },
        },
      ],
    });
  };

  const handleToggleShareVisibility = (enabled: boolean) => {
    setShareVisibility(enabled);

    presentToast({
      message: enabled
        ? 'Full sharing details now visible to all'
        : 'Sharing details now limited to owners only',
      duration: 2000,
      color: 'success',
    });
  };

  const handleMakeBudgetPublic = async () => {
    if (!budget?.id || !validateBudgetId(budget.id)) return;

    const shareCount = shares.length - 1;
    const sharedMessage =
      shareCount > 0
        ? 'This budget will become publicly visible to anyone with the link (read-only). Your existing shares will be preserved, allowing editors to continue making changes.'
        : 'This budget will become publicly visible to anyone with the link (read-only).';

    presentAlert({
      header: 'Make Budget Public',
      message: `${sharedMessage}\n\nAre you sure you want to continue?`,
      buttons: [
        {
          text: 'Cancel',
          role: 'cancel',
        },
        {
          text: 'Make Public',
          handler: async () => {
            try {
              await budgetTrackerService.makeBudgetPublic(budget.id);
              setIsPublic(true);
              await loadShares(false);
            } catch (err: any) {
              console.error('Failed to make budget public:', err);
              presentToast({
                message: err?.message || 'Failed to make budget public',
                duration: 3000,
                color: 'danger',
              });
            }
          },
        },
      ],
    });
  };

  const handleMakeBudgetPrivate = async () => {
    if (!budget?.id || !validateBudgetId(budget.id)) return;

    console.log(
      '[handleMakeBudgetPrivate] called, isPublic before alert:',
      isPublic,
    );

    presentAlert({
      header: 'Make Budget Private',
      message:
        'This budget will no longer be publicly accessible. Your existing shares will be preserved - owners, editors, and viewers will still have access.',
      buttons: [
        {
          text: 'Cancel',
          role: 'cancel',
          handler: () => {
            console.log(
              '[handleMakeBudgetPrivate] Cancel clicked, resetting toggle',
            );
            // Force toggle to re-render by incrementing key
            setTimeout(() => {
              setIsPublic(true);
              setToggleKey((k) => k + 1);
            }, 0);
          },
        },
        {
          text: 'Make Private',
          handler: async () => {
            console.log('[handleMakeBudgetPrivate] Make Private clicked');
            try {
              await budgetTrackerService.makeBudgetPrivate(budget.id);
              console.log(
                '[handleMakeBudgetPrivate] Success, setting isPublic to false',
              );
              setIsPublic(false);
            } catch (err: any) {
              console.error('Failed to make budget private:', err);
              presentToast({
                message: err?.message || 'Failed to make budget private',
                duration: 3000,
                color: 'danger',
              });
              console.log(
                '[handleMakeBudgetPrivate] Error, setting isPublic to true',
              );
              setIsPublic(true);
            }
          },
        },
      ],
    });
  };

  const handleTogglePublicAccess = (checked: boolean) => {
    console.log(
      '[handleTogglePublicAccess] called with checked:',
      checked,
      'current isPublic:',
      isPublic,
    );
    if (checked) {
      handleMakeBudgetPublic();
    } else {
      handleMakeBudgetPrivate();
    }
  };

  const handleCopyPublicLink = async () => {
    if (!budget?.id || !validateBudgetId(budget.id)) return;

    const publicUrl = `${window.location.origin}/budgets/${budget.id}/public`;

    try {
      await navigator.clipboard.writeText(publicUrl);
      presentToast({
        message: 'Link copied to clipboard',
        duration: 2000,
        color: 'success',
        icon: copyOutline,
      });
    } catch (err) {
      console.error('Failed to copy link:', err);
      presentToast({
        message: 'Failed to copy link',
        duration: 2000,
        color: 'danger',
      });
    }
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
      canDismiss={confirmDiscard}
    >
      <IonContent className="budget-edit-modal-content">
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

          {/* Theme and Icon Set Selection */}
          {!isReadOnly && (
            <>
              <IonItem
                button
                detail={false}
                onClick={() => setThemePickerOpen(true)}
                disabled={isSaving}
              >
                <IonIcon
                  icon={colorPaletteOutline}
                  slot="start"
                  color="medium"
                />
                <span>Theme</span>
                <IonNote
                  slot="end"
                  style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  {selectedThemeName || (formData.thmId ? 'Custom' : 'Default')}
                  <IonIcon icon={chevronForwardOutline} />
                </IonNote>
              </IonItem>

              <IonItem
                button
                detail={false}
                onClick={() => setIconSetPickerOpen(true)}
                disabled={isSaving}
              >
                <IonIcon icon={imagesOutline} slot="start" color="medium" />
                <span>Icon Set</span>
                <IonNote
                  slot="end"
                  style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  {selectedIconSetName ||
                    (formData.icnSetId ? 'Custom' : 'Default')}
                  <IonIcon icon={chevronForwardOutline} />
                </IonNote>
              </IonItem>
            </>
          )}
        </IonList>

        {/* Sharing Section - only for existing budgets */}
        {!isAddMode && (
          <div className="budget-sharing-modal">
            <div className="sharing-container">
              <IonNote className="autosave-indicator">Changes apply immediately</IonNote>

              {/* Budget Access Section */}
              <div className="current-shares-section">
                <h3 className="section-title">
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      flex: 1,
                    }}
                  >
                    <span>Budget Access</span>
                    <InfoPopover
                      content={
                        <div>
                          <strong>Permission Levels:</strong>
                          <ul
                            style={{ margin: '8px 0 0 0', paddingLeft: '20px' }}
                          >
                            <li style={{ margin: '6px 0' }}>
                              <strong>View Only:</strong> Can view budget data
                            </li>
                            <li style={{ margin: '6px 0' }}>
                              <strong>Can Edit:</strong> Can view and modify
                              budget data
                            </li>
                            <li style={{ margin: '6px 0' }}>
                              <strong>Owner:</strong> Can edit, delete and share
                              the budget with others
                            </li>
                          </ul>
                        </div>
                      }
                      triggerId="budget-access-info"
                      iconSize={20}
                    />

                    {/* Spacer to push right-side elements */}
                    <div style={{ flex: 1 }} />

                    {/* Share count badge */}
                    <span className="share-count-badge">
                      {shares.length} of{' '}
                      {BUDGET_SHARING_LIMITS.MAX_SHARED_USERS}
                    </span>

                    {/* Add button - only show for owners when not at limit and not already adding */}
                    {budget?.perm === 'owner' &&
                      shares.length < BUDGET_SHARING_LIMITS.MAX_SHARED_USERS &&
                      !isAddingShare && (
                        <IonButton
                          fill="clear"
                          color="primary"
                          onClick={handleStartAddShare}
                          className="add-share-button"
                        >
                          <IonIcon slot="icon-only" icon={addOutline} />
                        </IonButton>
                      )}
                  </div>
                </h3>

                {/* Limit reached notice */}
                {budget?.perm === 'owner' &&
                  shares.length >= BUDGET_SHARING_LIMITS.MAX_SHARED_USERS && (
                    <div className="limit-reached-notice">
                      <IonNote color="warning">
                        You can share with up to{' '}
                        {BUDGET_SHARING_LIMITS.MAX_SHARED_USERS} editors or
                        owners. To allow unlimited viewers, make this budget
                        public.
                      </IonNote>
                    </div>
                  )}

                <div className="shares-scroll-container">
                  {isLoadingShares ? (
                    <div className="loading-container">
                      <IonSpinner />
                      <p>Loading shares...</p>
                    </div>
                  ) : !isAddingShare && shares.length === 0 ? (
                    <div className="empty-state">
                      <IonNote>
                        No one else has access to this budget yet.
                      </IonNote>
                    </div>
                  ) : (
                    <div className="shares-list">
                      {/* Inline add row */}
                      {isAddingShare && (
                        <div className="share-row add-share-row">
                          <IonInput
                            type="email"
                            placeholder="user@example.com"
                            value={newShare.email}
                            onIonInput={(e) => {
                              setNewShare({
                                ...newShare,
                                email: e.detail.value || '',
                              });
                              setShareError(null);
                            }}
                            onIonBlur={() => setShareTouched(true)}
                            disabled={isSavingShare}
                            className="add-share-email-input"
                          />
                          <div className="share-actions">
                            <IonSelect
                              value={newShare.permission}
                              onIonChange={(e) =>
                                setNewShare({
                                  ...newShare,
                                  permission: e.detail.value,
                                })
                              }
                              disabled={isSavingShare}
                              interface="popover"
                              className="permission-select"
                            >
                              <IonSelectOption value="view">
                                View Only
                              </IonSelectOption>
                              <IonSelectOption value="edit">
                                Can Edit
                              </IonSelectOption>
                              <IonSelectOption value="owner">
                                Owner
                              </IonSelectOption>
                            </IonSelect>

                            {isSavingShare ? (
                              <IonSpinner
                                name="crescent"
                                className="saving-spinner"
                              />
                            ) : (
                              <>
                                <IonButton
                                  fill="clear"
                                  color="primary"
                                  onClick={handleShareBudget}
                                  disabled={!newShare.email.trim()}
                                >
                                  <IonIcon
                                    slot="icon-only"
                                    icon={checkmarkOutline}
                                  />
                                </IonButton>
                                <IonButton
                                  fill="clear"
                                  color="medium"
                                  onClick={handleCancelAddShare}
                                >
                                  <IonIcon
                                    slot="icon-only"
                                    icon={closeOutline}
                                  />
                                </IonButton>
                              </>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Error message for add row */}
                      {isAddingShare && shareTouched && shareError && (
                        <div className="add-share-error">
                          <FormError message={shareError} />
                        </div>
                      )}

                      {/* Existing shares */}
                      {shares.map((share) => (
                        <div key={share.id} className="share-row">
                          <div className="share-details">
                            <div className="share-user-info">
                              <h3>
                                {share.user_name || share.shared_with_email}
                              </h3>
                              {share.user_name && (
                                <IonNote>{share.shared_with_email}</IonNote>
                              )}
                            </div>

                            <div className="share-status">
                              {!share.accepted_at && (
                                <IonNote
                                  color="warning"
                                  className="pending-badge"
                                >
                                  PENDING
                                </IonNote>
                              )}
                              {share.accepted_at && (
                                <IonIcon
                                  icon={checkmarkCircle}
                                  color="success"
                                  className="accepted-icon"
                                />
                              )}
                            </div>
                          </div>

                          <div className="share-actions">
                            <IonSelect
                              value={share.permission}
                              onIonChange={(e) =>
                                handleUpdatePermission(share, e.detail.value)
                              }
                              interface="alert"
                              className="permission-select"
                            >
                              <IonSelectOption value="view">
                                View Only
                              </IonSelectOption>
                              <IonSelectOption value="edit">
                                Can Edit
                              </IonSelectOption>
                              <IonSelectOption value="owner">
                                Owner
                              </IonSelectOption>
                            </IonSelect>

                            {/* Hide delete for the only owner */}
                            {!(
                              share.shared_with_user_id === currentUserId &&
                              share.permission === 'owner' &&
                              shareOwnerCount === 1
                            ) && (
                              <IonButton
                                fill="clear"
                                color="primary"
                                onClick={() => handleRevokeShare(share)}
                              >
                                <IonIcon
                                  slot="icon-only"
                                  className="lucide-icon"
                                  src="/assets/icons/trash.svg"
                                />
                              </IonButton>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Sharing Visibility Toggle */}
              {budget?.perm === 'owner' && (
                <div className="toggle-row share-visibility-row">
                  <div className="toggle-label">
                    <span>Show Full Sharing Details</span>
                    <InfoPopover
                      content="Allow all shared users to see the complete list of who has access. When disabled (default), editors and viewers only see who shared with them."
                      triggerId="share-visibility-info"
                      iconSize={20}
                    />
                  </div>
                  <IonToggle
                    checked={shareVisibility}
                    onIonChange={(e) =>
                      handleToggleShareVisibility(e.detail.checked)
                    }
                  />
                </div>
              )}

              {/* Public Access Section */}
              <div className="public-budget-section">
                <h3 className="section-title">
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                    }}
                  >
                    Public Access
                    <InfoPopover
                      content="Public budgets can be viewed by anyone with the link (read-only). Your direct shares are preserved, allowing editors to continue making changes while the public gets read-only access."
                      triggerId="public-budget-info"
                      iconSize={20}
                    />
                  </div>
                </h3>

                {/* Toggle for owners */}
                {budget?.perm === 'owner' && (
                  <div className="public-access-rows">
                    <div className="toggle-row public-toggle-row">
                      <IonIcon
                        key={isPublic ? 'globe' : 'lock'}
                        icon={isPublic ? globeOutline : lockClosedOutline}
                        color={isPublic ? 'primary' : 'medium'}
                      />
                      <span className="toggle-label">
                        {isPublic
                          ? 'Anyone with the link can view'
                          : 'Only shared users can access'}
                      </span>
                      <IonToggle
                        key={toggleKey}
                        checked={isPublic}
                        onIonChange={(e) =>
                          handleTogglePublicAccess(e.detail.checked)
                        }
                      />
                    </div>
                    {isPublic && (
                      <div className="toggle-row public-link-row">
                        <IonIcon
                          icon={copyOutline}
                          color="primary"
                          onClick={handleCopyPublicLink}
                          className="copy-link-icon"
                        />
                        <span
                          className="public-link-text"
                          onClick={handleCopyPublicLink}
                        >
                          {`${window.location.origin}/budgets/${budget?.id}/public`}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Non-owner info when public */}
                {isPublic && budget?.perm !== 'owner' && (
                  <div className="non-owner-info">
                    <IonNote>
                      You have view-only access to this public budget. Contact
                      the budget owner to request edit access.
                    </IonNote>
                  </div>
                )}
              </div>
            </div>
          </div>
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
              <IonIcon
                className="lucide-icon"
                slot="start"
                src="/assets/icons/trash.svg"
              />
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
    </StandardModalLayout>
  );
};
