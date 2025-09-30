import { Context, Next } from 'hono';
import { OAuth2Client } from 'google-auth-library';
import { logger } from '../utils/logger';

// Initialize OAuth2 client for Google OIDC token verification
const client = new OAuth2Client();

/**
 * Middleware to verify Google Cloud Scheduler service account authentication
 *
 * Cloud Scheduler sends an OIDC token in the Authorization header when configured
 * with --oidc-service-account-email and --oidc-token-audience flags
 *
 * This middleware verifies:
 * 1. The token is a valid Google-signed JWT
 * 2. The token audience matches our service URL
 * 3. The service account email is in our allowed list
 */
export async function requireServiceAccount(c: Context, next: Next) {
  const correlationId = c.get('correlationId');
  const authHeader = c.req.header('Authorization');

  if (!authHeader?.startsWith('Bearer ')) {
    logger.warn('Service account auth failed: Missing Authorization header', {
      correlationId,
      path: c.req.path,
      method: c.req.method,
    });
    return c.json({ error: 'Missing Authorization header' }, 401);
  }

  const token = authHeader.split(' ')[1];

  if (!token) {
    logger.warn('Service account auth failed: Empty token', {
      correlationId,
      path: c.req.path,
    });
    return c.json({ error: 'Invalid Authorization header format' }, 401);
  }

  try {
    // Verify the OIDC token from Google
    const ticket = await client.verifyIdToken({
      idToken: token,
      // The audience should be your Cloud Run service URL
      audience:
        process.env.ADMIN_CLOUD_RUN_SERVICE_URL ||
        process.env.ADMIN_BACKEND_URL,
    });

    const payload = ticket.getPayload();

    if (!payload) {
      logger.warn('Service account auth failed: No payload in token', {
        correlationId,
      });
      return c.json({ error: 'Invalid token payload' }, 401);
    }

    // Check if the service account email is in the allowed list
    const adminEmails =
      process.env.ADMIN_EMAILS?.split(',').map((email) => email.trim()) || [];
    const schedulerServiceAccount =
      process.env.ADMIN_SCHEDULER_SERVICE_ACCOUNT_EMAIL;

    // Add scheduler service account to allowed list if configured
    if (schedulerServiceAccount) {
      adminEmails.push(schedulerServiceAccount);
    }

    if (!payload.email || !adminEmails.includes(payload.email)) {
      logger.warn('Service account auth failed: Unauthorized email', {
        correlationId,
        email: payload.email,
        allowedEmails: adminEmails.length,
      });
      return c.json({ error: 'Unauthorized service account' }, 403);
    }

    // Verify additional claims for Cloud Scheduler
    const now = Math.floor(Date.now() / 1000);

    // Check token expiration
    if (payload.exp && payload.exp < now) {
      logger.warn('Service account auth failed: Token expired', {
        correlationId,
        exp: payload.exp,
        now,
      });
      return c.json({ error: 'Token expired' }, 401);
    }

    // Check token issued time (not in future)
    if (payload.iat && payload.iat > now + 60) {
      // Allow 60s clock skew
      logger.warn('Service account auth failed: Token issued in future', {
        correlationId,
        iat: payload.iat,
        now,
      });
      return c.json({ error: 'Token issued in future' }, 401);
    }

    // Verify issuer is Google
    if (
      payload.iss !== 'https://accounts.google.com' &&
      !payload.iss?.startsWith('https://accounts.google.com/')
    ) {
      logger.warn('Service account auth failed: Invalid issuer', {
        correlationId,
        issuer: payload.iss,
      });
      return c.json({ error: 'Invalid token issuer' }, 401);
    }

    // Add service account info to context for use in routes
    c.set('serviceAccount', {
      email: payload.email,
      isServiceAccount: true,
      subject: payload.sub,
      issuedAt: payload.iat,
      expiresAt: payload.exp,
    });

    logger.info('Service account authenticated successfully', {
      correlationId,
      email: payload.email,
      path: c.req.path,
      method: c.req.method,
    });

    await next();
  } catch (error) {
    logger.error('Service account verification failed', {
      correlationId,
      error: error instanceof Error ? error.message : 'Unknown error',
      path: c.req.path,
    });

    // Return appropriate error based on the failure
    if (error instanceof Error) {
      if (error.message.includes('expired')) {
        return c.json({ error: 'Token expired' }, 401);
      }
      if (error.message.includes('audience')) {
        return c.json({ error: 'Invalid token audience' }, 401);
      }
      if (error.message.includes('signature')) {
        return c.json({ error: 'Invalid token signature' }, 401);
      }
    }

    return c.json({ error: 'Invalid token' }, 401);
  }
}

/**
 * Alternative middleware that allows both service account and admin user authentication
 * Useful for endpoints that should be accessible by both Cloud Scheduler and admin users
 */
export async function requireServiceAccountOrAdmin(c: Context, next: Next) {
  const authHeader = c.req.header('Authorization');

  if (!authHeader?.startsWith('Bearer ')) {
    return c.json({ error: 'Missing Authorization header' }, 401);
  }

  const token = authHeader.split(' ')[1];

  // First, try to verify as a service account token
  try {
    const ticket = await client.verifyIdToken({
      idToken: token,
      audience:
        process.env.ADMIN_CLOUD_RUN_SERVICE_URL ||
        process.env.ADMIN_BACKEND_URL,
    });

    const payload = ticket.getPayload();
    if (payload?.email) {
      // Check if it's a service account
      const schedulerServiceAccount =
        process.env.ADMIN_SCHEDULER_SERVICE_ACCOUNT_EMAIL;
      if (
        schedulerServiceAccount &&
        payload.email === schedulerServiceAccount
      ) {
        c.set('serviceAccount', {
          email: payload.email,
          isServiceAccount: true,
        });
        await next();
        return;
      }

      // Check if it's an admin user
      const adminEmails =
        process.env.ADMIN_EMAILS?.split(',').map((email) => email.trim()) || [];
      if (adminEmails.includes(payload.email)) {
        c.set('user', {
          email: payload.email,
          isAdmin: true,
        });
        await next();
        return;
      }
    }
  } catch {
    // Token is not a valid service account token, might be a user token
    // Fall through to return unauthorized
  }

  return c.json({ error: 'Unauthorized' }, 403);
}

/**
 * Helper function to verify if a request is from Cloud Scheduler
 * Can be used in routes to add additional logic for scheduled tasks
 */
export function isSchedulerRequest(c: Context): boolean {
  const serviceAccount = c.get('serviceAccount');
  const schedulerEmail = process.env.ADMIN_SCHEDULER_SERVICE_ACCOUNT_EMAIL;

  return (
    serviceAccount?.isServiceAccount === true &&
    serviceAccount?.email === schedulerEmail
  );
}

/**
 * Helper function to extract service account info from context
 */
export function getServiceAccountInfo(c: Context): {
  email: string;
  isServiceAccount: boolean;
  subject?: string;
  issuedAt?: number;
  expiresAt?: number;
} | null {
  return c.get('serviceAccount') || null;
}
