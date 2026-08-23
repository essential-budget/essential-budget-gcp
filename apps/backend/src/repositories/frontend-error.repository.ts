import type {
  FrontendError,
  FrontendErrorRecord,
} from '@my-eb-app/shared/schemas';
import { BaseRepository, type RepositoryOptions } from './base.repository';

/**
 * `frontend_errors`: the rows the automatic error senders and the in-app error
 * log's "Report Error" action write, and the rows a person reads back as their
 * own (in-app error log, slice A.2; milestone requirements R6 to R8;
 * migration 146; docs/core-platform/features/error-log/README.md).
 *
 * THE TABLE IS UNDER ROW SECURITY, AND THAT SHAPES BOTH STATEMENTS HERE. It is
 * the only table in the schema with RLS enabled: its SELECT policy is keyed on
 * `current_setting('app.current_user_id')`, which the application never sets.
 * Locally the connecting user owns the table (or is a superuser) and so
 * bypasses the policy; in production the runtime role is `db_app`, which does
 * not, so under `db_app` a plain select of this table returns ZERO rows while
 * passing every local and CI test. Two consequences, each asserted by the
 * `db_app`-role integration test (`integration-tests/frontend-errors.test.ts`):
 *
 *   - `create` inserts with NO `RETURNING`. A `RETURNING` clause applies the
 *     SELECT policy to the new row, and under `db_app` the insert then fails
 *     outright ("new row violates row-level security policy"). The route does
 *     not need the row back; it answers `201 { success: true }`.
 *   - `listForUser` reads through `fn_frontend_errors_for_user`, a
 *     `SECURITY DEFINER` function owned by `db_owner` (the table owner) whose
 *     body carries the `user_id = p_user_id` predicate and the 1..200 clamp.
 *     The caller's identity is the function's only input; this class passes
 *     the authenticated PostgreSQL user id and nothing else.
 *
 * ACCESS. Both statements are scoped to `pgUserId` (the PostgreSQL id; the
 * Firebase uid reaches this class only through `RepositoryOptions` and is
 * never a query parameter). Nothing here publishes an event: an error row is
 * the caller's own record and no other client displays it.
 *
 * The wire shape is the table's `snake_case` columns on both the write
 * (`FrontendError`) and the read (`FrontendErrorRecord`), one resource, one
 * naming (`packages/shared/src/schemas/frontend-error.schema.ts`).
 */

/** One row as `fn_frontend_errors_for_user` returns it. */
interface FrontendErrorRow {
  id: string;
  error_name: string;
  error_message: string;
  error_stack: string | null;
  component_stack: string | null;
  url: string;
  user_agent: string | null;
  app_version: string | null;
  user_note: string | null;
  user_reported: boolean;
  created_at: Date;
}

function toRecord(row: FrontendErrorRow): FrontendErrorRecord {
  return {
    id: row.id,
    error_name: row.error_name,
    error_message: row.error_message,
    error_stack: row.error_stack,
    component_stack: row.component_stack,
    url: row.url,
    user_agent: row.user_agent,
    app_version: row.app_version,
    user_note: row.user_note,
    user_reported: row.user_reported,
    created_at: row.created_at.toISOString(),
  };
}

/**
 * The note as stored: trimmed, and NULL when nothing is left. The schema
 * already trims; this repeats the normalisation at the storage boundary so a
 * caller that bypasses the schema cannot store a blank note as ''.
 */
function normaliseNote(note: string | null | undefined): string | null {
  const trimmed = note?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

export class FrontendErrorRepository extends BaseRepository<FrontendErrorRecord> {
  /**
   * Record one error for the caller.
   *
   * The seven original fields are stored exactly as the automatic senders post
   * them (milestone decision D2: their payload is unchanged); the two new
   * columns default to "not a report" when absent, so an automatic row is
   * `user_note NULL, user_reported false` without the sender knowing the
   * columns exist. No `RETURNING`: see the class header.
   */
  async create(pgUserId: string, input: FrontendError): Promise<void> {
    await this.sqlClient`
      INSERT INTO frontend_errors (
        user_id,
        error_name,
        error_message,
        error_stack,
        component_stack,
        url,
        user_agent,
        app_version,
        user_note,
        user_reported
      ) VALUES (
        ${pgUserId}::uuid,
        ${input.error_name},
        ${input.error_message},
        ${input.error_stack || null},
        ${input.component_stack || null},
        ${input.url},
        ${input.user_agent || null},
        ${input.app_version || null},
        ${normaliseNote(input.user_note)},
        ${input.user_reported ?? false}
      )
    `;
  }

  /**
   * The caller's own rows, newest first, at most `limit` (the function clamps
   * to 1..200 and reads NULL as 50; nothing is clamped here, so there is one
   * clamp and it is the one that runs in production).
   */
  async listForUser(
    pgUserId: string,
    limit: number,
  ): Promise<FrontendErrorRecord[]> {
    // row-security-ignore: the user_id predicate is inside
    // fn_frontend_errors_for_user (SECURITY DEFINER, migration 146); the
    // caller's pgUserId is its only scoping input.
    const rows = await this.sqlClient<FrontendErrorRow[]>`
      SELECT * FROM fn_frontend_errors_for_user(${pgUserId}::uuid, ${limit})
    `;
    return rows.map(toRecord);
  }
}

export function createFrontendErrorRepository(
  options?: RepositoryOptions,
): FrontendErrorRepository {
  return new FrontendErrorRepository(options);
}
