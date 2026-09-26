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
  useMemo,
  useRef,
} from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { notificationApi } from '@/services/api/entities/NotificationApiService';
import { pushApi } from '@/services/api/entities/PushApiService';
import { getCurrentVersion, applyUpdate } from '@/core/utils/VersionUtils';
import { useAppToast } from '@/core/hooks/useAppToast';
import { requestNavigation } from '@/core/utils/navigation-requests';
import { getNotificationToastMessage } from '../utils/notification-toast';
import { notificationDestination } from '../utils/notificationPresentation';
import { resolveChannelPref } from '@my-eb-app/shared';
import type {
  Notification,
  InviteAction,
  NotificationResponseAction,
  NotificationPrefs,
  UpdateNotificationPrefs,
} from '@my-eb-app/shared/schemas';

/**
 * What the backend sends on the 'notification' SSE channel
 * (NotificationChangeEvent in apps/backend/src/types/events.ts): one new
 * notification, or a bulk removal the client must refetch. `reason` stays a
 * string so a reason this build does not know is ignored, not misread.
 */
type NotificationSseEvent =
  | { operation?: 'created'; data: { notification: Notification } }
  | { operation: 'deleted'; data: { reason: string; budgetId: string } };

/**
 * Where the notification list stands, derived from the list and the last
 * load error (never stored on its own, so it cannot disagree with them):
 * - `ready`: a list has loaded (it may be empty). A later background refresh
 *   that fails keeps the loaded list on screen.
 * - `error`: nothing has loaded and the last attempt failed. Consumers show
 *   the error with a Retry, never the empty state and never a spinner.
 * - `loading`: nothing has loaded and no attempt has failed yet (or a retry
 *   is in flight: each attempt clears the previous error when it starts).
 */
export type NotificationLoadStatus = 'loading' | 'ready' | 'error';

export function deriveNotificationLoadStatus(
  notifications: Notification[] | null,
  notificationError: string | null,
): NotificationLoadStatus {
  if (notifications !== null) return 'ready';
  return notificationError ? 'error' : 'loading';
}

interface NotificationContextType {
  /**
   * All notifications for the current user (null = not yet loaded)
   */
  notifications: Notification[] | null;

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
   * The one load status every consumer reads (panel, page, home card): see
   * `NotificationLoadStatus`.
   */
  loadStatus: NotificationLoadStatus;

  /**
   * Last notification load error. Cleared when the next attempt starts, so a
   * retry reads as `loading` until it settles.
   */
  notificationError: string | null;

  /**
   * Open the notification panel. When the list failed to load, opening it
   * also retries (a double open coalesces onto the one in-flight fetch).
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
    blockUser?: boolean,
  ) => Promise<void>;

  /**
   * Bulk respond to multiple budget invites (accept all or decline all)
   *
   * @param action - 'accept' or 'decline'
   * @param invites - Array of { notificationId, inviteId }
   */
  bulkRespondToInvites: (
    action: InviteAction,
    invites: Array<{ notificationId: string; inviteId: string }>,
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

  /**
   * Alert preferences (toast/push per type, digest settings). null until
   * loaded; alerts fall back to the channel-matrix defaults meanwhile.
   * Preferences control alerts only, never the page listing or badge.
   */
  prefs: NotificationPrefs | null;

  /**
   * Partially update alert preferences (settings screen).
   */
  updatePrefs: (updates: UpdateNotificationPrefs) => Promise<NotificationPrefs>;
}

const NotificationContext = createContext<NotificationContextType | undefined>(
  undefined,
);

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { user } = useAuth();
  const { isPostgresUserReady } = useApp();
  // Use null to distinguish "not yet loaded" from "loaded but empty"
  const [notifications, setNotifications] = useState<Notification[] | null>(
    null,
  );
  const [unreadCount, setUnreadCount] = useState(0);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [shouldAnimateBadge, setShouldAnimateBadge] = useState(false);
  const [notificationError, setNotificationError] = useState<string | null>(
    null,
  );
  // Alert preferences. The SSE handler reads them through a ref so the
  // subscription callback never holds a stale closure.
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const prefsRef = useRef<NotificationPrefs | null>(null);
  prefsRef.current = prefs;
  const { present: presentToast } = useAppToast();
  // The signed-in user as of the latest render. A fetch started for one user
  // must not publish its list or its error after sign-out or an account
  // switch (AGENTS.md rule 9: ignore stale responses from an earlier user).
  const currentUidRef = useRef<string | null>(null);
  currentUidRef.current = user?.uid ?? null;

