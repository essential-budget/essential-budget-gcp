import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requireAuth } from '../middleware/auth';
import { sql } from '../db/config';
import type { AuthenticatedUser } from '../middleware/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';

// Type-safe Hono app
type Variables = {
  user: AuthenticatedUser | DecodedIdToken;
};

const app = new Hono<{ Variables: Variables }>();

// Apply auth middleware to all routes
app.use('*', requireAuth);

/**
 * GET /api/backup/export
 * Export all user data
 */
app.get('/export', async (c) => {
  const user = c.get('user');
  const userId = user.uid;

  try {
    console.log(`Starting data export for user ${userId}`);

    // Fetch all user data in parallel
    const [
      userData,
      budgets,
      accounts,
      categories,
      items,
      history,
      itemEventChanges,
      receipts,
      consent,
      settings
    ] = await Promise.all([
      // User data
      sql`SELECT * FROM users WHERE id = ${userId}`,

      // Budgets
      sql`SELECT * FROM budgets WHERE user_id = ${userId} AND deleted_at IS NULL`,

      // Accounts
      sql`
        SELECT a.* FROM accounts a
        JOIN budgets b ON a.budget_id = b.id
        WHERE b.user_id = ${userId} AND a.deleted_at IS NULL
      `,

      // Categories
      sql`
        SELECT c.* FROM categories c
        JOIN budgets b ON c.budget_id = b.id
        WHERE b.user_id = ${userId} AND c.deleted_at IS NULL
      `,

      // Items
      sql`
        SELECT i.* FROM items i
        JOIN budgets b ON i.budget_id = b.id
        WHERE b.user_id = ${userId} AND i.deleted_at IS NULL
      `,

      // History
      sql`
        SELECT h.* FROM history h
        JOIN budgets b ON h.budget_id = b.id
        WHERE b.user_id = ${userId}
      `,

      // Item Event Changes
      sql`
        SELECT iec.* FROM item_event_changes iec
        JOIN budgets b ON iec.budget_id = b.id
        WHERE b.user_id = ${userId}
      `,

      // Receipts
      sql`SELECT * FROM receipts WHERE user_id = ${userId}`,

      // Consent settings
      sql`SELECT * FROM user_consent WHERE user_id = ${userId}`,

      // User settings
      sql`SELECT * FROM settings WHERE user_id = ${userId}`
    ]);

    // Create export object
    const exportData = {
      version: '1.0',
      exportedAt: new Date().toISOString(),
      user: userData[0] || null,
      budgets: budgets || [],
      accounts: accounts || [],
      categories: categories || [],
      items: items || [],
      history: history || [],
      itemEventChanges: itemEventChanges || [],
      receipts: receipts || [],
      consent: consent[0] || null,
      settings: settings[0] || null,
      metadata: {
        budgetCount: budgets.length,
        accountCount: accounts.length,
        categoryCount: categories.length,
        itemCount: items.length,
        historyCount: history.length,
        receiptCount: receipts.length
      }
    };

    // Log the export action
    await sql`
      INSERT INTO audit_logs (
        user_id,
        action,
        resource,
        details,
        created_at
      ) VALUES (
        ${userId},
        'data_export',
        'user_data',
        ${`Exported ${Object.keys(exportData.metadata).map(k => `${k}: ${(exportData.metadata as Record<string, unknown>)[k]}`).join(', ')}`},
        NOW()
      )
    `;

    // Return as JSON download
    c.header('Content-Type', 'application/json');
    c.header('Content-Disposition', `attachment; filename="eb-app-backup-${userId}-${Date.now()}.json"`);

    return c.json(exportData);
  } catch (error) {
    console.error('Error exporting data:', error);
    throw new HTTPException(500, {
      message: 'Failed to export data'
    });
  }
});

/**
 * POST /api/backup/import
 * Import user data from backup
 */
