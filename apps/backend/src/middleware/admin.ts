/**
 * Admin authentication middleware
 * Ensures that only authorized admin users can access admin endpoints
 */

import { Context, Next } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';

// Get admin emails from environment variable
const getAdminEmails = (): string[] => {
  const emails = process.env.ADMIN_EMAILS || '';
  if (!emails) {
    console.warn('ADMIN_EMAILS environment variable is not set');
    return [];
  }
  return emails.split(',').map(email => email.trim().toLowerCase());
};

/**
 * Middleware to require admin access
 * Must be used after requireAuth middleware
 */
export const requireAdmin = async (
  c: Context<{ Variables: { user: DecodedIdToken } }>,
  next: Next
) => {
  const user = c.get('user');

  if (!user) {
    return c.json({ error: 'Authentication required' }, 401);
  }

  const adminEmails = getAdminEmails();
  const userEmail = user.email?.toLowerCase();

  if (!userEmail || !adminEmails.includes(userEmail)) {
    console.warn(`Unauthorized admin access attempt by: ${userEmail}`);
    return c.json({ error: 'Admin access required' }, 403);
  }

  // Log admin access for audit
  console.log(`Admin access granted to: ${userEmail} for ${c.req.path}`);

  await next();
};