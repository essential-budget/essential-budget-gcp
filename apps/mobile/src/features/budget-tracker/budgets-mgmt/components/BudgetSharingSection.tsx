import { useEffect, useState, useCallback, useRef } from 'react';
import {
  IonInput,
  IonSelect,
  IonSelectOption,
  IonButton,
  IonIcon,
  IonNote,
  IonSpinner,
  IonToggle,
  useIonAlert,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import {
  checkmarkCircle,
  checkmarkOutline,
  closeOutline,
  addOutline,
  copyOutline,
  timeOutline,
  bulbOutline,
  exitOutline,
} from 'ionicons/icons';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import type {
  BudgetShareResponse,
  PermissionLevel,
} from '@my-eb-app/shared/schemas';
import {
  ShareBudgetRequestSchema,
  BudgetIdParamSchema,
} from '@my-eb-app/shared/schemas';
import { BUDGET_SHARING_LIMITS } from '@my-eb-app/shared';
import FormError from '@/core/components/FormError';
import InfoPopover from '@/core/components/InfoPopover';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { dataSyncSSE } from '@/services/DataSyncSSEService';

interface NewShareForm {
  email: string;
  permission: PermissionLevel;
}

interface BudgetSharingSectionProps {
  budget: Budget;
  isOwner: boolean;
  hasUsername: boolean;
  currentUserId: string | undefined;
  onOpenProfileEdit: () => void;
  onLeaveBudget?: () => void;
}

export const BudgetSharingSection: React.FC<BudgetSharingSectionProps> = ({
  budget,
  isOwner,
  hasUsername,
  currentUserId,
  onOpenProfileEdit,
  onLeaveBudget,
}) => {
  const { present: presentToast } = useAppToast();
  const [presentAlert] = useIonAlert();
  const { budgetTrackerService } = useApp();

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
  const [isShared, setIsShared] = useState(false);
  const [isPublic, setIsPublic] = useState(false);
  const [toggleKey, setToggleKey] = useState(0);

  // Computed sharing values
  const shareOwnerCount = shares.filter((s) => s.permission === 'owner').length;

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

  // Load shares when component mounts (owner only)
  const loadShares = useCallback(
    async (showLoading = true) => {
      if (!budget?.id || !isOwner) return;

      if (showLoading) {
        setIsLoadingShares(true);
      }
      setShareError(null);

      try {
        const budgetShares = await budgetTrackerService.getBudgetShares(
          budget.id,
        );
        // Sort shares alphabetically by email address
        const sortedShares = [...budgetShares].sort((a, b) =>
          a.shared_with_email.toLowerCase().localeCompare(b.shared_with_email.toLowerCase())
        );
        setShares(sortedShares);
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
    [budget?.id, isOwner, budgetTrackerService, presentToast],
  );

  // Load shares and initialize state on mount
  useEffect(() => {
    if (budget?.id && isOwner) {
      loadShares();
    }
    if (budget?.id) {
      const initialShareVisibility = (budget as any).shrVis || false;
      const initialIsShared = (budget as any).isShr || false;
      const initialIsPublic = (budget as any).isPub || false;
      setShareVisibility(initialShareVisibility);
      setIsShared(initialIsShared);
      setIsPublic(initialIsPublic);
    }
  }, [budget?.id, isOwner, loadShares]);

  // Track if we're currently loading to avoid duplicate SSE-triggered refreshes
  const isLoadingRef = useRef(false);

  // Subscribe to SSE budget updates to refresh shares when invite status changes
  useEffect(() => {
    if (!budget?.id || !isOwner) return;

    const handleBudgetUpdate = (event: { entityId?: string; operation?: string }) => {
      // Only refresh if this is an update for our budget
      if (event.entityId === budget.id && event.operation === 'updated') {
        // Avoid triggering refresh if we're already loading
        if (!isLoadingRef.current) {
          isLoadingRef.current = true;
          loadShares(false).finally(() => {
            isLoadingRef.current = false;
          });
        }
      }
    };

    const unsubscribe = dataSyncSSE.subscribe('budget', handleBudgetUpdate);

    return () => {
      unsubscribe();
    };
  }, [budget?.id, isOwner, loadShares]);

  // Helper: Execute the share budget operation
  const executeShareBudget = async (email: string, permission: PermissionLevel) => {
    if (!budget?.id) return;

    setIsSavingShare(true);
    setShareError(null);

    try {
      await budgetTrackerService.shareBudget(budget.id, email, permission);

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

    const { email, permission } = shareValidation.data;

    // Show confirmation dialog for Owner permission
    if (permission === 'owner') {
      presentAlert({
        header: 'Grant Owner Access',
        message:
          'Owners have full control over this budget, including the ability to delete it, remove other users (except other owners), and make it public.\n\nOnce granted, you cannot revoke owner access — they would need to remove themselves.\n\nAre you sure you want to grant owner access?',
        buttons: [
          {
            text: 'Cancel',
            role: 'cancel',
          },
          {
            text: 'Grant Owner Access',
            handler: () => executeShareBudget(email, permission),
          },
        ],
      });
      return;
    }

    // For view/edit, proceed directly
    await executeShareBudget(email, permission);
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

  // Helper: Execute the permission update
  const executeUpdatePermission = async (
    share: BudgetShareResponse,
    newPermission: PermissionLevel,
  ) => {
    if (!budget?.id || !share.shared_with_user_id) return;

    const oldPermission = share.permission;

    // Optimistic update - immediately show the new permission
    setShares((prevShares) =>
      prevShares.map((s) =>
        s.id === share.id ? { ...s, permission: newPermission } : s,
      ),
    );

    try {
      await budgetTrackerService.updateSharePermission(
        budget.id,
        share.shared_with_user_id,
        newPermission,
      );

      // Reload shares to sync with server (without showing loading spinner)
      await loadShares(false);
    } catch (err: any) {
      console.error('Failed to update permission:', err);

      // Revert optimistic update on error
      setShares((prevShares) =>
        prevShares.map((s) =>
          s.id === share.id ? { ...s, permission: oldPermission } : s,
        ),
      );

      presentToast({
        message: err?.message || 'Failed to update permission',
        duration: 3000,
        color: 'danger',
      });
    }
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

    // Skip if permission hasn't changed
    if (share.permission === newPermission) return;

    // Check if owner is demoting themselves
    const isDemotingSelf =
      share.permission === 'owner' &&
      share.shared_with_user_id === currentUserId &&
      newPermission !== 'owner';

    if (isDemotingSelf) {
      // Check if there are other owners
      const otherOwners = shares.filter(
        (s) => s.permission === 'owner' && s.shared_with_user_id !== currentUserId
      );

      if (otherOwners.length === 0) {
        // No other owners - don't allow demotion
        presentAlert({
          header: 'Cannot Change Permission',
          message:
            'You are the only owner of this budget. You must promote another user to owner before you can change your own permission level.',
          buttons: [{ text: 'OK', role: 'cancel' }],
        });
        return;
      }

      // There are other owners - show confirmation
      const permissionLabel = newPermission === 'view' ? 'Viewer' : 'Editor';
      presentAlert({
        header: 'Change Your Permission?',
        message:
          `You are about to change your permission from Owner to ${permissionLabel}.\n\n` +
          'You will no longer be able to:\n' +
          '• Manage sharing settings\n' +
          '• Delete this budget\n' +
          '• Make it public or private\n\n' +
          'Another owner would need to restore your owner access.',
        buttons: [
          {
            text: 'Cancel',
            role: 'cancel',
          },
          {
            text: `Change to ${permissionLabel}`,
            role: 'destructive',
            handler: () => executeUpdatePermission(share, newPermission),
          },
        ],
      });
      return;
    }

    // Show confirmation dialog when promoting to Owner
    if (newPermission === 'owner') {
      presentAlert({
        header: 'Promote to Owner',
        message: `Promoting ${share.shared_with_email} to Owner gives them full control over this budget, including the ability to delete it, remove other users (except other owners), and make it public.\n\nOnce promoted, you cannot revoke their owner access — they would need to remove themselves.\n\nAre you sure you want to promote them to Owner?`,
        buttons: [
          {
            text: 'Cancel',
            role: 'cancel',
          },
          {
            text: 'Promote to Owner',
            handler: () => executeUpdatePermission(share, newPermission),
          },
        ],
      });
      return;
    }

    // For view/edit, proceed directly
    await executeUpdatePermission(share, newPermission);
  };

  const handleRevokeShare = async (share: BudgetShareResponse) => {
    if (!budget?.id || !validateBudgetId(budget.id)) return;

    // Determine if the invite is pending (not yet accepted)
    // For pending shares with no user_id, use email-based revoke
    const isPendingNoUser = !share.shared_with_user_id;
    // For pending shares with user_id but no accepted_at, use user_id-based revoke
    const isPendingNotAccepted = share.shared_with_user_id && !share.accepted_at;
    const isPending = isPendingNoUser || isPendingNotAccepted;

    // Build contextual header and message
    let header: string;
    let message: string;
    let confirmText: string;

    if (isPending && share.permission === 'owner') {
      header = 'Cancel Owner Invitation';
      message = `Cancel the pending owner invitation for ${share.shared_with_email}? They have not yet accepted, so their owner access will be revoked.`;
      confirmText = 'Cancel Invitation';
    } else if (isPending) {
      header = 'Cancel Invitation';
      message = `Cancel invitation for ${share.shared_with_email}?`;
      confirmText = 'Cancel Invitation';
    } else {
      header = 'Revoke Access';
      message = `Remove access for ${share.shared_with_email}?`;
      confirmText = 'Revoke';
    }

    presentAlert({
      header,
      message,
      buttons: [
        {
          text: 'Cancel',
          role: 'cancel',
        },
        {
          text: confirmText,
          role: 'destructive',
          handler: async () => {
            // Check if user is removing themselves
            const isRemovingSelf = share.shared_with_user_id === currentUserId;

            try {
              if (isPendingNoUser) {
                // No user_id yet - use email-based revoke
                await budgetTrackerService.revokeShare(
                  budget.id,
                  share.shared_with_email,
                );
              } else {
                // Has user_id - use user_id-based revoke
                await budgetTrackerService.revokeShare(
                  budget.id,
                  share.shared_with_user_id!,
                );
              }

              // Only reload shares if user didn't remove themselves
              // (if they removed themselves, they no longer have access to load shares)
              if (!isRemovingSelf) {
                await loadShares(false);
              }
              // Note: If user removed themselves, SSE will handle the budget disappearing from their list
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
    if (!budget?.id) return;

    // Optimistically update UI
    setShareVisibility(enabled);

    try {
      // Update budget with new visibility setting
      const updatedBudget = { ...budget, shrVis: enabled } as Budget;
      await budgetTrackerService.saveBudget(updatedBudget);
      presentToast({
        message: enabled
          ? 'Full sharing details now visible to all'
          : 'Sharing details now limited to owners only',
        duration: 2000,
        color: 'success',
      });
    } catch (err: any) {
      // Revert on error
      setShareVisibility(!enabled);
      console.error('Failed to update share visibility:', err);
      presentToast({
        message: err?.message || 'Failed to update sharing visibility',
        duration: 3000,
        color: 'danger',
      });
    }
  };

  // Execute the actual sharing toggle after confirmation
  const executeToggleSharing = async (enabled: boolean) => {
    if (!budget?.id) return;

    // Optimistically update UI
    setIsShared(enabled);

    try {
      // When disabling sharing, revoke all non-owner shares first
      if (!enabled) {
        const nonOwnerShares = shares.filter((s) => s.permission !== 'owner');

        // Revoke each non-owner share
        for (const share of nonOwnerShares) {
          if (share.shared_with_user_id) {
            await budgetTrackerService.revokeShare(budget.id, share.shared_with_user_id);
          } else {
            // Pending invite without user_id - use email
            await budgetTrackerService.revokeShare(budget.id, share.shared_with_email);
          }
        }
      }

      // Update budget with new sharing setting
      // When disabling, also reset shrCnt to 0 since all non-owner shares are revoked
      const updatedBudget = {
        ...budget,
        isShr: enabled,
        ...(enabled ? {} : { shrCnt: 0 }),
      } as Budget;
      await budgetTrackerService.saveBudget(updatedBudget);

      // If enabling sharing, load the shares list
      if (enabled && isOwner) {
        loadShares();
      } else if (!enabled) {
        // Clear shares list after disabling (only owner remains)
        setShares(shares.filter((s) => s.permission === 'owner'));
      }

      presentToast({
        message: enabled
          ? 'Sharing enabled - you can now add users'
          : 'Sharing disabled - budget is now private',
        duration: 2000,
        color: 'success',
      });
    } catch (err: any) {
      // Revert on error
      setIsShared(!enabled);
      // Reload shares to get correct state
      await loadShares(false);
      console.error('Failed to update sharing setting:', err);
      presentToast({
        message: err?.message || 'Failed to update sharing setting',
        duration: 3000,
        color: 'danger',
      });
    }
  };

  const handleToggleSharing = async (enabled: boolean) => {
    if (!budget?.id) return;

    // When enabling, no confirmation needed
    if (enabled) {
      await executeToggleSharing(enabled);
      return;
    }

    // When disabling, check if there are other users
    // Guard against currentUserId being undefined - if undefined, don't count any as "other"
    const otherOwners = shares.filter(
      (s) => s.permission === 'owner' &&
             currentUserId !== undefined &&
             s.shared_with_user_id !== currentUserId
    );
    const nonOwnerUsers = shares.filter((s) => s.permission !== 'owner');
    const hasOtherOwners = otherOwners.length > 0;
    const hasOtherUsers = nonOwnerUsers.length > 0 || hasOtherOwners;

    // If there are other owners, don't allow disabling sharing
    if (hasOtherOwners) {
      presentAlert({
        header: 'Cannot Disable Sharing',
        message:
          'This budget has other owners. You cannot disable sharing while other owners have access.\n\n' +
          'To make this budget private, you can:\n' +
          '• Remove non-owner users (editors/viewers) individually\n' +
          '• Other owners must remove themselves\n' +
          '• Or you can remove yourself from the budget',
        buttons: [{
          text: 'OK',
          role: 'cancel',
          handler: () => {
            // Force toggle to re-render with original state
            setTimeout(() => {
              setIsShared(true);
              setToggleKey((k) => k + 1);
            }, 0);
          },
        }],
      });
      return;
    }

    // If there are other users (editors/viewers only), show confirmation
    if (hasOtherUsers) {
      const userCount = nonOwnerUsers.length;
      const userWord = userCount === 1 ? 'user' : 'users';

      presentAlert({
        header: 'Disable Sharing?',
        message:
          `This will immediately revoke access for ${userCount} ${userWord} currently sharing this budget.\n\n` +
          'If you enable sharing again later, you will need to re-invite them.',
        buttons: [
          {
            text: 'Cancel',
            role: 'cancel',
            handler: () => {
              // Force toggle to re-render with original state
              setTimeout(() => {
                setIsShared(true);
                setToggleKey((k) => k + 1);
              }, 0);
            },
          },
          {
            text: 'Disable Sharing',
            role: 'destructive',
            handler: () => executeToggleSharing(false),
          },
        ],
      });
      return;
    }

    // No other users, proceed directly
    await executeToggleSharing(enabled);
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

    presentAlert({
      header: 'Make Budget Private',
      message:
        'This budget will no longer be publicly accessible. Your existing shares will be preserved - owners, editors, and viewers will still have access.',
      buttons: [
        {
          text: 'Cancel',
          role: 'cancel',
          handler: () => {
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
            try {
              await budgetTrackerService.makeBudgetPrivate(budget.id);
              setIsPublic(false);
            } catch (err: any) {
              console.error('Failed to make budget private:', err);
              presentToast({
                message: err?.message || 'Failed to make budget private',
                duration: 3000,
                color: 'danger',
              });
              setIsPublic(true);
            }
          },
        },
      ],
    });
  };

  const handleTogglePublicAccess = (checked: boolean) => {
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

  const handleLeaveBudget = () => {
    if (!budget?.id) return;

    presentAlert({
      header: 'Leave Budget',
      message: `Are you sure you want to leave "${budget.nm}"? You will need to be re-invited to rejoin.`,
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
              await budgetTrackerService.leaveBudget(budget.id);
              presentToast({
                message: 'You have left the budget',
                duration: 2000,
                color: 'success',
              });
              // Close the modal after leaving
              onLeaveBudget?.();
            } catch (err: any) {
              console.error('Failed to leave budget:', err);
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

  return (
    <div className="budget-sharing-modal">
      <div className="sharing-container">
        <IonNote className="autosave-indicator">
          Changes apply immediately
        </IonNote>

        {/* Budget Access Section - Owner only */}
        {isOwner && (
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

                {/* Share count badge - only show when sharing is enabled */}
                {isShared && (
                  <span className="share-count-badge">
                    {shares.length} of{' '}
                    {BUDGET_SHARING_LIMITS.MAX_SHARED_USERS}
                  </span>
                )}

                {/* Add button - only show for owners when not at limit and not already adding */}
                {isShared &&
                  isOwner &&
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

            {/* Toggle and user list in one container */}
            <div className="sharing-toggle-container">
              <div className={`toggle-row sharing-toggle-row ${isShared ? 'has-content-below' : ''}`}>
                <div className="toggle-label">
                  <span>Enable sharing</span>
                  <InfoPopover
                    content="Share this budget with specific people. Each user can be assigned View Only, Edit, or Owner permissions."
                    triggerId="invite-users-info"
                    iconSize={20}
                  />
                </div>
                <IonToggle
                  key={toggleKey}
                  checked={isShared}
                  onIonChange={(e) => handleToggleSharing(e.detail.checked)}
                />
              </div>

              {/* Sharing enabled - show user list */}
              {isShared && (
                <>
                  {/* Limit reached notice */}
                  {isOwner &&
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
                                  onClick={handleShareBudget}
                                  disabled={!newShare.email.trim()}
                                  className="share-action-btn"
                                >
                                  <IonIcon
                                    slot="icon-only"
                                    icon={checkmarkOutline}
                                  />
                                </IonButton>
                                <IonButton
                                  fill="clear"
                                  onClick={handleCancelAddShare}
                                  className="share-action-btn"
                                >
                                  <IonIcon slot="icon-only" icon={closeOutline} />
                                </IonButton>
                              </>
                            )}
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
                            <div className="share-user-info">
                              <h3>{share.shared_with_email}</h3>
                            </div>

                            <IonSelect
                              value={share.permission}
                              onIonChange={(e) =>
                                handleUpdatePermission(share, e.detail.value)
                              }
                              interface="popover"
                              className="permission-select"
                              disabled={
                                !share.shared_with_user_id ||
                                (share.permission === 'owner' && share.shared_with_user_id !== currentUserId)
                              }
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

                            <div className="share-status">
                              {share.shared_by_user_id === share.shared_with_user_id ? (
                                // Creator - shared with themselves
                                <IonIcon
                                  icon={bulbOutline}
                                  color="primary"
                                  title="Creator"
                                />
                              ) : share.accepted_at ? (
                                <IonIcon
                                  icon={checkmarkCircle}
                                  color="success"
                                  title="Accepted"
                                />
                              ) : (
                                <IonIcon
                                  icon={timeOutline}
                                  color="warning"
                                  title="Pending"
                                />
                              )}
                            </div>

                            {/*
                              Delete button rules:
                              - Pending invitations (not accepted): Always allow deletion (even for owner invites)
                              - Accepted owners: Only current user can remove themselves, and only if not the last owner
                              - Other accepted shares: Always allow deletion
                            */}
                            <IonButton
                              fill="clear"
                              color="primary"
                              onClick={() => handleRevokeShare(share)}
                              className="share-delete-btn"
                              disabled={
                                // Only disable for ACCEPTED owners (pending owner invites can be cancelled)
                                share.permission === 'owner' &&
                                share.accepted_at !== null &&
                                share.accepted_at !== undefined &&
                                (share.shared_with_user_id !== currentUserId || shareOwnerCount === 1)
                              }
                              title={
                                // Only show tooltip for accepted owners
                                share.permission === 'owner' &&
                                share.accepted_at !== null &&
                                share.accepted_at !== undefined &&
                                share.shared_with_user_id !== currentUserId
                                  ? 'Cannot remove other owners'
                                  : share.permission === 'owner' &&
                                      share.accepted_at !== null &&
                                      share.accepted_at !== undefined &&
                                      shareOwnerCount === 1
                                    ? 'Cannot leave: you are the only owner'
                                    : share.permission === 'owner' && !share.accepted_at
                                      ? 'Cancel pending owner invitation'
                                      : undefined
                              }
                            >
                              <IonIcon
                                slot="icon-only"
                                className="lucide-icon"
                                src="/assets/icons/trash.svg"
                              />
                            </IonButton>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Sharing Visibility Toggle - inside container */}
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
                </>
              )}
            </div>
          </div>
        )}

        {/* Public Access Section - Owner only */}
        {isOwner && (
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

            {/* Requires username for public access */}
            {!hasUsername && (
              <div className="public-access-rows">
                <IonNote
                  color="medium"
                  style={{
                    display: 'block',
                    textAlign: 'center',
                    padding: '16px 0',
                  }}
                >
                  To enable public access, create a username in your profile
                  settings.
                </IonNote>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'center',
                    paddingBottom: '8px',
                  }}
                >
                  <IonButton
                    fill="outline"
                    size="small"
                    onClick={onOpenProfileEdit}
                  >
                    Create Username
                  </IonButton>
                </div>
              </div>
            )}

            {hasUsername && (
              <div className="public-access-rows">
                <div className="toggle-row public-toggle-row">
                  <span className="toggle-label">
                    {isPublic
                      ? 'Anyone with the link can view'
                      : 'Allow public read-only access'}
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
                  <IonNote color="medium" className="moderation-info">
                    Edits to this budget may take longer due to moderation
                    requirements.
                  </IonNote>
                )}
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
          </div>
        )}

        {/* Leave Budget Section - Non-owners only */}
        {!isOwner && (
          <div className="leave-budget-section">
            <IonButton
              fill="outline"
              color="warning"
              expand="block"
              onClick={handleLeaveBudget}
            >
              <IonIcon slot="start" icon={exitOutline} />
              Leave Budget
            </IonButton>
            <IonNote color="medium" className="leave-budget-note">
              You will need to be re-invited to rejoin this budget.
            </IonNote>
          </div>
        )}
      </div>
    </div>
  );
};
