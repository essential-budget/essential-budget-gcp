import type { ZodType, ZodError } from 'zod';
import { extractJsonFromAIResponse } from '@my-eb-app/shared';

type ValidationSuccess<T> = { success: true; data: T };
type ValidationFailure = { success: false; errors: string[] };
export type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure;

/** Format Zod issues into user-readable error strings. */
const formatZodErrors = (error: ZodError): string[] =>
  error.issues.map(
    (issue) =>
      `${issue.path.length > 0 ? `${issue.path.join('.')}: ` : ''}${issue.message}`,
  );

/**
 * Validate an AI response string against a Zod schema.
 * Handles JSON extraction, parsing, and Zod validation.
 *
 * Returns `{ success: true, data }` on success,
 * or `{ success: false, errors }` on failure.
 * Returns `null` if the input isn't valid JSON yet (user still typing).
 */
export function validateAIResponse<T>(
  response: string,
  schema: ZodType<T>,
): ValidationResult<T> | null {
  try {
    const cleanedJson = extractJsonFromAIResponse(response);
    const parsed = JSON.parse(cleanedJson);
    const result = schema.safeParse(parsed);
    if (result.success) {
      return { success: true, data: result.data };
    }
    return { success: false, errors: formatZodErrors(result.error) };
  } catch {
    // Not valid JSON yet — user still typing
    return null;
  }
}
