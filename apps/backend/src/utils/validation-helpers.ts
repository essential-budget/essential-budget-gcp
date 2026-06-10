import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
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
  return error.issues
    .map((issue: { message: string }) => issue.message)
    .join(', ');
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
      // Log validation errors for debugging (helps diagnose client-side data issues)
      console.error('[Validation] Request validation failed:', {
        path: c.req.path,
        method: c.req.method,
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          code: issue.code,
          message: issue.message,
        })),
      });
      return c.json(
        {
          error: 'Invalid input',
          details: result.error.issues,
        },
        400,
      );
    }
  });
}

/**
 * Validate budget ID from URL parameter
 * @param c Hono context
 * @returns Validated budget ID
 * @throws HTTPException with 400 status if validation fails
 */
export function validateBudgetIdParam(c: Context): string | null {
  const budgetId = c.req.param('id');
  const validation = BudgetIdParamSchema.safeParse({ budgetId });

  if (!validation.success) {
    throw new HTTPException(400, {
      message: 'Invalid budget ID',
      res: c.json(
        {
          error: 'Invalid budget ID',
          details: formatZodErrors(validation.error),
        },
        400,
      ),
    });
  }

  return validation.data.budgetId;
}

/**
 * Generic validation helper for request body
 * @param c Hono context
 * @param schema Zod schema to validate against
 * @returns Validated data
 * @throws HTTPException with 400 status if validation fails
 *
 * Usage:
 * ```typescript
 * const body = await validateRequestBody(c, MySchema);
 * if (!body) return; // Type guard - body is now T, not T | null
 * ```
 *
 * When validation fails, an HTTPException is thrown with the appropriate
 * error response. This ensures Hono properly finalizes the response context.
 * The `if (!body) return;` pattern is kept for backwards compatibility
 * but never actually executes since failures throw.
 */
export async function validateRequestBody<T>(
  c: Context,
  schema: ZodSchema<T>,
): Promise<T | null> {
  try {
    const bodyData = await c.req.json();
    const validation = schema.safeParse(bodyData);

    if (!validation.success) {
      throw new HTTPException(400, {
        message: 'Invalid request data',
        res: c.json(
          {
            error: 'Invalid request data',
            details: formatZodErrors(validation.error),
          },
          400,
        ),
      });
    }

    return validation.data;
  } catch (err) {
    // Re-throw HTTPException (from validation failure above)
    if (err instanceof HTTPException) {
      throw err;
    }
    // Handle JSON parsing errors
    throw new HTTPException(400, {
      message: 'Invalid JSON',
      res: c.json(
        {
          error: 'Invalid JSON',
          details: 'Request body must be valid JSON',
        },
        400,
      ),
    });
  }
}