  // Track if we've done initial load
  const initialLoadDone = useRef(false);
  // Timestamp of the last *successful* fetch. Used by the `system.connected`
  // guard to skip the refetch that otherwise fires immediately after the
  // mount-fetch (initial SSE handshake produces a redundant fetch of the
  // same data). Only set on success; a failed mount-fetch leaves this at 0
  // so the `system.connected` handler still fires as a retry.
  const lastSuccessfulRefreshAt = useRef(0);
  // Promise for the currently in-flight refresh, if any. Lets the
  // `system.connected` handler *wait* for an overlapping mount-fetch and
  // skip its own fetch if the mount-fetch succeeded — closing the race
  // window where `system.connected` fires before the mount-fetch resolves.
  const inFlightRefresh = useRef<Promise<boolean> | null>(null);

  /**
   * Fetch notifications from the server
   * Includes current app version to merge pending app updates
   *
   * @param triggerAnimationOnAppUpdate - If true, triggers badge animation when app_update is found
   * @returns true if the fetch succeeded, false otherwise.
   */
  const refreshNotifications = useCallback(
    async (triggerAnimationOnAppUpdate = false): Promise<boolean> => {
      if (!user) {
        setNotifications(null);
        setUnreadCount(0);
        setNotificationError(null);
        return false;
      }

      // Coalesce concurrent callers — they'd be fetching identical data.
      if (inFlightRefresh.current) {
        return inFlightRefresh.current;
      }

      const requestUid = user.uid;
      const isCurrentUser = () => currentUidRef.current === requestUid;

      const doFetch = async (): Promise<boolean> => {
        // A new attempt clears the previous failure: with nothing loaded yet
        // the status reads `loading` (spinner) until this attempt settles.
        // With a list loaded the status stays `ready` either way.
        setNotificationError(null);
        try {
          const currentVersion = getCurrentVersion();
          const response =
            await notificationApi.getNotifications(currentVersion);
          if (!isCurrentUser()) return false;

          // Filter out app_update notifications where the user already has the new version
          // This handles the case where browser cache served an old bundle when the notification was created,
          // but now the user has the new version (e.g., after a hard refresh)
          // Note: We intentionally do NOT dismiss these in the database - that would create a row per user per release
          const filteredNotifications = response.notifications.filter((n) => {
            if (n.type === 'app_update') {
              const updateData = n.data as { newVersion?: string };
              if (updateData.newVersion === currentVersion) {
                return false;
              }
            }
            return true;
          });

          // Adjust unread count if we filtered any app_update notifications
          const filteredCount =
            response.notifications.length - filteredNotifications.length;
          const adjustedUnreadCount = Math.max(
            0,
            response.unreadCount - filteredCount,
          );

          setNotifications(filteredNotifications);
          setUnreadCount(adjustedUnreadCount);
          setNotificationError(null);
          lastSuccessfulRefreshAt.current = Date.now();

          // Check for app_update notification and trigger animation if requested
          if (triggerAnimationOnAppUpdate) {
            const hasAppUpdate = filteredNotifications.some(
              (n) => n.type === 'app_update',
            );
            if (hasAppUpdate) {
              setShouldAnimateBadge(true);
            }
          }
          return true;
        } catch (error) {
          console.error(
            '[NotificationContext] Failed to fetch notifications:',
            error,
          );
          if (isCurrentUser()) {
            setNotificationError('Notifications could not load. Try again.');
          }
          return false;
        }
      };

      const promise = doFetch();
      inFlightRefresh.current = promise;
      try {
        return await promise;
      } finally {
        if (inFlightRefresh.current === promise) {
          inFlightRefresh.current = null;
        }
      }
    },
    [user],
  );

