/**
 * Pure logic for the service worker push handlers (src/sw.ts). Extracted so
 * the same-device dedup and payload mapping can be unit tested without a
 * ServiceWorkerGlobalScope.
 *
 * Contract: the backend sends DATA-ONLY FCM messages (never the
 * `notification` payload type), so nothing displays automatically and these
 * functions decide what the user sees.
 */

/** The data payload shape sent by push-dispatch.service.ts (all strings). */
export interface PushMessageData {
  notificationId?: string;
  type?: string;
  title?: string;
  body?: string;
  tag?: string;
  url?: string;
}

interface VisibilityClient {
  visibilityState?: string;
}

/**
 * Same-device dedup (plan section 6.3): when a VISIBLE app window exists,
 * the SSE-driven toast is the alert, so the OS notification is skipped.
 *
 * Rules for reliability:
 * - `visibilityState === 'visible'`, not focus: a visible-but-unfocused
 *   window still shows the toast, so suppressing the push there is correct.
 * - Skip ONLY on a definite visible client. On any error or uncertainty,
 *   SHOW the notification: skipping with a visible client is the documented
 *   exemption to Chrome's userVisibleOnly policy; skipping without one
 *   trips the silent-push quota.
 */
export async function shouldShowOsNotification(
  matchClients: () => Promise<readonly VisibilityClient[]>,
): Promise<boolean> {
  try {
    const clients = await matchClients();
    const hasVisibleClient = clients.some(
      (client) => client.visibilityState === 'visible',
    );
    return !hasVisibleClient;
  } catch {
    // Uncertain -> show. Never risk a silent push.
    return true;
  }
}

export interface OsNotificationSpec {
  title: string;
  options: {
    body: string;
    /** Collapse key: a re-sent push replaces the previous one in the tray. */
    tag: string;
    data: { url: string; notificationId?: string };
    icon: string;
    badge: string;
  };
}

/** Map the FCM data payload to showNotification() arguments. */
export function buildOsNotification(data: PushMessageData): OsNotificationSpec {
  return {
    title: data.title ?? 'Essential Budget',
    options: {
      body: data.body ?? '',
      tag: data.tag ?? data.type ?? 'eb-notification',
      data: {
        url: data.url ?? '/user/notifications',
        notificationId: data.notificationId,
      },
      icon: '/android-chrome-192x192.png',
      badge: '/favicon-32x32.png',
    },
  };
}

/** Where a notification tap navigates (notificationclick handler). */
export function resolveClickUrl(data: unknown): string {
  if (
    typeof data === 'object' &&
    data !== null &&
    typeof (data as { url?: unknown }).url === 'string' &&
    (data as { url: string }).url.length > 0
  ) {
    return (data as { url: string }).url;
  }
  return '/user/notifications';
}
