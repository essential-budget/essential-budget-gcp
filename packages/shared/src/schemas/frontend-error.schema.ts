import { z } from 'zod';

/**
 * Frontend error wire contract.
 *
 * Shared by the automatic error senders (the global error boundary, the
 * budget service catch blocks, the API client's rate-limit diagnostic), the
 * user-initiated "Report Error" action in the in-app error log, and the
 * backend `POST /api/errors` + `GET /api/errors` routes.
 *
 * Field names are the table's `snake_case` columns on purpose: one resource,
 * one naming, for both the write body and the read row. This deviates from
 * the repo's abbreviated API convention and is inherited from the original
 * schema; it is kept so every existing sender keeps working unchanged.
 *
 * Design: docs/core-platform/features/error-log/README.md ("Wire contract").
 */

/** Maximum length of `error_name`. */
export const FRONTEND_ERROR_NAME_MAX = 255;

/** Maximum length of `error_message`, and of the user's typed note. */
export const FRONTEND_ERROR_MESSAGE_MAX = 2000;

/** Maximum length of `error_stack` and `component_stack`. */
export const FRONTEND_ERROR_STACK_MAX = 10000;

/** Maximum length of `url`. */
export const FRONTEND_ERROR_URL_MAX = 2000;

/** Maximum length of the user's typed note, the same cap as `error_message`. */
export const FRONTEND_ERROR_NOTE_MAX = FRONTEND_ERROR_MESSAGE_MAX;

/**
 * `POST /api/errors` body.
 *
 * The seven original fields and their caps are unchanged (the automatic
 * senders keep posting exactly what they post today: milestone decision D2).
 * `user_note` and `user_reported` are optional and only the in-app error
 * log's "Report Error" action sends them.
 */
export const frontendErrorSchema = z.object({
  error_name: z.string().max(FRONTEND_ERROR_NAME_MAX),
  error_message: z.string().max(FRONTEND_ERROR_MESSAGE_MAX),
  error_stack: z.string().max(FRONTEND_ERROR_STACK_MAX).nullable().optional(),
  component_stack: z
    .string()
    .max(FRONTEND_ERROR_STACK_MAX)
    .nullable()
    .optional(),
  url: z.string().max(FRONTEND_ERROR_URL_MAX),
  user_agent: z.string().max(500).nullable().optional(),
  app_version: z.string().max(50).nullable().optional(),
  /** What the user typed when reporting. Trimmed; empty is stored as NULL. */
  user_note: z
    .string()
    .trim()
    .max(FRONTEND_ERROR_NOTE_MAX)
    .nullable()
    .optional(),
  /** `true` only for rows created by Report Error; the automatic path never sends it. */
  user_reported: z.boolean().optional(),
});

export type FrontendError = z.infer<typeof frontendErrorSchema>;

/**
 * One `frontend_errors` row as `GET /api/errors` returns it: the caller's own
 * row, column names and nullability mirroring the table, `created_at` as an
 * ISO 8601 string.
 */
export const frontendErrorRecordSchema = z.object({
  id: z.uuid(),
  error_name: z.string(),
  error_message: z.string(),
  error_stack: z.string().nullable(),
  component_stack: z.string().nullable(),
  url: z.string(),
  user_agent: z.string().nullable(),
  app_version: z.string().nullable(),
  user_note: z.string().nullable(),
  user_reported: z.boolean(),
  created_at: z.string(),
});

export type FrontendErrorRecord = z.infer<typeof frontendErrorRecordSchema>;

/** `GET /api/errors` response body. */
export const frontendErrorListResponseSchema = z.object({
  errors: z.array(frontendErrorRecordSchema),
});

export type FrontendErrorListResponse = z.infer<
  typeof frontendErrorListResponseSchema
>;
