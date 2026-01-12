import { useEffect, useState, useCallback, useRef } from 'react';
import {
  IonButton,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonNote,
  IonSpinner,
  useIonAlert,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import { EBToggle } from '@/core/components/EBToggle';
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
  ACCESS_TYPE,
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

type AccessLevel = 'private' | 'shared' | 'public';

/**
 * Derive the access level from budget.acc field
 * Falls back to deprecated isShr/isPub flags for backward compatibility
 */
function getAccessLevel(budget: Budget): AccessLevel {
  // Prefer new acc field if present
  if (budget.acc !== undefined) {
    switch (budget.acc) {
      case ACCESS_TYPE.PUBLIC:
        return 'public';
      case ACCESS_TYPE.SHARED:
        return 'shared';
      case ACCESS_TYPE.PRIVATE:
      default:
        return 'private';
    }
  }
  // Fallback to deprecated flags
  if ((budget as any).isPub) return 'public';
  if ((budget as any).isShr) return 'shared';
  return 'private';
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
  // Key to force IonSelect re-render when needed (e.g., after alert cancellation)
  const [selectKey, setSelectKey] = useState(0);

  // Local access level state for optimistic updates
  // Initialize from budget and sync when budget prop changes
  const [localAccessLevel, setLocalAccessLevel] = useState<AccessLevel>(() =>
    getAccessLevel(budget),
  );

  // Sync local state when budget prop changes (e.g., from SSE updates)
  useEffect(() => {
    setLocalAccessLevel(getAccessLevel(budget));
  }, [budget.acc, (budget as any).isShr, (budget as any).isPub]);

  // Use local state for rendering
  const accessLevel = localAccessLevel;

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
          a.shared_with_email
            .toLowerCase()
            .localeCompare(b.shared_with_email.toLowerCase()),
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

  // Load shares and initialize visibility on mount
  useEffect(() => {
    if (budget?.id && isOwner) {
      loadShares();
    }
    if (budget?.id) {
      setShareVisibility((budget as any).shrVis || false);
    }
  }, [budget?.id, isOwner, loadShares]);

  // Track if we're currently loading to avoid duplicate SSE-triggered refreshes
  const isLoadingRef = useRef(false);

  // Subscribe to SSE budget updates to refresh shares when invite status changes
  useEffect(() => {
    if (!budget?.id || !isOwner) return;

    const handleBudgetUpdate = (event: {
      entityId?: string;
      operation?: string;
    }) => {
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
  const executeShareBudget = async (
    email: string,
    permission: PermissionLevel,
  ) => {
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
        (s) =>
          s.permission === 'owner' && s.shared_with_user_id !== currentUserId,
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
    const isPendingNotAccepted =
      share.shared_with_user_id && !share.accepted_at;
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

  /**
   * Handle access level changes from the selector.
   * Uses dedicated API endpoints for each access level change.
   * The backend handles revoking shares when making public (legal requirement).
   */
  const handleAccessLevelChange = async (newLevel: AccessLevel) => {
    if (!budget?.id || newLevel === accessLevel) return;

    const nonOwnerShares = shares.filter((s) => s.permission !== 'owner');
    const shareCount = nonOwnerShares.length;

    // Transition to PRIVATE
    if (newLevel === 'private') {
      if (shareCount > 0) {
        const userWord = shareCount === 1 ? 'user' : 'users';
        presentAlert({
          header: 'Make Private?',
          message:
            `This will immediately revoke access for ${shareCount} ${userWord} currently sharing this budget.\n\n` +
            'If you share again later, you will need to re-invite them.',
          buttons: [
            {
              text: 'Cancel',
              role: 'cancel',
              handler: () => setSelectKey((k) => k + 1),
            },
            {
              text: 'Make Private',
              role: 'destructive',
              handler: async () => {
                // Optimistic update
                setLocalAccessLevel('private');
                try {
                  // Revoke shares first
                  for (const share of nonOwnerShares) {
                    if (share.shared_with_user_id) {
                      await budgetTrackerService.revokeShare(
                        budget.id,
                        share.shared_with_user_id,
                      );
                    } else {
                      await budgetTrackerService.revokeShare(
                        budget.id,
                        share.shared_with_email,
                      );
                    }
                  }
                  await budgetTrackerService.makeBudgetPrivate(budget.id);
                  await budgetTrackerService.reloadSelectedBudget();
                  await budgetTrackerService.reloadAccounts();
                  setShares(shares.filter((s) => s.permission === 'owner'));
                  presentToast({
                    message: 'Budget is now private',
                    duration: 2000,
                    color: 'success',
                  });
                } catch (err: any) {
                  // Revert on error
                  setLocalAccessLevel(accessLevel);
                  setSelectKey((k) => k + 1);
                  presentToast({
                    message: err?.message || 'Failed to make private',
                    duration: 3000,
                    color: 'danger',
                  });
                }
              },
            },
          ],
        });
      } else if (accessLevel === 'public') {
        // Coming from public - show confirmation about losing public access
        presentAlert({
          header: 'Make Budget Private?',
          message:
            'This budget will no longer be publicly accessible. The public link will stop working and anyone who saved this budget from the public link will lose access.',
          buttons: [
            {
              text: 'Cancel',
              role: 'cancel',
              handler: () => setSelectKey((k) => k + 1),
            },
            {
              text: 'Make Private',
              handler: async () => {
                setLocalAccessLevel('private');
                try {
                  await budgetTrackerService.makeBudgetPrivate(budget.id);
                  await budgetTrackerService.reloadSelectedBudget();
                  await budgetTrackerService.reloadAccounts();
                  presentToast({
                    message: 'Budget is now private',
                    duration: 2000,
                    color: 'success',
                  });
                } catch (err: any) {
                  setLocalAccessLevel(accessLevel);
                  setSelectKey((k) => k + 1);
                  presentToast({
                    message: err?.message || 'Failed to make private',
                    duration: 3000,
                    color: 'danger',
                  });
                }
              },
            },
          ],
        });
      } else {
        // Coming from shared with no non-owner shares - just update
        // Optimistic update
        setLocalAccessLevel('private');
        try {
          await budgetTrackerService.makeBudgetPrivate(budget.id);
          await budgetTrackerService.reloadSelectedBudget();
          await budgetTrackerService.reloadAccounts();
          presentToast({
            message: 'Budget is now private',
            duration: 2000,
            color: 'success',
          });
        } catch (err: any) {
          // Revert on error
          setLocalAccessLevel(accessLevel);
          setSelectKey((k) => k + 1);
          presentToast({
            message: err?.message || 'Failed to make private',
            duration: 3000,
            color: 'danger',
          });
        }
      }
      return;
    }

    // Transition to SHARED
    if (newLevel === 'shared') {
      // If coming from public, show confirmation about losing public access
      if (accessLevel === 'public') {
        presentAlert({
          header: 'Switch to Shared Access?',
          message:
            'This budget will no longer be publicly accessible. The public link will stop working and anyone who saved this budget from the public link will lose access. You can then invite specific users to share with.',
          buttons: [
            {
              text: 'Cancel',
              role: 'cancel',
              handler: () => setSelectKey((k) => k + 1),
            },
            {
              text: 'Switch to Shared',
              handler: async () => {
                setLocalAccessLevel('shared');
                try {
                  await budgetTrackerService.makeBudgetShared(budget.id);
                  await budgetTrackerService.reloadSelectedBudget();
                  await budgetTrackerService.reloadAccounts();
                  if (isOwner) {
                    loadShares();
                  }
                  presentToast({
                    message:
                      'Budget is now shared. You can add users to share with.',
                    duration: 2000,
                    color: 'success',
                  });
                } catch (err: any) {
                  setLocalAccessLevel(accessLevel);
                  setSelectKey((k) => k + 1);
                  presentToast({
                    message: err?.message || 'Failed to change access level',
                    duration: 3000,
                    color: 'danger',
                  });
                }
              },
            },
          ],
        });
        return;
      }

      // Coming from private - no confirmation needed
      setLocalAccessLevel('shared');
      try {
        await budgetTrackerService.makeBudgetShared(budget.id);
        await budgetTrackerService.reloadSelectedBudget();
        await budgetTrackerService.reloadAccounts();
        if (isOwner) {
          loadShares();
        }
        presentToast({
          message: 'Sharing enabled - you can now add users',
          duration: 2000,
          color: 'success',
        });
      } catch (err: any) {
        // Revert on error
        setLocalAccessLevel(accessLevel);
        setSelectKey((k) => k + 1);
        presentToast({
          message: err?.message || 'Failed to enable sharing',
          duration: 3000,
          color: 'danger',
        });
      }
      return;
    }

    // Transition to PUBLIC
    if (newLevel === 'public') {
      // Check for Plaid data
      if ((budget as any).plaid) {
        presentAlert({
          header: 'Cannot Make Public',
          message:
            'This budget contains bank data imported from Plaid and cannot be made public due to legal restrictions.',
          buttons: [{ text: 'OK', role: 'cancel' }],
        });
        setSelectKey((k) => k + 1);
        return;
      }

      // Shared budgets cannot be made public (legal risk: data entered by
      // shared users could be published without their consent)
      // The Public option is disabled in the UI, but check here for defense-in-depth
      if (shares.length > 1) {
        setSelectKey((k) => k + 1);
        return;
      }

      // Check for username
      if (!hasUsername) {
        presentAlert({
          header: 'Username Required',
          message:
            'To make a budget public, you need to create a username in your profile settings first.',
          buttons: [
            {
              text: 'Cancel',
              role: 'cancel',
              handler: () => setSelectKey((k) => k + 1),
            },
            {
              text: 'Create Username',
              handler: () => {
                setSelectKey((k) => k + 1);
                onOpenProfileEdit();
              },
            },
          ],
        });
        return;
      }

      let message: string;
      let confirmText: string;

      // Agreement clause for publishing content (in separate paragraph, ALL CAPS for emphasis)
      const agreementClause =
        'BY MAKING THIS BUDGET PUBLIC, YOU CONFIRM THAT YOU HAVE THE RIGHT TO PUBLISH ALL CONTENT INCLUDED AND THAT IT DOES NOT CONTAIN PRIVATE INFORMATION OF OTHERS WITHOUT THEIR CONSENT.';

      // Privacy protections explanation (always shown)
      const privacyInfo =
        'To protect your privacy, account names will be shown as generic types (e.g., "Checking", "Savings") and bank merchant names on items will be hidden from viewers.';

      if (shareCount > 0) {
        const userWord = shareCount === 1 ? 'user' : 'users';
        message = `Making this budget public will REVOKE access for ${shareCount} ${userWord} currently sharing this budget. Public budgets cannot have direct shares - they are accessible to anyone with the link (read-only).\n\n${privacyInfo}\n\n${agreementClause}`;
        confirmText = 'Revoke Access & Make Public';
      } else {
        message = `This budget will become publicly visible to anyone with the link (read-only). ${privacyInfo}\n\n${agreementClause}`;
        confirmText = 'Make Public';
      }

      presentAlert({
        header: 'Make Budget Public',
        message,
        cssClass: 'make-public-alert',
        buttons: [
          {
            text: 'Cancel',
            role: 'cancel',
            handler: () => setSelectKey((k) => k + 1),
          },
          {
            text: confirmText,
            role: shareCount > 0 ? 'destructive' : undefined,
            handler: async () => {
              // Optimistic update
              setLocalAccessLevel('public');
              try {
                // Backend handles revoking non-owner shares when making public
                await budgetTrackerService.makeBudgetPublic(budget.id);
                await budgetTrackerService.reloadSelectedBudget();
                await budgetTrackerService.reloadAccounts();
                await loadShares(false);
                if (shareCount > 0) {
                  presentToast({
                    message: `Budget is now public. ${shareCount} ${shareCount === 1 ? 'share was' : 'shares were'} revoked.`,
                    duration: 3000,
                    color: 'warning',
                  });
                } else {
                  presentToast({
                    message: 'Budget is now public',
                    duration: 2000,
                    color: 'success',
                  });
                }
              } catch (err: any) {
                // Revert on error
                setLocalAccessLevel(accessLevel);
                setSelectKey((k) => k + 1);
                presentToast({
                  message: err?.message || 'Failed to make public',
                  duration: 3000,
                  color: 'danger',
                });
              }
            },
          },
        ],
      });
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
      {/* Sharing container - Owner only */}
      {isOwner && (
        <div className="sharing-container">
          <IonNote className="autosave-indicator">
            Changes apply immediately
          </IonNote>

          {/* Budget Access Section */}
          <div className="current-shares-section">
            {/* Access Level Selector Row */}
            <div className="access-level-row">
              <div className="access-level-label-with-info">
                <span className="access-level-label">Access Level</span>
                <InfoPopover
                  content={
                    <div>
                      <strong>Access Levels:</strong>
                      <ul style={{ margin: '8px 0 0 0', paddingLeft: '20px' }}>
                        <li style={{ margin: '6px 0' }}>
                          <strong>Private:</strong> Only you can access
                        </li>
                        <li style={{ margin: '6px 0' }}>
                          <strong>Shared:</strong> Invite specific users with
                          View, Edit, or Owner permissions
                        </li>
                        <li style={{ margin: '6px 0' }}>
                          <strong>Public:</strong> Anyone with the link can view
                          (read-only)
                        </li>
                      </ul>
                    </div>
                  }
                  triggerId="budget-access-info"
                  iconSize={18}
                />
              </div>

              {/* Spacer */}
              <div style={{ flex: 1 }} />

              <IonSelect
                key={selectKey}
                value={accessLevel}
                onIonChange={(e) => handleAccessLevelChange(e.detail.value)}
                interface="alert"
                interfaceOptions={{ header: 'Access Level' }}
                className="access-level-select"
                disabled={(budget as any).plaid && accessLevel !== 'public'}
              >
                <IonSelectOption value="private">Private</IonSelectOption>
                <IonSelectOption value="shared">Shared</IonSelectOption>
                {/* Disable Public option if budget has Plaid data or is shared */}
                <IonSelectOption
                  value="public"
                  disabled={(budget as any).plaid || shares.length > 1}
                >
                  Public
                </IonSelectOption>
              </IonSelect>
            </div>

            {/* Plaid warning - show when budget has Plaid data */}
            {(budget as any).plaid && accessLevel !== 'public' && (
              <IonNote color="warning" className="plaid-warning">
                This budget contains bank data imported from Plaid and cannot be
                made public.
              </IonNote>
            )}

            {/* Shared budget notice - show when budget is shared */}
            {shares.length > 1 && !(budget as any).plaid && (
              <IonNote color="medium" className="shared-public-notice">
                Shared budgets cannot be made public.
              </IonNote>
            )}

            {/* Username required warning for public */}
            {!hasUsername && accessLevel !== 'public' && (
              <IonNote color="medium" className="username-required-notice">
                To make this budget public, first{' '}
                <span
                  onClick={onOpenProfileEdit}
                  style={{
                    color: 'var(--ion-color-primary)',
                    cursor: 'pointer',
                    textDecoration: 'underline',
                  }}
                >
                  create a username
                </span>
                .
              </IonNote>
            )}

            {/* PRIVATE: Simple message */}
            {accessLevel === 'private' && (
              <IonNote color="medium" className="private-access-note">
                Only you can access this budget.
              </IonNote>
            )}

            {/* SHARED: User list and controls */}
            {accessLevel === 'shared' && (
              <>
                {/* Share list header with count and add button */}
                <div className="shares-header-row">
                  <span className="share-count-badge">
                    {shares.length} of {BUDGET_SHARING_LIMITS.MAX_SHARED_USERS}
                  </span>
                  <div style={{ flex: 1 }} />
                  {shares.length < BUDGET_SHARING_LIMITS.MAX_SHARED_USERS &&
                    !isAddingShare && (
                      <IconButton
                        ionIcon={addOutline}
                        onClick={handleStartAddShare}
                        ariaLabel="Add new share"
                        className="add-share-button"
                        style={{ color: 'var(--ion-color-primary)' }}
                      />
                    )}
                </div>

                {/* Limit reached notice */}
                {shares.length >= BUDGET_SHARING_LIMITS.MAX_SHARED_USERS && (
                  <div className="limit-reached-notice">
                    <IonNote color="warning">
                      You can share with up to{' '}
                      {BUDGET_SHARING_LIMITS.MAX_SHARED_USERS} users. To allow
                      unlimited viewers, make this budget public.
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
                            interface="alert"
                            interfaceOptions={{ header: 'Permission' }}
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
                              <IconButton
                                ionIcon={checkmarkOutline}
                                onClick={handleShareBudget}
                                disabled={!newShare.email.trim()}
                                ariaLabel="Save share"
                                className="share-action-btn"
                              />
                              <IconButton
                                ionIcon={closeOutline}
                                onClick={handleCancelAddShare}
                                ariaLabel="Cancel"
                                className="share-action-btn"
                              />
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
                            interface="alert"
                            interfaceOptions={{ header: 'Permission' }}
                            className="permission-select"
                            disabled={
                              !share.shared_with_user_id ||
                              (share.permission === 'owner' &&
                                share.shared_with_user_id !== currentUserId)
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
                            {share.shared_by_user_id ===
                            share.shared_with_user_id ? (
                              <Icon
                                ionIcon={bulbOutline}
                                color="var(--ion-color-primary)"
                                ariaLabel="Creator"
                              />
                            ) : share.accepted_at ? (
                              <Icon
                                ionIcon={checkmarkCircle}
                                color="var(--ion-color-success)"
                                ariaLabel="Accepted"
                              />
                            ) : (
                              <Icon
                                ionIcon={timeOutline}
                                color="var(--ion-color-warning)"
                                ariaLabel="Pending"
                              />
                            )}
                          </div>

                          <IconButton
                            icon="Trash"
                            onClick={() => handleRevokeShare(share)}
                            ariaLabel="Remove share"
                            className="share-delete-btn"
                            disabled={
                              share.permission === 'owner' &&
                              share.accepted_at !== null &&
                              share.accepted_at !== undefined &&
                              (share.shared_with_user_id !== currentUserId ||
                                shareOwnerCount === 1)
                            }
                            title={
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
                                  : share.permission === 'owner' &&
                                      !share.accepted_at
                                    ? 'Cancel pending owner invitation'
                                    : undefined
                            }
                            style={{ color: 'var(--ion-color-primary)' }}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Sharing Visibility Toggle */}
                <div className="toggle-row share-visibility-row">
                  <div className="toggle-label">
                    <span>Show Full Sharing Details</span>
                    <InfoPopover
                      content="Allow all shared users to see the complete list of who has access. When disabled (default), editors and viewers only see who shared with them."
                      triggerId="share-visibility-info"
                      iconSize={20}
                    />
                  </div>
                  <EBToggle
                    checked={shareVisibility}
                    onIonChange={(e) =>
                      handleToggleShareVisibility(e.detail.checked)
                    }
                  />
                </div>
              </>
            )}

            {/* PUBLIC: Link and moderation notice */}
            {accessLevel === 'public' && (
              <>
                <IonNote color="medium" className="moderation-info">
                  Edits to this budget may take longer due to moderation
                  requirements.
                </IonNote>
                <div className="toggle-row public-link-row">
                  <Icon
                    ionIcon={copyOutline}
                    color="var(--ion-color-primary)"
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
              </>
            )}
          </div>
        </div>
      )}

      {/* Leave Budget Section - Non-owners only (outside sharing-container) */}
      {!isOwner && (
        <div className="leave-budget-section">
          <IonButton
            fill="clear"
            color="warning"
            className="leave-budget-button"
            onClick={handleLeaveBudget}
          >
            <Icon slot="start" ionIcon={exitOutline} />
            Leave Budget
          </IonButton>
          <IonNote color="medium" className="leave-budget-note">
            You will need to be re-invited to rejoin this budget.
          </IonNote>
        </div>
      )}
    </div>
  );
};
