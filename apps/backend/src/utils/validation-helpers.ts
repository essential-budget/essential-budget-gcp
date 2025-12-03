import type { Context } from 'hono';
import type { ZodError, ZodSchema } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { BudgetIdParamSchema } from '@my-eb-app/shared/schemas';

/**
 * Validation Helper Utilities
 *
 * Shared validation logic to eliminate code duplication across route handlers.
 * Follows CLAUDE.md principle: "NEVER DUPLICATE CODE"
 */

/**
 * Format Zod validation errors into a single error message string
 * @param error ZodError from safeParse
 * @returns Formatted error message with all issues joined
 */
export function formatZodErrors(error: ZodError): string {
  return error.issues.map((issue: { message: string }) => issue.message).join(', ');
}

/**
 * Custom zValidator wrapper that returns errors in standard API format:
 * { error: 'Invalid input', details: [...] }
 *
 * This maintains API backwards compatibility with existing clients and tests.
 */
export function jsonValidator<T extends ZodSchema>(schema: T) {
  return zValidator('json', schema, (result, c) => {
    if (!result.success) {
      return c.json({
        error: 'Invalid input',
        details: result.error.issues,
      }, 400);
    }
  });
}

/**
 * Validate budget ID from URL parameter
 * @param c Hono context
 * @returns Validated budget ID or null if invalid (response already sent)
 */
export function validateBudgetIdParam(c: Context): string | null {
  const budgetId = c.req.param('id');
  const validation = BudgetIdParamSchema.safeParse({ budgetId });

  if (!validation.success) {
    c.json({
      error: 'Invalid budget ID',
      details: formatZodErrors(validation.error)
    }, 400);
    return null;
  }

  return validation.data.budgetId;
}

/**
 * Generic validation helper for request body
 * @param c Hono context
 * @param schema Zod schema to validate against
 * @returns Validated data or null if invalid (response already sent)
 */
export async function validateRequestBody<T>(
  c: Context,
  schema: ZodSchema<T>
): Promise<T | null> {
  try {
    const bodyData = await c.req.json();
    const validation = schema.safeParse(bodyData);

    if (!validation.success) {
      c.json({
        error: 'Invalid request data',
        details: formatZodErrors(validation.error)
      }, 400);
      return null;
    }

    return validation.data;
  } catch {
    // Catch JSON parsing errors
    c.json({
      error: 'Invalid JSON',
      details: 'Request body must be valid JSON'
    }, 400);
    return null;
  }
}
