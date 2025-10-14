import { useCallback, useEffect, useState } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonButton,
  IonIcon,
  IonLabel,
  IonNote,
  IonSpinner,
  IonToggle,
  useIonToast,
  useIonAlert,
} from '@ionic/react';
import {
  trashOutline,
  personAddOutline,
  checkmarkCircle,
  globeOutline,
  lockClosedOutline,
  copyOutline,
  linkOutline,
} from 'ionicons/icons';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';
import type {
  BudgetShareResponse,
  PermissionLevel,
} from '@my-eb-app/shared/schemas';
import {
  ShareBudgetRequestSchema,
  BudgetIdParamSchema,
} from '@my-eb-app/shared/schemas';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FormError from '@/core/components/FormError';
import FieldLabel from '@/core/components/FieldLabel';
import InfoPopover from '@/core/components/InfoPopover';
import { useApp } from '@/core/features/app/contexts/AppContext';
import './BudgetSharingModal.scss';

interface BudgetSharingModalProps {
  isOpen: boolean;
  budget: Budget | null;
  onClose: () => void;
}

interface NewShareForm {
  email: string;
  permission: PermissionLevel;
}

export const BudgetSharingModal: React.FC<BudgetSharingModalProps> = ({
  isOpen,
  budget,
  onClose,
}) => {
  const [shares, setShares] = useState<BudgetShareResponse[]>([]);
  const [newShare, setNewShare] = useState<NewShareForm>({
    email: '',
    permission: 'view',
  });
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [shareVisibility, setShareVisibility] = useState(false);
  const [isPublic, setIsPublic] = useState(false);
  const [presentToast] = useIonToast();
  const [presentAlert] = useIonAlert();
  const { budgetTrackerService } = useApp();

  // Helper: Validate budget ID with Zod
  const validateBudgetId = (budgetId: string | undefined): boolean => {
    if (!budgetId) {
      setError('Budget ID is required');
      return false;
    }

    const validation = BudgetIdParamSchema.safeParse({ budgetId });
    if (!validation.success) {
      setError('Invalid budget ID');
      return false;
    }

    return true;
  };

  // Load shares when modal opens
  const loadShares = useCallback(async () => {
    if (!budget?.id || !isOpen) return;

    setIsLoading(true);
    setError(null);

    try {
      const budgetShares = await budgetTrackerService.getBudgetShares(
        budget.id,
      );
      setShares(budgetShares);
    } catch (err) {
      console.error('Failed to load budget shares:', err);
      setError('Failed to load budget shares');
      presentToast({
        message: 'Failed to load budget shares',
        duration: 3000,
        color: 'danger',
      });
    } finally {
      setIsLoading(false);
    }
  }, [budget?.id, isOpen, budgetTrackerService, presentToast]);

  // Initialize when modal opens
  useEffect(() => {
    if (isOpen && budget) {
      loadShares();
      // Initialize shareVisibility and isPublic from budget when modal opens
      const initialShareVisibility = (budget as any).shrVis || false;
      const initialIsPublic = (budget as any).isPub || false;
      setShareVisibility(initialShareVisibility);
      setIsPublic(initialIsPublic);
    } else {
      // Reset form when modal closes
      setNewShare({ email: '', permission: 'view' });
      setTouched(false);
      setError(null);
    }
  }, [isOpen, budget?.id, loadShares]);

  const handleShareBudget = async () => {
    setTouched(true);

    if (!budget?.id || !validateBudgetId(budget.id)) return;

    // Validate share request with Zod
    const shareValidation = ShareBudgetRequestSchema.safeParse({
      email: newShare.email.trim(),
      permission: newShare.permission,
    });

    if (!shareValidation.success) {
      const firstError = shareValidation.error.issues[0];
      setError(firstError.message);
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      await budgetTrackerService.shareBudget(
        budget.id,
        shareValidation.data.email,
        shareValidation.data.permission,
      );

      presentToast({
        message: `Budget shared with ${newShare.email}`,
        duration: 2000,
        color: 'success',
      });

      // Reset form
      setNewShare({ email: '', permission: 'view' });
      setTouched(false);

      // Reload shares in modal and budgets list
      await loadShares();
      await budgetTrackerService.loadBudgets();
    } catch (err: any) {
      console.error('Failed to share budget:', err);
      const errorMessage = err?.message || 'Failed to share budget';
      setError(errorMessage);
      presentToast({
        message: errorMessage,
        duration: 3000,
        color: 'danger',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleUpdatePermission = async (
    share: BudgetShareResponse,
    newPermission: PermissionLevel,
  ) => {
    if (!budget?.id || !validateBudgetId(budget.id) || !share.shared_with_user_id) return;

    try {
      await budgetTrackerService.updateSharePermission(
        budget.id,
        share.shared_with_user_id,
        newPermission,
      );

      presentToast({
        message: 'Permission updated',
        duration: 2000,
        color: 'success',
      });

      // Reload shares
      await loadShares();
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
                // For pending shares, pass email (backend accepts both IDs and emails)
                await budgetTrackerService.revokeShare(
                  budget.id,
                  share.shared_with_email,
                );
              } else {
                // For accepted shares, use the user ID
                await budgetTrackerService.revokeShare(
                  budget.id,
                  share.shared_with_user_id!,
                );
              }

              presentToast({
                message: isPending ? 'Invitation cancelled' : 'Access revoked',
                duration: 2000,
                color: 'success',
              });

              // Reload shares and budgets list
              await loadShares();
              await budgetTrackerService.loadBudgets();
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

  const handleToggleShareVisibility = async (enabled: boolean) => {
    if (!budget?.id || !validateBudgetId(budget.id)) return;

    // Optimistically update UI immediately
    setShareVisibility(enabled);

    try {
      // Update the budget with the new shrVis value
      const updatedBudget = {
        ...budget,
        shrVis: enabled,
      } as any;

      await budgetTrackerService.saveBudget(updatedBudget);

      // Reload budgets to ensure the store has the updated value
      // This is important so when the modal reopens, it shows the correct state
      await budgetTrackerService.loadBudgets();

      presentToast({
        message: enabled
          ? 'Full sharing details now visible to all'
          : 'Sharing details now limited to owners only',
        duration: 2000,
        color: 'success',
      });
    } catch (err: any) {
      console.error('Failed to update sharing visibility:', err);
      // Revert on error
      setShareVisibility(!enabled);
      presentToast({
        message: err?.message || 'Failed to update visibility setting',
        duration: 3000,
        color: 'danger',
      });
    }
  };

  const handleMakeBudgetPublic = async () => {
    if (!budget?.id || !validateBudgetId(budget.id)) return;

    const shareCount = shares.length - 1; // Subtract 1 for owner
    const sharedMessage =
      'This budget will become publicly visible and all current permissions will be permanently deleted.';
    const standardMessage = 'This budget will become publicly visible.';
    const message =
      shareCount > 0
        ? `${sharedMessage}`
        : `${standardMessage}\n\nAre you sure you want to continue?`;

    presentAlert({
      header: 'Make Budget Public',
      message,
      buttons: [
        {
          text: 'Cancel',
          role: 'cancel',
        },
        {
          text: 'Make Public',
          role: 'destructive',
          handler: async () => {
            try {
              const result = await budgetTrackerService.makeBudgetPublic(
                budget.id,
              );

              // Update local state immediately
              setIsPublic(true);

              presentToast({
                message:
                  result.deletedShareCount > 0
                    ? `Budget is now public. ${result.deletedShareCount} share${result.deletedShareCount === 1 ? '' : 's'} removed.`
                    : 'Budget is now public',
                duration: 3000,
                color: 'success',
              });

              // Reload budgets and shares
              await budgetTrackerService.loadBudgets();
              await loadShares();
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

    presentAlert({
      header: 'Make Budget Private',
      message:
        'This budget will return to owner-only access. You can share it again later.',
      buttons: [
        {
          text: 'Cancel',
          role: 'cancel',
        },
        {
          text: 'Make Private',
          handler: async () => {
            try {
              await budgetTrackerService.makeBudgetPrivate(budget.id);

              // Update local state immediately
              setIsPublic(false);

              presentToast({
                message: 'Budget is now private',
                duration: 2000,
                color: 'success',
              });

              // Reload budgets
              await budgetTrackerService.loadBudgets();
            } catch (err: any) {
              console.error('Failed to make budget private:', err);
              presentToast({
                message: err?.message || 'Failed to make budget private',
                duration: 3000,
                color: 'danger',
              });
            }
          },
        },
      ],
    });
  };

  const handleCopyPublicLink = async () => {
    if (!budget?.id || !validateBudgetId(budget.id)) return;

    // Generate the public budget URL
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

  const getPermissionLabel = (permission: PermissionLevel): string => {
    switch (permission) {
      case 'view':
        return 'View Only';
      case 'edit':
        return 'Can Edit';
      case 'owner':
        return 'Owner';
      default:
        return permission;
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={`Share "${budget?.nm || 'Budget'}"`}
      showCloseIconOnly={true}
    >
      <IonContent className="budget-sharing-modal">
        <div className="sharing-container">
          {/* Add New Share Section - Hide if budget is public */}
          {budget?.perm === 'owner' && !isPublic && (
            <div className="add-share-section">
              <h3 className="section-title">Add People</h3>
            <IonList lines="full">
              <IonItem>
                <FieldLabel label="Email Address" />
                <IonInput
                  type="email"
                  placeholder="user@example.com"
                  value={newShare.email}
                  onIonInput={(e) => {
                    setNewShare({ ...newShare, email: e.detail.value || '' });
                    setError(null);
                  }}
                  onIonBlur={() => setTouched(true)}
                  disabled={isSaving}
                />
              </IonItem>

              <IonItem>
                <FieldLabel label="Permission" />
                <IonSelect
                  value={newShare.permission}
                  onIonChange={(e) =>
                    setNewShare({ ...newShare, permission: e.detail.value })
                  }
                  disabled={isSaving}
                >
                  <IonSelectOption value="view">View Only</IonSelectOption>
                  <IonSelectOption value="edit">Can Edit</IonSelectOption>
                  <IonSelectOption value="owner">Owner</IonSelectOption>
                </IonSelect>
              </IonItem>
            </IonList>

            {touched && error && <FormError message={error} />}

            <div className="button-container">
              <IonButton
                expand="block"
                onClick={handleShareBudget}
                disabled={isSaving || !newShare.email.trim()}
              >
                {isSaving ? (
                  <>
                    <IonSpinner name="crescent" />
                    <span style={{ marginLeft: '8px' }}>Sharing...</span>
                  </>
                ) : (
                  <>
                    <IonIcon slot="start" icon={personAddOutline} />
                    Share Budget
                  </>
                )}
              </IonButton>
            </div>
          </div>
          )}

          {/* Current Shares Section - Hide if budget is public */}
          {!isPublic && (
            <div className="current-shares-section">
            <h3 className="section-title">
              People with Access {shares.length > 0 && `(${shares.length})`}
            </h3>

            {isLoading ? (
              <div className="loading-container">
                <IonSpinner />
                <p>Loading shares...</p>
              </div>
            ) : shares.length === 0 ? (
              <div className="empty-state">
                <IonNote>No one else has access to this budget yet.</IonNote>
              </div>
            ) : (
              <IonList lines="full">
                {shares.map((share) => (
                  <IonItem key={share.id} className="share-item">
                    <IonLabel className="share-details">
                      <div className="share-user-info">
                        <h3>{share.user_name || share.shared_with_email}</h3>
                        {share.user_name && (
                          <IonNote>{share.shared_with_email}</IonNote>
                        )}
                      </div>

                      <div className="share-status">
                        {!share.accepted_at && (
                          <IonNote color="warning" className="pending-badge">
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
                    </IonLabel>

                    <div className="share-actions" slot="end">
                      <IonSelect
                        value={share.permission}
                        onIonChange={(e) =>
                          handleUpdatePermission(share, e.detail.value)
                        }
                        interface="popover"
                        className="permission-select"
                      >
                        <IonSelectOption value="view">
                          View Only
                        </IonSelectOption>
                        <IonSelectOption value="edit">Can Edit</IonSelectOption>
                        <IonSelectOption value="owner">Owner</IonSelectOption>
                      </IonSelect>

                      <IonButton
                        fill="clear"
                        color="danger"
                        onClick={() => handleRevokeShare(share)}
                      >
                        <IonIcon slot="icon-only" icon={trashOutline} />
                      </IonButton>
                    </div>
                  </IonItem>
                ))}
              </IonList>
            )}
          </div>
          )}

          {/* Sharing Visibility Toggle - Hide if budget is public */}
          {budget?.perm === 'owner' && !isPublic && (
            <div className="sharing-visibility-section">
              <IonList lines="full">
                <IonItem>
                  <IonLabel>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        marginRight: '16px',
                      }}
                    >
                      <h3>Show Full Sharing Details</h3>
                      <InfoPopover
                        content="Allow all shared users to see the complete list of who has access. When disabled (default), editors and viewers only see who shared with them."
                        triggerId="share-visibility-info"
                        iconSize={20}
                      />
                    </div>
                  </IonLabel>
                  <IonToggle
                    slot="end"
                    checked={shareVisibility}
                    onIonChange={(e) =>
                      handleToggleShareVisibility(e.detail.checked)
                    }
                  />
                </IonItem>
              </IonList>
            </div>
          )}

          {/* Public Budget Section */}
          {isPublic && (
            <div className="public-budget-section">
              <h3 className="section-title">
                <div
                  style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
                >
                  Public Access
                  {budget?.perm === 'owner' && (
                    <InfoPopover
                      content="Public budgets can be viewed by anyone with the link. Direct shares are removed when making a budget public. Use this for sharing with many people."
                      triggerId="public-budget-info"
                      iconSize={20}
                    />
                  )}
                </div>
              </h3>

              <div className="public-status">
                <div className="status-indicator public">
                  <IonIcon icon={globeOutline} />
                  <span>This budget is PUBLIC</span>
                </div>

                {/* Public Link Display */}
                <div className="public-link-section">
                  <IonLabel>
                    <h4 style={{ marginBottom: '8px', fontWeight: 600 }}>Share Link</h4>
                    <IonNote style={{ fontSize: '12px' }}>
                      Anyone with this link can view the budget
                    </IonNote>
                  </IonLabel>
                  <div className="link-display">
                    <div className="link-text">
                      <IonIcon icon={linkOutline} style={{ marginRight: '8px' }} />
                      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {`${window.location.origin}/budgets/${budget?.id}/public`}
                      </span>
                    </div>
                    <IonButton
                      fill="solid"
                      size="default"
                      onClick={handleCopyPublicLink}
                      style={{ marginTop: '8px' }}
                    >
                      <IonIcon slot="start" icon={copyOutline} />
                      Copy Link
                    </IonButton>
                  </div>
                </div>

                {/* Owner-only controls */}
                {budget?.perm === 'owner' && (
                  <IonButton
                    expand="block"
                    color="medium"
                    onClick={handleMakeBudgetPrivate}
                  >
                    <IonIcon slot="start" icon={lockClosedOutline} />
                    Make Private
                  </IonButton>
                )}

                {/* Non-owner info */}
                {budget?.perm !== 'owner' && (
                  <div className="non-owner-info">
                    <IonNote>
                      You have view-only access to this public budget.
                      Contact the budget owner to request edit access.
                    </IonNote>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Private Budget Section (for owners only) */}
          {!isPublic && budget?.perm === 'owner' && (
            <div className="public-budget-section">
              <h3 className="section-title">
                <div
                  style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
                >
                  Public Access
                  <InfoPopover
                    content="Public budgets can be viewed by anyone with the link. Direct shares are removed when making a budget public. Use this for sharing with many people."
                    triggerId="public-budget-info"
                    iconSize={20}
                  />
                </div>
              </h3>

              <div className="public-status">
                <div className="status-indicator private">
                  <IonIcon icon={lockClosedOutline} />
                  <span>This budget is PRIVATE</span>
                </div>
                <IonButton
                  expand="block"
                  color="warning"
                  onClick={handleMakeBudgetPublic}
                >
                  <IonIcon slot="start" icon={globeOutline} />
                  Make Public
                </IonButton>
              </div>
            </div>
          )}

          {/* Permission Info - Hide if budget is public */}
          {!isPublic && (
            <div className="permission-info">
              <IonNote>
                <strong>Permission Levels:</strong>
                <ul>
                  <li>
                    <strong>View Only:</strong> Can view budget data
                  </li>
                  <li>
                    <strong>Can Edit:</strong> Can view and modify budget data
                  </li>
                  <li>
                    <strong>Owner:</strong> Can edit, delete and share the budget
                    with others
                  </li>
                </ul>
              </IonNote>
            </div>
          )}
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};
