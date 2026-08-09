/**
 * Receipt sync job state repository (receipt-based budgeting v2; migration
 * 128, S7 review fix).
 *
 * One durable row per budget in `receipt_sync_jobs` is the
 * INSTANCE-INDEPENDENT truth about the async sync job - the same stance the
 * receipts table takes for parse status. Prod runs multiple API instances
 * (and instances always overlap during deploys), so in-process job state
 * cannot answer a status poll routed to another instance; this table can.
 *
 * - `claim` is the cross-instance single-flight gate: one atomic
 *   INSERT .. ON CONFLICT DO UPDATE that succeeds only when no live running
 *   row exists (a stale one past the max-runtime horizon is reclaimable).
 *   Exactly one of any number of concurrent triggers - same instance or not -
 *   receives a job token; everyone else joins the running job instead of
 *   starting a second AI call for the same residue (E8's double-spend guard).
 * - The job's own writes (`setPhase`, `completeJob`, `failJob`) are scoped to
 *   the claim's `job_id` token, so a zombie job from a previous claim can
 *   never stomp a reclaimed row.
 * - `reapStale` is the write-on-read reaper (the `failStaleParses` pattern):
 *   a 'running' row from a crashed instance flips to a retryable failure
 *   past the horizon, so the client converges on an honest failed state
 *   instead of an eternal spinner.
 *
 * RLS: `claim` embeds the 'edit'/'owner' budget_access check (the atomic
 * INSERT-guard pattern); `getJob` joins accepted budget_access (read level).
 * The token-scoped writes and the reaper are system-context maintenance over
 * a row whose ownership was RLS-verified at claim time, like the stuck-parse
 * reaper. pgUserId is used for ALL database operations; firebaseUid never
 * reaches this repository.
 */

import { BaseRepository, type RepositoryOptions } from './base.repository';
import type { ReceiptSyncPhase } from '@my-eb-app/shared/schemas/budget-tracker';

/**
 * Max plausible job runtime. A 'running' row older than this belongs to a
 * crashed instance (the job is one gather + one model call, minutes at
 * most) and is reaped to a retryable failure on read / reclaimed on
 * trigger. Mirrors the stuck-parse reaper's 10-minute horizon.
 */
export const RECEIPT_SYNC_JOB_STALE_MINUTES = 10;

export interface ReceiptSyncJobState {
  state: 'running' | 'failed';
  phase: ReceiptSyncPhase;
  error: string | null;
  blocked: 'credits' | null;
}

interface JobRow {
  job_id: string;
  state: string;
  phase: string;
  error: string | null;
  blocked: string | null;
}

function rowToState(row: JobRow): ReceiptSyncJobState {
  return {
    state: row.state === 'F' ? 'failed' : 'running',
    phase: (row.phase as ReceiptSyncPhase) ?? 'evidence',
    error: row.error,
    blocked: row.blocked === 'credits' ? 'credits' : null,
  };
}

export class ReceiptSyncJobRepository extends BaseRepository<ReceiptSyncJobState> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Atomically claim the budget's job slot. Returns the new claim's job
   * token, or null when a live running job already holds the slot (the
   * caller joins it) - or when the RLS check refuses (no row written; the
   * routes' `requireBudgetAccess('edit')` middleware makes that unreachable
   * in practice). A failed row or a stale running row (crashed instance,
   * past the horizon) is reclaimed in the same statement: check and claim
   * are one atomic write, so single-flight holds across instances.
   */
  async claim(pgUserId: string, budgetId: string): Promise<string | null> {
    // toctou-ignore: atomic claim; liveness check + RLS embedded in one statement
    const [row] = await this.sqlClient<Array<{ job_id: string }>>`
      INSERT INTO receipt_sync_jobs (budget_id, started_by_user_id)
      SELECT ${budgetId}::uuid, ${pgUserId}::uuid
      WHERE EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
      ON CONFLICT (budget_id) DO UPDATE SET
        job_id = gen_random_uuid(),
        state = 'R',
        phase = 'evidence',
        error = NULL,
        blocked = NULL,
        started_by_user_id = EXCLUDED.started_by_user_id,
        started_at = now(),
        updated_at = now()
      WHERE receipt_sync_jobs.state <> 'R'
        OR receipt_sync_jobs.started_at
          < now() - make_interval(mins => ${RECEIPT_SYNC_JOB_STALE_MINUTES})
      RETURNING job_id
    `;
    return row?.job_id ?? null;
  }

  /** The budget's job row for a member (read-level RLS), or null. */
  async getJob(
    pgUserId: string,
    budgetId: string,
  ): Promise<ReceiptSyncJobState | null> {
    const [row] = await this.sqlClient<JobRow[]>`
      SELECT j.job_id, j.state, j.phase, j.error, j.blocked
      FROM receipt_sync_jobs j
      INNER JOIN budget_access ba ON ba.budget_id = j.budget_id
      WHERE j.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    return row ? rowToState(row) : null;
  }

  /**
   * Write-on-read reaper (the `failStaleParses` pattern): a 'running' row
   * older than the max-runtime horizon belongs to a crashed instance and
   * flips to a retryable failure with the given user-facing copy. Returns
   * the number of rows flipped (0 or 1).
   */
  async reapStale(budgetId: string, error: string): Promise<number> {
    // row-security-ignore: system maintenance over an aged row (stuck-job reaper)
    const rows = await this.sqlClient<Array<{ budget_id: string }>>`
      UPDATE receipt_sync_jobs j
      SET state = 'F', error = ${error}, blocked = NULL, updated_at = now()
      WHERE j.budget_id = ${budgetId}::uuid
        AND j.state = 'R'
        AND j.started_at
          < now() - make_interval(mins => ${RECEIPT_SYNC_JOB_STALE_MINUTES})
      RETURNING j.budget_id
    `;
    return rows.length;
  }

  /** Progress marker for the claim's own row; a no-op once reclaimed/reaped. */
  async setPhase(jobId: string, phase: ReceiptSyncPhase): Promise<void> {
    // row-security-ignore: scoped to the claim's own job token (RLS ran at claim)
    await this.sqlClient`
      UPDATE receipt_sync_jobs
      SET phase = ${phase}, updated_at = now()
      WHERE job_id = ${jobId}::uuid AND state = 'R'
    `;
  }

  /**
   * The claim's job finished (ready is served from the build cache): delete
   * its row in ANY state, so a job that outlived the reap horizon but did
   * finish clears its own stale failure too. A reclaimed row (different
   * token) is untouched.
   */
  async completeJob(jobId: string): Promise<void> {
    // row-security-ignore: scoped to the claim's own job token (RLS ran at claim)
    await this.sqlClient`
      DELETE FROM receipt_sync_jobs WHERE job_id = ${jobId}::uuid
    `;
  }

  /** The claim's job failed (retryable, E1): record it durably. */
  async failJob(
    jobId: string,
    error: string,
    blocked: 'credits' | null,
  ): Promise<void> {
    // row-security-ignore: scoped to the claim's own job token (RLS ran at claim)
    await this.sqlClient`
      UPDATE receipt_sync_jobs
      SET state = 'F', error = ${error}, blocked = ${blocked}, updated_at = now()
      WHERE job_id = ${jobId}::uuid
    `;
  }
}

export function createReceiptSyncJobRepository(
  options?: RepositoryOptions,
): ReceiptSyncJobRepository {
  return new ReceiptSyncJobRepository(options);
}
