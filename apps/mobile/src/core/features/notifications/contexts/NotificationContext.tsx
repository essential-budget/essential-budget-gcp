/**
 * NotificationContext - Manages notification state and SSE subscription
 *
 * Provides:
 * - Real-time notification updates via SSE
 * - Badge animation state for new notifications
 * - Notification panel open/close state
 * - Methods to mark notifications as read
 * - Methods to respond to budget invites
 */

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
} from 'react';
import { toastController } from '@ionic/core';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { notificationApi } from '@/services/api/entities/NotificationApiService';
import type { Notification, InviteAction, NotificationType } from '@my-eb-app/shared/schemas';

/**
 * Get toast message for notification types that should show an immediate toast
 * Returns null for notification types that shouldn't show a toast
 */
function getToastMessage(notification: Notification): { message: string; color: string } | null {
  const data = notification.data as Record<string, unknown>;

  switch (notification.type as NotificationType) {
    case 'access_revoked':
      return {
        message: `Your access to "${data.budgetName}" was removed`,
        color: 'warning',
      };
    case 'access_changed': {
      const newPerm = data.newPermission as string;
      return {
        message: `Your access to "${data.budgetName}" changed to ${newPerm}`,
        color: 'primary',
      };
    }
    case 'budget_invite':
      return {
        message: `${data.inviterUsername} invited you to "${data.budgetName}"`,
        color: 'primary',
      };
    default:
      // Other notification types don't need an immediate toast
      return null;
  }
}

interface NotificationContextType {
  /**
   * All notifications for the current user
   */
  notifications: Notification[];

  /**
   * Number of unread notifications
   */
  unreadCount: number;

  /**
   * Whether the notification panel is open
   */
  isPanelOpen: boolean;

  /**
   * Whether the badge should animate (new notification arrived)
   */
  shouldAnimateBadge: boolean;

  /**
   * Loading state for notifications
   */
  isLoading: boolean;

  /**
   * Open the notification panel
   */
  openPanel: () => void;

  /**
   * Close the notification panel
   */
  closePanel: () => void;

  /**
   * Mark specific notifications as read
   */
  markAsRead: (notificationIds: string[]) => Promise<void>;

  /**
   * Mark all notifications as read
   */
  markAllAsRead: () => Promise<void>;

  /**
   * Respond to a budget invite
   *
   * @param notificationId - Notification ID to mark as actioned
   * @param inviteId - Budget invite/access ID to respond to
   * @param action - 'accept' or 'decline'
   * @param blockUser - If true, also block the inviter
   */
  respondToInvite: (
    notificationId: string,
    inviteId: string,
    action: InviteAction,
    blockUser?: boolean
  ) => Promise<void>;

  /**
   * Refresh notifications from the server
   */
  refreshNotifications: () => Promise<void>;

  /**
   * Clear badge animation
   */
  clearBadgeAnimation: () => void;
}

