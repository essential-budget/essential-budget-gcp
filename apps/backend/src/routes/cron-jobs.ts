/**
 * App version registration.
 *
 * This file used to hold every scheduled job as an HTTP route. It no longer
 * does: jobs run as Cloud Run Jobs in their own project, started by Cloud
 * Scheduler through the Cloud Run Admin API, so none of them needs, or should
 * have, a public endpoint (defects D-022 and the security review that
 * followed). Their work lives in `jobs/cron-job-definitions.ts` behind
 * `jobs/scheduled-job-registry.ts`.
 *
 * What remains is the one endpoint here that was never a scheduled job:
 * `POST /cron/register-app-version`, which the MOBILE deploy workflow calls
 * to announce a new frontend build. It keeps the `/cron` mount and the shared
 * token check purely so that workflow does not have to change.
 *
 * SECURITY: protected by the Cloud Armor IP allowlist and the `X-Cron-Auth`
 * shared token compared in constant time.
 */

import { Hono } from 'hono';
import { timingSafeEqual } from 'crypto';
import { redisService } from '../services/redis';
import { createAppUpdateRepository } from '../repositories';
import { RegisterAppVersionRequestSchema } from '@my-eb-app/shared/schemas';
import { createAppUpdateChangeEvent } from '../types/events';

const app = new Hono();

/**
 * Authentication middleware for cron jobs
 * Verifies the request is from Cloud Scheduler using a secret token
 */
app.use('*', async (c, next) => {
  const authHeader = c.req.header('X-Cron-Auth');
  const expectedAuth = process.env.CRON_AUTH_TOKEN;

  if (!expectedAuth) {
    console.error('[Cron Jobs] CRON_AUTH_TOKEN not configured');
    return c.json({ error: 'Server misconfiguration' }, 500);
  }

  if (
    !authHeader ||
    authHeader.length !== expectedAuth.length ||
    !timingSafeEqual(
      new TextEncoder().encode(authHeader),
      new TextEncoder().encode(expectedAuth),
    )
  ) {
    console.warn('[Cron Jobs] Unauthorized cron job attempt');
    return c.json({ error: 'Unauthorized' }, 401);
  }

  await next();
});

// ============================================================================
// CLEANUP JOBS
// ============================================================================

// ============================================================================
// STATS AGGREGATION JOBS
// ============================================================================

// ============================================================================
// SYNC JOBS
// ============================================================================

// ============================================================================
// PADDLE RECONCILIATION
// ============================================================================

// ============================================================================
// CI/CD HOOKS
// ============================================================================

/**
 * Register a new app version after deployment
 *
 * Note: This is a CI/CD hook, not a scheduled job, so it doesn't use runJob.
 * It's called once per deployment, not on a schedule.
 */
app.post('/register-app-version', async (c) => {
  try {
    const headerVersion = c.req.header('X-App-Version');
    const headerReleaseNotes = c.req.header('X-App-Release-Notes');

    let requestData: unknown;
    if (headerVersion !== undefined) {
      requestData = {
        version: headerVersion,
        ...(headerReleaseNotes !== undefined
          ? { releaseNotes: headerReleaseNotes }
          : {}),
      };
    } else {
      try {
        requestData = await c.req.json();
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
    }

    const parsed = RegisterAppVersionRequestSchema.safeParse(requestData);

    if (!parsed.success) {
      return c.json(
        { error: 'Invalid request', details: parsed.error.flatten() },
        400,
      );
    }

    const { version, releaseNotes } = parsed.data;

    console.log(`[CI/CD] Registering app version: ${version}`);

    const appUpdateRepo = createAppUpdateRepository();
    const updateId = await appUpdateRepo.registerVersion(version, releaseNotes);

    console.log(
      `[CI/CD] App version ${version} registered with ID: ${updateId}`,
    );

    // Broadcast app-update event to ALL connected users via Redis Pub/Sub
    const event = createAppUpdateChangeEvent(version, releaseNotes);
    try {
      await redisService.publish('data-changes', event);
      console.log(
        `[CI/CD] App update event published to Redis for version ${version}`,
      );
    } catch (error) {
      console.error('[CI/CD] Failed to publish app update event:', error);
      // Don't fail the request - version was registered successfully
    }

    return c.json({
      success: true,
      version,
      updateId,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[CI/CD] Error registering app version:', error);
    return c.json(
      {
        error: 'Failed to register app version',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

export default app;
