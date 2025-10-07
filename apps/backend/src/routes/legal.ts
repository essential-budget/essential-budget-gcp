import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requireAuth } from '../middleware/auth';
import { sql } from '../db/config';
import type { AuthenticatedUser } from '../middleware/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { createUserRepository } from '../repositories';
import { getRepositoryOptions } from '../utils/repository-helpers';

// Type-safe Hono app
type Variables = {
  user: AuthenticatedUser | DecodedIdToken;
};

const app = new Hono<{ Variables: Variables }>();

// Apply auth middleware to all routes
app.use('*', requireAuth);

// Middleware to get or create PostgreSQL user from Firebase auth
async function ensurePostgresUser(
  firebaseUid: string,
  email: string | undefined,
  options: ReturnType<typeof getRepositoryOptions>,
) {
  const userRepository = createUserRepository(options);
  return userRepository.findOrCreate(firebaseUid, email || '');
}

/**
 * GET /api/legal/consent
 * Get user's consent settings
 */
app.get('/consent', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const [consent] = await sql`
      SELECT
        user_id,
        analytics_consent,
        marketing_consent,
        data_sharing_consent,
        created_at,
        updated_at
      FROM user_consent
      WHERE user_id = ${pgUser.id}
    `;

    if (!consent) {
      // Return default consent (all false for new users)
      return c.json({
        userId: pgUser.id,
        analyticsConsent: false,
        marketingConsent: false,
        dataSharingConsent: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
    }

    return c.json({
      userId: consent.user_id,
      analyticsConsent: consent.analytics_consent,
      marketingConsent: consent.marketing_consent,
      dataSharingConsent: consent.data_sharing_consent,
      createdAt: consent.created_at,
      updatedAt: consent.updated_at
    });
  } catch (error) {
    console.error('Error fetching consent:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch consent settings'
    });
  }
});

/**
 * PUT /api/legal/consent
 * Update user's consent settings
 */
app.put('/consent', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const body = await c.req.json();
    const {
      analyticsConsent = false,
      marketingConsent = false,
      dataSharingConsent = false
    } = body;

    const [result] = await sql`
      INSERT INTO user_consent (
        user_id,
        analytics_consent,
        marketing_consent,
        data_sharing_consent,
        created_at,
        updated_at
      ) VALUES (
        ${pgUser.id},
        ${analyticsConsent},
        ${marketingConsent},
        ${dataSharingConsent},
        NOW(),
        NOW()
      )
      ON CONFLICT (user_id)
      DO UPDATE SET
        analytics_consent = EXCLUDED.analytics_consent,
        marketing_consent = EXCLUDED.marketing_consent,
        data_sharing_consent = EXCLUDED.data_sharing_consent,
        updated_at = NOW()
      RETURNING *
    `;

    return c.json({
      success: true,
      userId: result.user_id,
      analyticsConsent: result.analytics_consent,
      marketingConsent: result.marketing_consent,
      dataSharingConsent: result.data_sharing_consent,
      updatedAt: result.updated_at
    });
  } catch (error) {
    console.error('Error updating consent:', error);
    throw new HTTPException(500, {
      message: 'Failed to update consent settings'
    });
  }
});

/**
 * POST /api/legal/audit
 * Log an audit event
 */
app.post('/audit', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const body = await c.req.json();
    const { action, resource, details, metadata } = body;

    if (!action || !resource) {
      throw new HTTPException(400, {
        message: 'Missing required fields: action and resource'
      });
    }

    const [audit] = await sql`
      INSERT INTO audit_logs (
        user_id,
        action,
        resource,
        details,
        metadata,
        ip_address,
        user_agent,
        created_at
      ) VALUES (
        ${pgUser.id},
        ${action},
        ${resource},
        ${details || null},
        ${metadata ? JSON.stringify(metadata) : null},
        ${c.req.header('x-forwarded-for') || c.req.header('x-real-ip') || 'unknown'},
        ${c.req.header('user-agent') || 'unknown'},
        NOW()
      )
      RETURNING id, created_at
    `;

    return c.json({
      success: true,
      auditId: audit.id,
      createdAt: audit.created_at
    }, 201);
  } catch (error) {
    console.error('Error creating audit log:', error);
    throw new HTTPException(500, {
      message: 'Failed to create audit log'
    });
  }
});

/**
 * GET /api/legal/audit
 * Get audit logs for the user
 */
