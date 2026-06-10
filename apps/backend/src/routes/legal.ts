import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import { sql } from '../db/config';
import type { AuthenticatedUser } from '../middleware/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { ensurePostgresUser } from '../utils/user-helpers';
import { jsonValidator } from '../utils/validation-helpers';

// Inline schemas for legal routes
const UpdateConsentSchema = z.object({
  analyticsConsent: z.boolean().optional().default(false),
  marketingConsent: z.boolean().optional().default(false),
  dataSharingConsent: z.boolean().optional().default(false),
});

const CreateAuditLogSchema = z.object({
  action: z.string().min(1),
  resource: z.string().min(1),
  details: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

// Type-safe Hono app
type Variables = {
  user: AuthenticatedUser | DecodedIdToken;
};

const app = new Hono<{ Variables: Variables }>();

// Apply auth middleware to all routes
app.use('*', requireAuth);

/**
 * GET /api/legal/consent
 * Get user's consent settings
 */
app.get('/consent', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // row-security-ignore: Query filtered by authenticated user's pgUser.id via ensurePostgresUser()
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
        updatedAt: new Date().toISOString(),
      });
    }

    return c.json({
      userId: consent.user_id,
      analyticsConsent: consent.analytics_consent,
      marketingConsent: consent.marketing_consent,
      dataSharingConsent: consent.data_sharing_consent,
      createdAt: consent.created_at,
      updatedAt: consent.updated_at,
    });
  } catch (error) {
    console.error('Error fetching consent:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch consent settings',
    });
  }
});

/**
 * PUT /api/legal/consent
 * Update user's consent settings
 */
app.put('/consent', jsonValidator(UpdateConsentSchema), async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const { analyticsConsent, marketingConsent, dataSharingConsent } =
      c.req.valid('json');

    // row-security-ignore: Insert/update scoped to authenticated user's pgUser.id via ensurePostgresUser()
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
      updatedAt: result.updated_at,
    });
  } catch (error) {
    console.error('Error updating consent:', error);
    throw new HTTPException(500, {
      message: 'Failed to update consent settings',
    });
  }
});

/**
 * POST /api/legal/audit
 * Log an audit event
 */
app.post('/audit', jsonValidator(CreateAuditLogSchema), async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const { action, resource, details, metadata } = c.req.valid('json');
    const correlationId = getCorrelationId(c);

    // row-security-ignore: Insert scoped to authenticated user's pgUser.id via ensurePostgresUser()
    const [audit] = await sql`
      INSERT INTO audit_logs (
        user_id,
        action,
        resource,
        details,
        metadata,
        ip_address,
        user_agent,
        correlation_id,
        created_at
      ) VALUES (
        ${pgUser.id},
        ${action},
        ${resource},
        ${details || null},
        ${metadata ? JSON.stringify(metadata) : null},
        ${c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || c.req.header('x-real-ip') || 'unknown'},
        ${c.req.header('user-agent') || 'unknown'},
        ${correlationId},
        NOW()
      )
      RETURNING id, created_at
    `;

    return c.json(
      {
        success: true,
        auditId: audit.id,
        createdAt: audit.created_at,
      },
      201,
    );
  } catch (error) {
    console.error('Error creating audit log:', error);
    throw new HTTPException(500, {
      message: 'Failed to create audit log',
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

    // row-security-ignore: Query filtered by authenticated user's pgUser.id via ensurePostgresUser()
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
      offset: parseInt(offset),
    });
  } catch (error) {
    console.error('Error fetching audit logs:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch audit logs',
    });
  }
});

export default app;