const NotificationContext = createContext<NotificationContextType | undefined>(
  undefined
);

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [shouldAnimateBadge, setShouldAnimateBadge] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  // Track if we've done initial load
  const initialLoadDone = useRef(false);

  /**
   * Fetch notifications from the server
   */
  const refreshNotifications = useCallback(async () => {
    if (!user) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }

    try {
      setIsLoading(true);
      console.log('[NotificationContext] Fetching notifications...');
      const response = await notificationApi.getNotifications();
      console.log('[NotificationContext] Received notifications:', {
        count: response.notifications.length,
        unreadCount: response.unreadCount,
        notifications: response.notifications.map(n => ({ id: n.id, type: n.type, readAt: n.readAt }))
      });
      setNotifications(response.notifications);
      setUnreadCount(response.unreadCount);
    } catch (error) {
      console.error('[NotificationContext] Failed to fetch notifications:', error);
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  /**
   * Handle new notification from SSE
   * The SSE service passes the entire event object, not just data
   */
  const handleNewNotification = useCallback(async (event: { data: { notification: Notification } }) => {
    const notification = event.data?.notification;

    if (!notification) {
      console.error('[NotificationContext] Received notification event without notification data:', event);
      return;
    }

    setNotifications((prev) => {
      // Add to beginning of list, maintain max 100
      const updated = [notification, ...prev];
      if (updated.length > 100) {
        updated.pop();
      }
      return updated;
    });

    // Increment unread count
    setUnreadCount((prev) => prev + 1);

    // Trigger badge animation
    setShouldAnimateBadge(true);

    // Show toast for important notifications
    const toastInfo = getToastMessage(notification);
    if (toastInfo) {
      const toast = await toastController.create({
        message: toastInfo.message,
        duration: 4000,
        color: toastInfo.color,
        position: 'top',
        buttons: [
          {
            text: 'View',
            side: 'end',
            handler: () => {
              // Open notification panel
              setIsPanelOpen(true);
            },
          },
        ],
      });
      await toast.present();
    }
  }, []);

  /**
   * Subscribe to SSE notifications when user logs in
   */
  useEffect(() => {
    if (!user) {
      // Reset state on logout
      setNotifications([]);
      setUnreadCount(0);
      initialLoadDone.current = false;
      return;
    }

    // Initial load
    if (!initialLoadDone.current) {
      initialLoadDone.current = true;
      refreshNotifications();
    }

    // Subscribe to notification events from SSE
    // The backend will emit 'notification' event type with the new notification
    const unsubscribe = dataSyncSSE.subscribe('notification', handleNewNotification);

    return () => {
      unsubscribe();
    };
  }, [user, refreshNotifications, handleNewNotification]);

  /**
   * Open the notification panel
   */
  const openPanel = useCallback(() => {
    setIsPanelOpen(true);
    // Clear badge animation when panel is opened
    setShouldAnimateBadge(false);
  }, []);

  /**
   * Close the notification panel
   */
  const closePanel = useCallback(() => {
    setIsPanelOpen(false);
  }, []);

  /**
   * Mark specific notifications as read
   */
  const markAsRead = useCallback(async (notificationIds: string[]) => {
    if (notificationIds.length === 0) return;

    try {
      await notificationApi.markAsRead(notificationIds);

      // Update local state
      setNotifications((prev) =>
        prev.map((n) =>
          notificationIds.includes(n.id)
            ? { ...n, readAt: new Date().toISOString() }
            : n
        )
      );

      // Update unread count
      setUnreadCount((prev) => Math.max(0, prev - notificationIds.length));
    } catch (error) {
      console.error('[NotificationContext] Failed to mark as read:', error);
      throw error;
    }
  }, []);

  /**
   * Mark all notifications as read
   */
  const markAllAsRead = useCallback(async () => {
    const unreadIds = notifications
      .filter((n) => !n.readAt)
      .map((n) => n.id);

    if (unreadIds.length > 0) {
      await markAsRead(unreadIds);
    }
  }, [notifications, markAsRead]);

  /**
   * Respond to a budget invite
   */
  const respondToInvite = useCallback(
    async (
      notificationId: string,
      inviteId: string,
      action: InviteAction,
      blockUser?: boolean
    ) => {
      try {
        // Pass notificationId so backend can mark the correct notification as actioned
        await notificationApi.respondToInvite(inviteId, action, blockUser, notificationId);

        // Update notification as actioned locally (optimistic update)
        setNotifications((prev) =>
          prev.map((n) =>
            n.id === notificationId
              ? {
                  ...n,
                  readAt: n.readAt ?? new Date().toISOString(),
                  actionedAt: new Date().toISOString(),
                }
              : n
          )
        );

        // Update unread count if notification was unread
        const notification = notifications.find((n) => n.id === notificationId);
        if (notification && !notification.readAt) {
          setUnreadCount((prev) => Math.max(0, prev - 1));
        }
      } catch (error) {
        console.error('[NotificationContext] Failed to respond to invite:', error);
        throw error;
      }
    },
    [notifications]
  );

  /**
   * Clear badge animation
   */
  const clearBadgeAnimation = useCallback(() => {
    setShouldAnimateBadge(false);
  }, []);

  const value: NotificationContextType = {
    notifications,
    unreadCount,
    isPanelOpen,
    shouldAnimateBadge,
    isLoading,
    openPanel,
    closePanel,
    markAsRead,
    markAllAsRead,
    respondToInvite,
    refreshNotifications,
    clearBadgeAnimation,
  };

  return (
    <NotificationContext.Provider value={value}>
      {children}
    </NotificationContext.Provider>
  );
};

/**
 * Hook to access notification context
 */
export const useNotifications = (): NotificationContextType => {
  const context = useContext(NotificationContext);
  if (context === undefined) {
    throw new Error('useNotifications must be used within a NotificationProvider');
  }
  return context;
};