app.post('/import', async (c) => {
  const user = c.get('user');
  const userId = user.uid;

  try {
    const body = await c.req.json();
    const { data, options = {} } = body;

    if (!data || !data.version) {
      throw new HTTPException(400, {
        message: 'Invalid backup data format'
      });
    }

    const {
      mergeData = false,  // If true, merge with existing data; if false, replace
      skipExisting = true // If true, skip items that already exist
    } = options;

    console.log(`Starting data import for user ${userId} with options:`, options);

    // Start a transaction for the import
    const results = {
      budgets: { imported: 0, skipped: 0, errors: [] as string[] },
      accounts: { imported: 0, skipped: 0, errors: [] as string[] },
      categories: { imported: 0, skipped: 0, errors: [] as string[] },
      items: { imported: 0, skipped: 0, errors: [] as string[] },
      history: { imported: 0, skipped: 0, errors: [] as string[] },
      receipts: { imported: 0, skipped: 0, errors: [] as string[] }
    };

    // If not merging, delete existing data first
    if (!mergeData) {
      console.log('Deleting existing data before import...');

      // Delete in reverse dependency order
      await sql`DELETE FROM history WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${userId})`;
      await sql`DELETE FROM item_event_changes WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${userId})`;
      await sql`DELETE FROM items WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${userId})`;
      await sql`DELETE FROM categories WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${userId})`;
      await sql`DELETE FROM accounts WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${userId})`;
      await sql`DELETE FROM budgets WHERE user_id = ${userId}`;
      await sql`DELETE FROM receipts WHERE user_id = ${userId}`;
    }

    // Import budgets
    if (data.budgets && Array.isArray(data.budgets)) {
      for (const budget of data.budgets) {
        try {
          // Check if budget exists
          if (skipExisting) {
            const [existing] = await sql`
              SELECT id FROM budgets
              WHERE user_id = ${userId} AND name = ${budget.name || budget.nm}
            `;
            if (existing) {
              results.budgets.skipped++;
              continue;
            }
          }

          await sql`
            INSERT INTO budgets (
              id, user_id, name, sort_order, created_at, updated_at
            ) VALUES (
              ${budget.id},
              ${userId},
              ${budget.name || budget.nm},
              ${budget.sort_order || budget.sort || 0},
              ${budget.created_at || new Date()},
              ${budget.updated_at || new Date()}
            )
            ON CONFLICT (id) DO ${mergeData ? sql`UPDATE SET
              name = EXCLUDED.name,
              sort_order = EXCLUDED.sort_order,
              updated_at = EXCLUDED.updated_at` : sql`NOTHING`}
          `;
          results.budgets.imported++;
        } catch (err) {
          results.budgets.errors.push(`Budget ${budget.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    // Import accounts
    if (data.accounts && Array.isArray(data.accounts)) {
      for (const account of data.accounts) {
        try {
          await sql`
            INSERT INTO accounts (
              id, budget_id, name, abbreviation, sort_order,
              created_at, updated_at
            ) VALUES (
              ${account.id},
              ${account.budget_id || account.budgetId},
              ${account.name || account.nm},
              ${account.abbreviation || account.abb},
              ${account.sort_order || account.sort || 0},
              ${account.created_at || new Date()},
              ${account.updated_at || new Date()}
            )
            ON CONFLICT (id) DO ${mergeData ? sql`UPDATE SET
              name = EXCLUDED.name,
              abbreviation = EXCLUDED.abbreviation,
              sort_order = EXCLUDED.sort_order,
              updated_at = EXCLUDED.updated_at` : sql`NOTHING`}
          `;
          results.accounts.imported++;
        } catch (err) {
          results.accounts.errors.push(`Account ${account.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    // Import categories
    if (data.categories && Array.isArray(data.categories)) {
      for (const category of data.categories) {
        try {
          await sql`
            INSERT INTO categories (
              id, budget_id, name, type, sort_order,
              created_at, updated_at
            ) VALUES (
              ${category.id},
              ${category.budget_id || category.budgetId},
              ${category.name || category.nm},
              ${category.type || category.typ},
              ${category.sort_order || category.sort || 0},
              ${category.created_at || new Date()},
              ${category.updated_at || new Date()}
            )
            ON CONFLICT (id) DO ${mergeData ? sql`UPDATE SET
              name = EXCLUDED.name,
              type = EXCLUDED.type,
              sort_order = EXCLUDED.sort_order,
              updated_at = EXCLUDED.updated_at` : sql`NOTHING`}
          `;
          results.categories.imported++;
        } catch (err) {
          results.categories.errors.push(`Category ${category.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    // Import items
    if (data.items && Array.isArray(data.items)) {
      for (const item of data.items) {
        try {
          await sql`
            INSERT INTO items (
              id, budget_id, name, description, amount,
              category_id, account_id, recurrence_rule,
              start_date, end_date, is_automated, sort_order,
              created_at, updated_at
            ) VALUES (
              ${item.id},
              ${item.budget_id || item.budgetId},
              ${item.name || item.nm},
              ${item.description || item.des || null},
              ${item.amount || item.amt},
              ${item.category_id || item.categoryId || item.cat || null},
              ${item.account_id || item.accountId || item.act || null},
              ${item.recurrence_rule || item.recurrenceRule || JSON.stringify(item.sch) || null},
              ${item.start_date || item.startDate || item.sd || null},
              ${item.end_date || item.endDate || item.ed || null},
              ${item.is_automated || item.isAutomated || item.auto || false},
              ${item.sort_order || item.sort || 0},
              ${item.created_at || new Date()},
              ${item.updated_at || new Date()}
            )
            ON CONFLICT (id) DO ${mergeData ? sql`UPDATE SET
              name = EXCLUDED.name,
              description = EXCLUDED.description,
              amount = EXCLUDED.amount,
              category_id = EXCLUDED.category_id,
              account_id = EXCLUDED.account_id,
              recurrence_rule = EXCLUDED.recurrence_rule,
              end_date = EXCLUDED.end_date,
              is_automated = EXCLUDED.is_automated,
              sort_order = EXCLUDED.sort_order,
              updated_at = EXCLUDED.updated_at` : sql`NOTHING`}
          `;
          results.items.imported++;
        } catch (err) {
          results.items.errors.push(`Item ${item.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    // Log the import action
    await sql`
      INSERT INTO audit_logs (
        user_id,
        action,
        resource,
        details,
        metadata,
        created_at
      ) VALUES (
        ${userId},
        'data_import',
        'user_data',
        ${`Imported data: ${Object.keys(results).map(k => `${k}: ${(results as Record<string, { imported: number }>)[k].imported}`).join(', ')}`},
        ${JSON.stringify(results)},
        NOW()
      )
    `;

    return c.json({
      success: true,
      results,
      message: 'Data import completed'
    });
  } catch (error) {
    console.error('Error importing data:', error);
    throw new HTTPException(500, {
      message: `Failed to import data: ${error instanceof Error ? error.message : String(error)}`
    });
  }
});

/**
 * POST /api/backup/validate
 * Validate backup data before import
 */
app.post('/validate', async (c) => {
  // User context available but not used in validation
  // const user = c.get('user');

  try {
    const body = await c.req.json();
    const { data } = body;

    if (!data || !data.version) {
      return c.json({
        valid: false,
        errors: ['Invalid backup format: missing version']
      });
    }

    const errors = [];
    const warnings = [];

    // Check version compatibility
    if (data.version !== '1.0') {
      warnings.push(`Backup version ${data.version} may not be fully compatible`);
    }

    // Validate required fields
    if (!data.user) {
      errors.push('Missing user data');
    }

    // Validate data structure
    const expectedFields = ['budgets', 'accounts', 'categories', 'items'];
    for (const field of expectedFields) {
      if (!data[field] || !Array.isArray(data[field])) {
        warnings.push(`Missing or invalid ${field} data`);
      }
    }

    // Check for data integrity
    if (data.budgets && data.accounts) {
      const budgetIds = new Set(data.budgets.map((b: { id: string }) => b.id));
      const orphanedAccounts = data.accounts.filter((a: { budget_id?: string; budgetId?: string }) =>
        !budgetIds.has(a.budget_id || a.budgetId)
      );
      if (orphanedAccounts.length > 0) {
        warnings.push(`Found ${orphanedAccounts.length} accounts without matching budgets`);
      }
    }

    return c.json({
      valid: errors.length === 0,
      errors,
      warnings,
      summary: {
        budgets: data.budgets?.length || 0,
        accounts: data.accounts?.length || 0,
        categories: data.categories?.length || 0,
        items: data.items?.length || 0,
        history: data.history?.length || 0,
        receipts: data.receipts?.length || 0
      }
    });
  } catch (error) {
    console.error('Error validating backup:', error);
    return c.json({
      valid: false,
      errors: ['Failed to validate backup: ' + (error instanceof Error ? error.message : String(error))]
    });
  }
});

export default app;