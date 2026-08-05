/**
 * Remote SSE publishing, for jobs that cannot reach Redis directly.
 *
 * Scheduled jobs run in their own GCP project (`your-jobs-project`) so a job's
 * execution never depends on the API service. Everything they need is
 * reachable cross-project on IAM alone: Cloud SQL through the Auth proxy,
 * Secret Manager, Artifact Registry. Everything except Redis. Memorystore
 * sits on a private-service-access range inside the API project's VPC, which
 * genuinely is not reachable from another project without shared VPC.
 *
 * So the job asks the API to publish for it: one narrow endpoint
 * (`POST /internal/sse-publish`), authenticated with a shared token both
 * projects can read from Secret Manager.
 *
 * This does NOT put the API back in the job's critical path. A publish is a
 * live nudge to an open browser tab; the notification row is already
 * committed to Postgres before it. So the call fails SOFT: on any error the
 * job logs and carries on, and the user sees the notification on next load
 * exactly as they would have if the tab had been closed. Contrast the thing
 * we actually moved away from, where the API being down meant the job did not
 * RUN at all.
 */

import type { DataChangeEvent } from '../types/events';

export interface SsePublishProxyConfig {
  /** Absolute URL of the API's publish endpoint. Absent = proxying is off. */
  url: string | undefined;
  /** Shared secret; must be one the API accepts. */
  token: string | undefined;
}

/**
 * The CURRENT token, which is the FIRST entry of `SSE_PUBLISH_TOKEN`.
 *
 * The secret holds a comma-separated list only during a rotation, where the
 * incoming value leads and the outgoing one trails so the API can keep
 * accepting both. A publisher always sends the incoming value; the trailing
 * entry exists for callers that have not restarted yet, not for this one.
 * Both sides read the same secret, so there is nothing to keep in sync.
 */
export function currentToken(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const first = raw.split(',')[0]?.trim();
  return first && first.length > 0 ? first : undefined;
}

export function buildSsePublishProxyConfig(
  env: Record<string, string | undefined> = process.env,
): SsePublishProxyConfig {
  return {
    url: env.SSE_PUBLISH_URL,
    token: currentToken(env.SSE_PUBLISH_TOKEN),
  };
}

/** True only when BOTH halves are configured; a URL with no token is off. */
export function isSsePublishProxyEnabled(
  config: SsePublishProxyConfig = buildSsePublishProxyConfig(),
): boolean {
  return Boolean(config.url && config.token);
}

/**
 * Publish one event through the API. Resolves on success and THROWS on
 * failure, so the caller decides how loud the failure is; every caller today
 * treats it as non-fatal.
 */
export async function publishViaProxy(
  channel: string,
  event: DataChangeEvent,
  config: SsePublishProxyConfig = buildSsePublishProxyConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (!config.url || !config.token) {
    throw new Error(
      'SSE publish proxy is not configured (SSE_PUBLISH_URL and SSE_PUBLISH_TOKEN are required)',
    );
  }

  const response = await fetchImpl(config.url, {
    method: 'POST',
    headers: {
      // A dedicated header, not Authorization: this is a service-to-service
      // shared secret and must never be confused with a user's bearer token
      // by middleware or by a log scrubber.
      'X-Sse-Publish-Auth': config.token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ channel, event }),
  });

  if (!response.ok) {
    // Bounded slice, and never echo the request: it carries the token header
    // and a user's notification payload.
    const body = await response.text().catch(() => '');
    throw new Error(
      `SSE publish proxy rejected the event (${response.status}): ${body.slice(0, 200)}`,
    );
  }
}
