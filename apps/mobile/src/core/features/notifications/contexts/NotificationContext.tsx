/**
 * NotificationContext - Manages notification state and SSE subscription
 *
 * Provides:
 * - Real-time notification updates via SSE
 * - App update detection via backend (refreshed on SSE reconnect)
 * - Service worker update detection (backup mechanism)
 * - Badge animation state for new notifications
 * - Notification panel open/close state
 * - Methods to mark notifications as read
 * - Methods to respond to budget invites
 *
 * App Update Flow (Primary - SSE):
 * 1. CI/CD registers new version in app_updates table after deployment
 * 2. Backend deploy causes SSE connections to drop and reconnect
 * 3. On reconnect, we refresh notifications with currentVersion param
 * 4. Backend merges pending app_update into response if newer version exists
 * 5. If app_update found, trigger badge animation to alert user
 *
 * App Update Flow (Backup - Service Worker):
 * 1. On page load, browser checks if sw.js has changed
 * 2. If new SW detected, it installs and activates (vite-plugin-pwa autoUpdate)
 * 3. useRegisterSW hook detects the update via needRefresh state
 * 4. We trigger refreshNotifications to fetch app_update notification from backend
 * 5. Duplicate notifications are filtered out by existing version comparison logic
 */

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
} from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { notificationApi } from '@/services/api/entities/NotificationApiService';
import { getCurrentVersion, applyUpdate } from '@/core/utils/VersionUtils';
import type { Notification, InviteAction, NotificationResponseAction } from '@my-eb-app/shared/schemas';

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
   * Bulk respond to multiple budget invites (accept all or decline all)
   *
   * @param action - 'accept' or 'decline'
   * @param invites - Array of { notificationId, inviteId }
   */
  bulkRespondToInvites: (
    action: InviteAction,
    invites: Array<{ notificationId: string; inviteId: string }>
  ) => Promise<{ succeeded: number; failed: number }>;

  /**
   * Refresh notifications from the server
   */
  refreshNotifications: () => Promise<void>;

  /**
   * Clear badge animation
   */
  clearBadgeAnimation: () => void;

  /**
   * Trigger badge animation (bell icon rings)
   * Used when version check detects an update
   */
  triggerBadgeAnimation: () => void;

  /**
   * Apply app update by activating the new service worker and reloading.
   * This ensures the new cached assets are used after reload.
   */
  applyAppUpdate: () => Promise<void>;
}

