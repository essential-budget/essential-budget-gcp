/**
 * useBulkInviteActions - Hook for Accept All / Decline All invite operations
 *
 * Extracts common logic from NotificationPanel and NotificationsPage
 * to avoid code duplication per CLAUDE.md guidelines.
 */

import { useMemo, useState, useCallback } from 'react';
import { useIonAlert } from '@ionic/react';
import { useNotifications } from '../contexts/NotificationContext';
import { useAppToast } from '@/core/hooks/useAppToast';
import type { Notification, BudgetInviteData } from '@my-eb-app/shared/schemas';

interface UseBulkInviteActionsResult {
  /** Pending invite notifications (not actioned) */
  pendingInvites: Notification[];
  /** Whether a bulk operation is in progress */
  isBulkLoading: boolean;
  /** Accept all pending invites */
  handleAcceptAll: () => Promise<void>;
  /** Decline all pending invites (with confirmation) */
  handleDeclineAll: () => void;
}

export function useBulkInviteActions(): UseBulkInviteActionsResult {
  const { notifications, bulkRespondToInvites } = useNotifications();
  const [presentAlert] = useIonAlert();
  const { present: presentToast } = useAppToast();
  const [isBulkLoading, setIsBulkLoading] = useState(false);

  // Get pending invite notifications (not actioned)
  const pendingInvites = useMemo(() => {
    if (!notifications) return [];
    return notifications.filter(
      (n) => n.type === 'budget_invite' && !n.actionedAt
    );
  }, [notifications]);

  const handleAcceptAll = useCallback(async () => {
    setIsBulkLoading(true);
    try {
      const invites = pendingInvites.map((n) => ({
        notificationId: n.id,
        inviteId: (n.data as BudgetInviteData).inviteId,
      }));
      const result = await bulkRespondToInvites('accept', invites);
      presentToast({
        message: `Accepted ${result.succeeded} invite${result.succeeded !== 1 ? 's' : ''}`,
        duration: 2000,
        color: 'success',
      });
    } catch (error) {
      console.error('Failed to accept all invites:', error);
      presentToast({
        message: 'Failed to accept invites',
        duration: 3000,
        color: 'danger',
      });
    } finally {
      setIsBulkLoading(false);
    }
  }, [pendingInvites, bulkRespondToInvites, presentToast]);

  const handleDeclineAll = useCallback(() => {
    presentAlert({
      header: 'Decline All Invites',
      message: `Decline all ${pendingInvites.length} pending invites?`,
      buttons: [
        {
          text: 'Cancel',
          role: 'cancel',
        },
        {
          text: 'Decline All',
          role: 'destructive',
          handler: async () => {
            setIsBulkLoading(true);
            try {
              const invites = pendingInvites.map((n) => ({
                notificationId: n.id,
                inviteId: (n.data as BudgetInviteData).inviteId,
              }));
              const result = await bulkRespondToInvites('decline', invites);
              presentToast({
                message: `Declined ${result.succeeded} invite${result.succeeded !== 1 ? 's' : ''}`,
                duration: 2000,
                color: 'success',
              });
            } catch (error) {
              console.error('Failed to decline all invites:', error);
              presentToast({
                message: 'Failed to decline invites',
                duration: 3000,
                color: 'danger',
              });
            } finally {
              setIsBulkLoading(false);
            }
          },
        },
      ],
    });
  }, [pendingInvites, bulkRespondToInvites, presentAlert, presentToast]);

  return {
    pendingInvites,
    isBulkLoading,
    handleAcceptAll,
    handleDeclineAll,
  };
}