app.get('/audit', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);
    const { limit = '100', offset = '0', action, resource } = c.req.query();

    // Add filters if provided
    const conditions = [];
    if (action) {
      conditions.push(sql`action = ${action}`);
    }
    if (resource) {
      conditions.push(sql`resource = ${resource}`);
    }

    const logs = await sql`
      SELECT
        id,
        action,
        resource,
        details,
        metadata,
        ip_address,
        user_agent,
        created_at
      FROM audit_logs
      WHERE user_id = ${pgUser.id}
        ${action ? sql`AND action = ${action}` : sql``}
        ${resource ? sql`AND resource = ${resource}` : sql``}
      ORDER BY created_at DESC
      LIMIT ${parseInt(limit)}
      OFFSET ${parseInt(offset)}
    `;

    return c.json({
      logs,
      count: logs.length,
      limit: parseInt(limit),
      offset: parseInt(offset)
    });
  } catch (error) {
    console.error('Error fetching audit logs:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch audit logs'
    });
  }
});

/**
 * POST /api/legal/retention
 * Apply data retention policy
 */
app.post('/retention', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const body = await c.req.json();
    const { dataType, retentionDays = 365 } = body;

    if (!dataType) {
      throw new HTTPException(400, {
        message: 'Missing required field: dataType'
      });
    }

    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - retentionDays);

    let deletedCount = 0;

    // Apply retention based on data type
    switch (dataType) {
      case 'audit_logs': {
        const auditResult = await sql`
          DELETE FROM audit_logs
          WHERE user_id = ${pgUser.id}
            AND created_at < ${cutoffDate}
          RETURNING id
        `;
        deletedCount = auditResult.length;
        break;
      }

      case 'history': {
        const historyResult = await sql`
          DELETE FROM history
          WHERE budget_id IN (
            SELECT id FROM budgets WHERE user_id = ${pgUser.id}
          )
          AND created_at < ${cutoffDate}
          RETURNING id
        `;
        deletedCount = historyResult.length;
        break;
      }

      case 'receipts': {
        const receiptsResult = await sql`
          DELETE FROM receipts
          WHERE user_id = ${pgUser.id}
            AND created_at < ${cutoffDate}
          RETURNING id
        `;
        deletedCount = receiptsResult.length;
        break;
      }

      default:
        throw new HTTPException(400, {
          message: `Invalid dataType: ${dataType}`
        });
    }

    // Log the retention action
    await sql`
      INSERT INTO audit_logs (
        user_id,
        action,
        resource,
        details,
        metadata,
        created_at
      ) VALUES (
        ${pgUser.id},
        'data_retention',
        ${dataType},
        ${`Deleted ${deletedCount} records older than ${retentionDays} days`},
        ${JSON.stringify({ deletedCount, retentionDays, cutoffDate })},
        NOW()
      )
    `;

    return c.json({
      success: true,
      dataType,
      deletedCount,
      retentionDays,
      cutoffDate
    });
  } catch (error) {
    console.error('Error applying retention policy:', error);
    throw new HTTPException(500, {
      message: 'Failed to apply retention policy'
    });
  }
});

/**
 * GET /api/legal/features
 * Get feature flags for the user
 */
app.get('/features', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const features = await sql`
      SELECT
        feature_name,
        enabled,
        metadata
      FROM feature_flags
      WHERE user_id = ${pgUser.id}
        OR user_id IS NULL  -- Global features
      ORDER BY user_id DESC  -- User-specific overrides first
    `;

    // Merge features (user-specific overrides global)
    const featureMap = new Map();
    for (const feature of features) {
      if (!featureMap.has(feature.feature_name)) {
        featureMap.set(feature.feature_name, {
          name: feature.feature_name,
          enabled: feature.enabled,
          metadata: feature.metadata
        });
      }
    }

    return c.json({
      features: Array.from(featureMap.values())
    });
  } catch (error) {
    console.error('Error fetching features:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch feature flags'
    });
  }
});

/**
 * POST /api/legal/rate-limit
 * Check rate limit for a specific operation
 */
app.post('/rate-limit', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const body = await c.req.json();
    const { operation, maxRequests = 100, windowMs = 3600000 } = body;

    if (!operation) {
      throw new HTTPException(400, {
        message: 'Missing required field: operation'
      });
    }

    const windowStart = new Date(Date.now() - windowMs);

    // Count requests in the current window
    const [result] = await sql`
      SELECT COUNT(*) as request_count
      FROM rate_limit_log
      WHERE user_id = ${pgUser.id}
        AND operation = ${operation}
        AND created_at >= ${windowStart}
    `;

    const requestCount = parseInt(result.request_count);
    const allowed = requestCount < maxRequests;

    if (allowed) {
      // Log this request
      await sql`
        INSERT INTO rate_limit_log (user_id, operation, created_at)
        VALUES (${pgUser.id}, ${operation}, NOW())
      `;
    }

    return c.json({
      allowed,
      requestCount: requestCount + (allowed ? 1 : 0),
      maxRequests,
      resetAt: new Date(Date.now() + windowMs).toISOString()
    });
  } catch (error) {
    console.error('Error checking rate limit:', error);
    throw new HTTPException(500, {
      message: 'Failed to check rate limit'
    });
  }
});

export default app;