const NotificationContext = createContext<NotificationContextType | undefined>(
  undefined
);

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { user } = useAuth();
  const { isUserSynced } = useApp();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [shouldAnimateBadge, setShouldAnimateBadge] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  // Track if we've done initial load
  const initialLoadDone = useRef(false);

  /**
   * Fetch notifications from the server
   * Includes current app version to merge pending app updates
   *
   * @param triggerAnimationOnAppUpdate - If true, triggers badge animation when app_update is found
   */
  const refreshNotifications = useCallback(async (triggerAnimationOnAppUpdate = false) => {
    if (!user) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }

    try {
      setIsLoading(true);
      const currentVersion = getCurrentVersion();
      console.log('[NotificationContext] Fetching notifications with version:', currentVersion);
      const response = await notificationApi.getNotifications(currentVersion);
      console.log('[NotificationContext] Received notifications:', {
        count: response.notifications.length,
        unreadCount: response.unreadCount,
        notifications: response.notifications.map(n => ({ id: n.id, type: n.type, readAt: n.readAt }))
      });

      // Filter out app_update notifications where the user already has the new version
      // This handles the case where browser cache served an old bundle when the notification was created,
      // but now the user has the new version (e.g., after a hard refresh)
      // Note: We intentionally do NOT dismiss these in the database - that would create a row per user per release
      const filteredNotifications = response.notifications.filter(n => {
        if (n.type === 'app_update') {
          const updateData = n.data as { newVersion?: string };
          if (updateData.newVersion === currentVersion) {
            console.log('[NotificationContext] Filtering out stale app_update notification - user already has version:', currentVersion);
            return false;
          }
        }
        return true;
      });

      // Adjust unread count if we filtered any app_update notifications
      const filteredCount = response.notifications.length - filteredNotifications.length;
      const adjustedUnreadCount = Math.max(0, response.unreadCount - filteredCount);

      setNotifications(filteredNotifications);
      setUnreadCount(adjustedUnreadCount);

      // Check for app_update notification and trigger animation if requested
      if (triggerAnimationOnAppUpdate) {
        const hasAppUpdate = filteredNotifications.some(n => n.type === 'app_update');
        if (hasAppUpdate) {
          console.log('[NotificationContext] App update found, triggering badge animation');
          setShouldAnimateBadge(true);
        }
      }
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
      let updated = [notification, ...prev];

      // When access is revoked, also mark any pending budget_invite for the same budget as actioned
      // This prevents stale invite notifications with Accept/Decline buttons that no longer work
      if (notification.type === 'access_revoked' && notification.data?.budgetId) {
        const budgetId = notification.data.budgetId as string;
        updated = updated.map((n) =>
          n.type === 'budget_invite' &&
          n.data?.budgetId === budgetId &&
          !n.actionedAt
            ? { ...n, actionedAt: new Date().toISOString() }
            : n
        );
      }

      // Maintain max 100
      if (updated.length > 100) {
        updated.pop();
      }
      return updated;
    });

    // Increment unread count
    setUnreadCount((prev) => prev + 1);

    // Trigger badge animation (bell icon will ring)
    setShouldAnimateBadge(true);
  }, []);

  /**
   * Subscribe to SSE notifications when user logs in
   * Wait for isUserSynced to ensure PostgreSQL user exists before making API calls
   */
  useEffect(() => {
    if (!user) {
      // Reset state on logout
      setNotifications([]);
      setUnreadCount(0);
      initialLoadDone.current = false;
      return;
    }

    // Wait for PostgreSQL user to be created/verified before fetching notifications
    // This prevents race conditions where notification fetch races with user creation
    if (!isUserSynced) {
      return;
    }

    // Initial load
    if (!initialLoadDone.current) {
      initialLoadDone.current = true;
      refreshNotifications();
    }

    // Subscribe to notification events from SSE
    // The backend will emit 'notification' event type with the new notification
    const unsubscribeNotification = dataSyncSSE.subscribe('notification', handleNewNotification);

    // Subscribe to app-update events from SSE
    // When a new version is deployed, CI/CD registers it and broadcasts via SSE
    const unsubscribeAppUpdate = dataSyncSSE.subscribe('app-update', async (event: { data: { version: string; releaseNotes?: string | null } }) => {
      console.log('[NotificationContext] App update event received:', event.data);
      // Refresh notifications to get the app_update notification from the backend
      // This ensures the notification has the proper format for display
      await refreshNotifications(true);
    });

    // Subscribe to SSE reconnection events
    // When backend deploys, SSE connections drop and reconnect
    // This is our fallback trigger to check for app updates (new version registered by CI/CD)
    const unsubscribeConnected = dataSyncSSE.subscribe('system.connected', async () => {
      console.log('[NotificationContext] SSE reconnected, refreshing notifications');
      // Pass true to trigger badge animation if app_update is found
      await refreshNotifications(true);
    });

    return () => {
      unsubscribeNotification();
      unsubscribeAppUpdate();
      unsubscribeConnected();
    };
  }, [user, isUserSynced, refreshNotifications, handleNewNotification]);

  /**
   * Service Worker update detection (backup mechanism)
   *
   * This provides redundancy for update detection in case:
   * - SSE connection is down when update is deployed
   * - User has the app open but disconnected during deploy
   * - Any other SSE delivery failure
   *
   * The SW checks for updates on every page load by comparing sw.js hashes.
   * When needRefresh becomes true, a new SW version is ready.
   *
   * updateServiceWorker(reloadPage) activates the waiting SW and optionally reloads.
   */
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegistered(registration) {
      console.log('[SW] Service worker registered:', registration?.scope);
    },
    onRegisterError(error) {
      console.error('[SW] Service worker registration failed:', error);
    },
  });

  // When SW detects an update, trigger notification refresh
  // This fetches the app_update notification from the backend
  // Duplicates are automatically filtered by existing version comparison logic
  useEffect(() => {
    if (needRefresh && user && isUserSynced) {
      console.log('[SW] New service worker ready, refreshing notifications');
      refreshNotifications(true);
    }
  }, [needRefresh, user, isUserSynced, refreshNotifications]);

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

        // Determine the response action for display
        const responseAction: NotificationResponseAction = action === 'accept'
          ? 'accepted'
          : blockUser
            ? 'declined_blocked'
            : 'declined';

        // Update notification as actioned locally (optimistic update)
        setNotifications((prev) =>
          prev.map((n) =>
            n.id === notificationId
              ? {
                  ...n,
                  readAt: n.readAt ?? new Date().toISOString(),
                  actionedAt: new Date().toISOString(),
                  responseAction,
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
   * Bulk respond to multiple budget invites
   */
  const bulkRespondToInvites = useCallback(
    async (
      action: InviteAction,
      invites: Array<{ notificationId: string; inviteId: string }>
    ): Promise<{ succeeded: number; failed: number }> => {
      try {
        const result = await notificationApi.bulkRespondToInvites(
          action,
          invites.map((i) => ({ inviteId: i.inviteId, notificationId: i.notificationId }))
        );

        // Determine the response action for display (bulk doesn't support blocking)
        const responseAction: NotificationResponseAction = action === 'accept' ? 'accepted' : 'declined';

        // Update notifications as actioned locally for succeeded ones
        const notificationIds = invites.map((i) => i.notificationId);
        setNotifications((prev) =>
          prev.map((n) =>
            notificationIds.includes(n.id)
              ? {
                  ...n,
                  readAt: n.readAt ?? new Date().toISOString(),
                  actionedAt: new Date().toISOString(),
                  responseAction,
                }
              : n
          )
        );

        // Update unread count
        const unreadCount = invites.filter((i) => {
          const notification = notifications.find((n) => n.id === i.notificationId);
          return notification && !notification.readAt;
        }).length;
        if (unreadCount > 0) {
          setUnreadCount((prev) => Math.max(0, prev - unreadCount));
        }

        return { succeeded: result.succeeded, failed: result.failed };
      } catch (error) {
        console.error('[NotificationContext] Failed to bulk respond to invites:', error);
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

  /**
   * Trigger badge animation
   */
  const triggerBadgeAnimation = useCallback(() => {
    setShouldAnimateBadge(true);
  }, []);

  /**
   * Apply app update by ensuring fresh assets are loaded.
   *
   * CRITICAL: With PWA service workers, a simple reload may serve cached old assets.
   * This function handles all scenarios to guarantee the user gets the new version.
   *
   * Scenarios handled:
   * 1. New SW is waiting (needRefresh=true): Activate it and reload
   * 2. New SW already active (autoUpdate took effect): Simple reload works
   * 3. Old SW still active (race condition): Unregister SW to bypass cache
   * 4. No SW (dev mode, first load): Simple reload works
   *
   * The safest approach: If there's no waiting SW to activate, unregister any
   * existing SW to guarantee we bypass precached content. The new page load
   * will register a fresh SW with the correct new assets.
   */
  const applyAppUpdate = useCallback(async () => {
    console.log('[NotificationContext] Applying app update...');

    // Case 1: New SW is waiting - activate it and reload
    // Note: With registerType='autoUpdate', this is rarely true because
    // skipWaiting causes immediate activation. But we handle it for safety.
    if (needRefresh) {
      console.log('[NotificationContext] Activating waiting service worker');
      updateServiceWorker(true);
      return;
    }

    // Case 2-4: No waiting SW
    // To handle the race condition where old SW might still be serving old cache,
    // we unregister all service workers before reloading. This guarantees:
    // - Fresh index.html from network (not precache)
    // - Fresh JS bundles with new __APP_VERSION__
    // - New SW will register on page load with correct assets
    console.log('[NotificationContext] Clearing service workers to ensure fresh assets');

    try {
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        if (registrations.length > 0) {
          console.log(`[NotificationContext] Unregistering ${registrations.length} service worker(s)`);
          await Promise.all(registrations.map(r => r.unregister()));
        }
      }
    } catch (error) {
      console.warn('[NotificationContext] Failed to unregister service workers:', error);
      // Continue with reload anyway - better to try than to leave user stuck
    }

    // Reload with cache-busting to fetch fresh assets from network
    applyUpdate();
  }, [needRefresh, updateServiceWorker]);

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
    bulkRespondToInvites,
    refreshNotifications,
    clearBadgeAnimation,
    triggerBadgeAnimation,
    applyAppUpdate,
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