  /**
   * Handle a notification SSE event. The SSE service passes the entire event
   * object, not just data.
   *
   * `deleted` with reason `budget-deleted`: a budget was deleted, and the
   * server removed every notification about it (and pruned it from bill
   * digests). No row is delivered, so the list is refetched: no toast, no
   * badge change beyond what the refetched unread count says. Budget SSE
   * events are deliberately NOT listened to here: revoking access also sends
   * one, and revocation must leave the list alone.
   */
  const handleNotificationEvent = useCallback(
    async (event: NotificationSseEvent) => {
      if (event.operation === 'deleted') {
        if (event.data?.reason !== 'budget-deleted') return;
        // A fetch already in flight may have read the list before the server
        // removed the rows, and refreshNotifications would coalesce onto it.
        // Wait for it, then fetch again. Its own `finally` clears the ref
        // before this continuation runs (it awaited the promise first).
        const inFlight = inFlightRefresh.current;
        if (inFlight) await inFlight;
        await refreshNotifications();
        return;
      }

      const notification = event.data?.notification;

      if (!notification) {
        console.error(
          '[NotificationContext] Received notification event without notification data:',
          event,
        );
        return;
      }

      setNotifications((prev) => {
        // If not yet loaded, start with empty array
        let updated = [notification, ...(prev ?? [])];

        // When access is revoked, also mark any pending budget_invite for the same budget as actioned
        // This prevents stale invite notifications with Accept/Decline buttons that no longer work
        if (
          notification.type === 'access_revoked' &&
          notification.data?.budgetId
        ) {
          const budgetId = notification.data.budgetId as string;
          updated = updated.map((n) =>
            n.type === 'budget_invite' &&
            n.data?.budgetId === budgetId &&
            !n.actionedAt
              ? { ...n, actionedAt: new Date().toISOString() }
              : n,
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

      // In-app alert: a toast when the type's inApp channel is on (channel
      // matrix defaults apply while prefs are loading or unset). The row and
      // badge above are unconditional; the pref controls the toast only.
      // View navigates via the bridge: this provider mounts above the
      // router, so it cannot call useNavigation itself.
      if (
        resolveChannelPref(notification.type, prefsRef.current?.types).inApp
      ) {
        presentToast({
          message: getNotificationToastMessage(notification),
          color: 'medium',
          duration: 3000,
          buttons: [
            {
              text: 'View',
              // Per type (R11): a support reply opens its own thread, every
              // other type opens the notifications list.
              handler: () =>
                requestNavigation(notificationDestination(notification)),
            },
          ],
        });
      }
    },
    [presentToast, refreshNotifications],
  );

  /**
   * Subscribe to SSE notifications when user logs in
   * Wait for isPostgresUserReady to ensure PostgreSQL user exists before making API calls
   */
  useEffect(() => {
    if (!user) {
      // Reset state on logout
      setNotifications(null);
      setUnreadCount(0);
      setPrefs(null);
      setNotificationError(null); // No failure carries over to the next user
      initialLoadDone.current = false;
      lastSuccessfulRefreshAt.current = 0;
      // The next user's first load must not coalesce onto a fetch that was
      // started for this one (its result is dropped by the user check).
      inFlightRefresh.current = null;
      return;
    }

    // Wait for PostgreSQL user to be created/verified before fetching notifications
    // This prevents race conditions where notification fetch races with user creation
    if (!isPostgresUserReady) {
      return;
    }

    // Initial load — pass true so an existing app_update notification animates
    // the badge on first load. This also lets us skip the redundant
    // `system.connected` refetch that fires immediately after the initial SSE
    // handshake (see the guard below).
    if (!initialLoadDone.current) {
      initialLoadDone.current = true;
      refreshNotifications(true);

      // Load alert prefs once per login. Non-fatal: until they arrive (or
      // if this fails) alerts use the channel-matrix defaults.
      pushApi
        .getPrefs()
        .then(setPrefs)
        .catch((error) => {
          console.warn(
            '[NotificationContext] Failed to load alert prefs:',
            error,
          );
        });
    }

    // Subscribe to notification events from SSE: a new notification
    // ('created') or a bulk removal to refetch ('deleted')
    const unsubscribeNotification = dataSyncSSE.subscribe(
      'notification',
      handleNotificationEvent,
    );

    // Subscribe to app-update events from SSE
    // When a new version is deployed, CI/CD registers it and broadcasts via SSE
    const unsubscribeAppUpdate = dataSyncSSE.subscribe(
      'app-update',
      async () => {
        // Refresh notifications to get the app_update notification from the backend
        // This ensures the notification has the proper format for display
        await refreshNotifications(true);
      },
    );

    // Subscribe to SSE reconnection events
    // When backend deploys, SSE connections drop and reconnect
    // This is our fallback trigger to check for app updates (new version registered by CI/CD).
    //
    // Dedupe strategy — two distinct cases matter:
    //
    //  1. Race: SSE `system.connected` fires WHILE the mount-fetch is still
    //     in flight. `lastSuccessfulRefreshAt` is still 0 here, so a plain
    //     timestamp guard wouldn't catch it. We instead wait for the
    //     in-flight refresh, and skip only if it succeeded. If the
    //     mount-fetch failed, we fall through and refetch as the intended
    //     retry.
    //
    //  2. Just-finished: mount-fetch resolved milliseconds ago; the timestamp
    //     guard catches this and skips.
    //
    // Later reconnects (network blip, post-deploy) land outside the window
    // and outside any in-flight refresh, so they run normally.
    const SYSTEM_CONNECTED_SKIP_WINDOW_MS = 3000;
    const unsubscribeConnected = dataSyncSSE.subscribe(
      'system.connected',
      async () => {
        if (inFlightRefresh.current) {
          const succeeded = await inFlightRefresh.current;
          if (succeeded) return;
        }
        const sinceLastRefresh = Date.now() - lastSuccessfulRefreshAt.current;
        if (sinceLastRefresh < SYSTEM_CONNECTED_SKIP_WINDOW_MS) {
          return;
        }
        await refreshNotifications(true);
      },
    );

    return () => {
      unsubscribeNotification();
      unsubscribeAppUpdate();
      unsubscribeConnected();
    };
  }, [
    user,
    isPostgresUserReady,
    refreshNotifications,
    handleNotificationEvent,
  ]);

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
    onRegisterError(error) {
      console.error('[SW] Service worker registration failed:', error);
    },
  });

  // When SW detects an update, trigger notification refresh
  // This fetches the app_update notification from the backend
  // Duplicates are automatically filtered by existing version comparison logic
  useEffect(() => {
    if (needRefresh && user && isPostgresUserReady) {
      refreshNotifications(true);
    }
  }, [needRefresh, user, isPostgresUserReady, refreshNotifications]);

  const loadStatus = deriveNotificationLoadStatus(
    notifications,
    notificationError,
  );

  /**
   * Open the notification panel. After a failed load, opening it is also the
   * retry: the user asked to see the list, so fetch it again rather than show
   * the stale failure. Two quick opens share one request (`inFlightRefresh`).
   */
  const openPanel = useCallback(() => {
    setIsPanelOpen(true);
    // Clear badge animation when panel is opened
    setShouldAnimateBadge(false);
    if (loadStatus === 'error') {
      void refreshNotifications();
    }
  }, [loadStatus, refreshNotifications]);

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
      setNotifications(
        (prev) =>
          prev?.map((n) =>
            notificationIds.includes(n.id)
              ? { ...n, readAt: new Date().toISOString() }
              : n,
          ) ?? null,
      );

      // Update unread count
      setUnreadCount((prev) => Math.max(0, prev - notificationIds.length));
    } catch (error) {
      console.error('[NotificationContext] Failed to mark as read:', error);
      throw error;
    }
  }, []);

  /**
   * Mark all notifications as read. The app-update row is deliberately
   * excluded (D-008): it is synthesized unread on every fetch until the
   * update is applied, so marking it read here would only pretend to clear
   * it until the next refetch. It stays visibly unread until you update.
   */
  const markAllAsRead = useCallback(async () => {
    if (!notifications) return;
    const unreadIds = notifications
      .filter((n) => !n.readAt && n.type !== 'app_update')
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
      blockUser?: boolean,
    ) => {
      try {
        // Pass notificationId so backend can mark the correct notification as actioned
        await notificationApi.respondToInvite(
          inviteId,
          action,
          blockUser,
          notificationId,
        );

        // Determine the response action for display
        const responseAction: NotificationResponseAction =
          action === 'accept'
            ? 'accepted'
            : blockUser
              ? 'declined_blocked'
              : 'declined';

        // Update notification as actioned locally (optimistic update)
        setNotifications(
          (prev) =>
            prev?.map((n) =>
              n.id === notificationId
                ? {
                    ...n,
                    readAt: n.readAt ?? new Date().toISOString(),
                    actionedAt: new Date().toISOString(),
                    responseAction,
                  }
                : n,
            ) ?? null,
        );

        // Update unread count if notification was unread
        const notification = notifications?.find(
          (n) => n.id === notificationId,
        );
        if (notification && !notification.readAt) {
          setUnreadCount((prev) => Math.max(0, prev - 1));
        }
      } catch (error) {
        console.error(
          '[NotificationContext] Failed to respond to invite:',
          error,
        );
        throw error;
      }
    },
    [notifications],
  );

  /**
   * Bulk respond to multiple budget invites
   */
  const bulkRespondToInvites = useCallback(
    async (
      action: InviteAction,
      invites: Array<{ notificationId: string; inviteId: string }>,
    ): Promise<{ succeeded: number; failed: number }> => {
      try {
        const result = await notificationApi.bulkRespondToInvites(
          action,
          invites.map((i) => ({
            inviteId: i.inviteId,
            notificationId: i.notificationId,
          })),
        );

        // Determine the response action for display (bulk doesn't support blocking)
        const responseAction: NotificationResponseAction =
          action === 'accept' ? 'accepted' : 'declined';

        // Update notifications as actioned locally for succeeded ones
        const notificationIds = invites.map((i) => i.notificationId);
        setNotifications(
          (prev) =>
            prev?.map((n) =>
              notificationIds.includes(n.id)
                ? {
                    ...n,
                    readAt: n.readAt ?? new Date().toISOString(),
                    actionedAt: new Date().toISOString(),
                    responseAction,
                  }
                : n,
            ) ?? null,
        );

        // Update unread count
        const unreadCount = invites.filter((i) => {
          const notification = notifications?.find(
            (n) => n.id === i.notificationId,
          );
          return notification && !notification.readAt;
        }).length;
        if (unreadCount > 0) {
          setUnreadCount((prev) => Math.max(0, prev - unreadCount));
        }

        return { succeeded: result.succeeded, failed: result.failed };
      } catch (error) {
        console.error(
          '[NotificationContext] Failed to bulk respond to invites:',
          error,
        );
        throw error;
      }
    },
    [notifications],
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
    // Case 1: New SW is waiting - activate it and reload
    // Note: With registerType='autoUpdate', this is rarely true because
    // skipWaiting causes immediate activation. But we handle it for safety.
    if (needRefresh) {
      updateServiceWorker(true);
      return;
    }

    // Case 2-4: No waiting SW
    // To handle the race condition where old SW might still be serving old cache,
    // we unregister all service workers before reloading. This guarantees:
    // - Fresh index.html from network (not precache)
    // - Fresh JS bundles with new __APP_VERSION__
    // - New SW will register on page load with correct assets

    try {
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        if (registrations.length > 0) {
          await Promise.all(registrations.map((r) => r.unregister()));
        }
      }
    } catch (error) {
      console.warn(
        '[NotificationContext] Failed to unregister service workers:',
        error,
      );
      // Continue with reload anyway - better to try than to leave user stuck
    }

    // Reload with cache-busting to fetch fresh assets from network
    applyUpdate();
  }, [needRefresh, updateServiceWorker]);

  // External callers don't care about the success boolean; the internal
  // boolean return value is only read by the SSE `system.connected` guard
  // to decide whether to skip a redundant refetch.
  const refreshNotificationsVoid = useCallback(async () => {
    await refreshNotifications();
  }, [refreshNotifications]);

  const updatePrefsStable = useCallback(
    async (updates: UpdateNotificationPrefs) => {
      const updated = await pushApi.updatePrefs(updates);
      setPrefs(updated);
      return updated;
    },
    [],
  );

  // Memoized (R-H1): the badge animates in the global header, so this
  // provider re-renders on every screen; a fresh value object re-rendered
  // all 11 consumer files each time.
  const value: NotificationContextType = useMemo(
    () => ({
      notifications,
      unreadCount,
      isPanelOpen,
      shouldAnimateBadge,
      loadStatus,
      notificationError,
      openPanel,
      closePanel,
      markAsRead,
      markAllAsRead,
      respondToInvite,
      bulkRespondToInvites,
      refreshNotifications: refreshNotificationsVoid,
      clearBadgeAnimation,
      triggerBadgeAnimation,
      applyAppUpdate,
      prefs,
      updatePrefs: updatePrefsStable,
    }),
    [
      notifications,
      unreadCount,
      isPanelOpen,
      shouldAnimateBadge,
      loadStatus,
      notificationError,
      openPanel,
      closePanel,
      markAsRead,
      markAllAsRead,
      respondToInvite,
      bulkRespondToInvites,
      refreshNotificationsVoid,
      clearBadgeAnimation,
      triggerBadgeAnimation,
      applyAppUpdate,
      prefs,
      updatePrefsStable,
    ],
  );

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
    throw new Error(
      'useNotifications must be used within a NotificationProvider',
    );
  }
  return context;
};
